---
name: flask-sqlalchemy-mariadb
description: Reglas estrictas de persistencia, tipos de datos y transacciones para MariaDB con Flask-SQLAlchemy.
---

# Flask + SQLAlchemy + MariaDB Rules

## 1. Tipos de Datos y Dinero
- **Dinero y balances:** Usar estrictamente `db.Numeric(12, 2)` en los modelos y objetos `Decimal` en lógica de cálculo. Queda prohibido usar `db.Float` para valores monetarios.
- **Claves primarias:** `db.Integer, primary_key=True, autoincrement=True`.
- **Fechas:** `db.Date` para fechas calendario (`fecha_inicio`, `fecha_fin`, `fecha_pago`).
- **Períodos contables:** `db.String(7)` respetando el formato `"YYYY-MM"` (ej. `"2026-09"`).

## 2. Convenciones de Modelos
- Heredar siempre de `db.Model`.
- Definir explícitamente `__tablename__ = "nombre_plural"` haciendo coincidir las tablas existentes en `gestion_alquileres_db` (`propiedades`, `inquilinos`, `contratos`, `pagos`).
- Relaciones ORM bidireccionales con `db.relationship` y `back_populates`.
- **Método obligatorio `.to_dict()`:** Cada entidad debe serializar sus atributos a tipos primitivos JSON (`float` o `str` para los `Numeric`, `isoformat()` para fechas).

## 3. Capa de Servicios y Transacciones
- Las rutas HTTP **nunca** ejecutan `db.session.commit()` ni `db.session.rollback()`. Toda transacción se encapsula en `app/services/`.
- Ante errores de persistencia, ejecutar `db.session.rollback()` en el bloque `except` y relanzar una excepción clara.