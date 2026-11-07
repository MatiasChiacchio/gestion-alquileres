# Saneamiento de Alembic en producción (2026-11-07)

## Contexto

La base de producción (TiDB Serverless, `gestion_alquileres_db`) tenía
`alembic_version = a98c00adad8e` (baseline), mientras que el HEAD del repositorio
era `b5e2f7a1c9d4`. El desfase se originó porque el baseline se registró con
`stamp` sobre una base que ya existía y había sido creada por el bootstrap
histórico (`db.create_all()` + `asegurar_esquema_*()`), sin ejecutar el DDL de la
revisión.

Consecuencias detectadas:

- La columna `propiedades.motivo_mantenimiento` existía (`VARCHAR(255)`) porque
  la crea el bootstrap defensivo, pero la revisión `b5e2f7a1c9d4` no estaba
  registrada.
- Faltaban los 8 índices compuestos de `c7d1a4b2e9f3`.
- `flask db check` fallaba con `Target database is not up to date`.
- Un `flask db upgrade` completo habría intentado recrear
  `motivo_mantenimiento` y fallado con el error 1060 (`Duplicate column name`).

## Backup previo

Antes de cualquier DDL se generó un volcado local con
`backend/scripts/backup_db.ps1`:

```text
backend/backups/backup_rentasimple_2026-11-07_11-32.sql
```

El archivo está ignorado por git (`backend/.gitignore`), no se versiona. Además
se mantiene el backup diario offsite del workflow `backup-database.yml`.

## Acciones ejecutadas

### 1. Aplicar solo la revisión de índices

```powershell
cd backend
$env:FLASK_APP = "run.py"
.\venv\Scripts\python.exe -m flask db upgrade c7d1a4b2e9f3
```

Resultado: se crearon los 8 índices compuestos y `alembic_version` pasó a
`c7d1a4b2e9f3`.

### 2. Registrar la revisión de la columna sin recrearla

```powershell
.\venv\Scripts\python.exe -m flask db stamp b5e2f7a1c9d4
```

Resultado: `alembic_version = b5e2f7a1c9d4 (head)`, sin ejecutar el
`ADD COLUMN motivo_mantenimiento` (la columna ya existía).

### 3. Reconciliar el drift del baseline

`flask db check` seguía detectando diferencias entre el esquema real y los
modelos, todas heredadas de la base creada antes del baseline. Se validó que no
hubiera huérfanos ni duplicados y se aplicaron los objetos que el propio baseline
declara:

- FKs a `cuentas.id` en `contratos`, `inquilinos`, `pagos`, `propiedades` y
  `usuarios` (`fk_<tabla>_cuenta`).
- Eliminación del índice único global legacy `inquilinos.dni`; se conserva el
  único compuesto `uq_inquilino_cuenta_dni (cuenta_id, dni)`, que es la regla de
  negocio vigente.
- Índice único `uq_pagos_mp_payment_id` sobre `pagos.mp_payment_id`, necesario
  para la idempotencia de la conciliación de Mercado Pago.

Estos cambios no crean una revisión nueva: alinean la base con objetos ya
declarados en el baseline `a98c00adad8e`, por lo que el HEAD sigue siendo
`b5e2f7a1c9d4`.

## Verificación

```text
flask db current  -> b5e2f7a1c9d4 (head)
flask db check    -> No new upgrade operations detected.
```

- Los 8 índices compuestos existen.
- Las 5 FKs a `cuentas` existen.
- `inquilinos` conserva `uq_inquilino_cuenta_dni` y ya no tiene el único global
  `dni`.
- `pagos.mp_payment_id` es único.
- Integridad previa: 0 filas huérfanas de `cuenta_id`, 0 duplicados de
  `mp_payment_id`, 0 DNIs duplicados.
- Suite backend: **281 passed**.
- Frontend: build de producción correcto.

## Limpieza de frontend

Se eliminó `VITE_API_BASE_URL` de `frontend/.env` por ser una variable huérfana:
`src/api/client.js` solo consume `VITE_API_URL`. `frontend/.env.example` ya estaba
correcto y no se versiona ningún valor de entorno.

## Rollback

Si fuera necesario revertir la reconciliación del baseline:

```sql
ALTER TABLE contratos DROP FOREIGN KEY fk_contratos_cuenta;
ALTER TABLE inquilinos DROP FOREIGN KEY fk_inquilinos_cuenta;
ALTER TABLE pagos DROP FOREIGN KEY fk_pagos_cuenta;
ALTER TABLE propiedades DROP FOREIGN KEY fk_propiedades_cuenta;
ALTER TABLE usuarios DROP FOREIGN KEY fk_usuarios_cuenta;

ALTER TABLE pagos DROP INDEX uq_pagos_mp_payment_id;
ALTER TABLE pagos ADD INDEX mp_payment_id (mp_payment_id);

ALTER TABLE inquilinos ADD UNIQUE INDEX dni (dni);
```

Para el desfase de versión, la vía segura es restaurar el volcado previo, no
ejecutar `downgrade` sobre producción.

## Lecciones operativas

- No ejecutar `flask db upgrade` sobre una base que fue creada por
  `db.create_all()`/bootstrap y solo stampeada: primero verificar el esquema real
  y reconciliar, o usar `stamp` cuando el objeto ya existe.
- `backend/.env` apunta a TiDB producción: cualquier comando de migración local
  impacta en producción. Revisar `DATABASE_URL` antes de ejecutar DDL.
- Mantener el backup previo y validar `flask db check` después de cada
  intervención.
