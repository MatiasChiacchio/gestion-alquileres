# AGENTS.md — Gestión de Alquileres

## Idioma y Comunicación
- Responder, explicar y documentar siempre en **español**.
- Mensajes de commit (formato Conventional Commits), nombres de variables, docstrings y comentarios técnicos en español.

## Entorno y Quirks Operativos
- **Ubicación de trabajo:** `C:\proyectos\gestion-alquileres`.
- **Entorno virtual Backend:** Usar estrictamente el intérprete dedicado en `backend\venv\Scripts\python.exe`. Prohibido invocar `python` o `pip` globales de Windows.
- **Gestión de Base de Datos:** Producción en **TiDB Serverless v8.5.3** (compatible MySQL, puerto `4000`, base `gestion_alquileres_db`). Desarrollo local con MariaDB mediante **Laragon** (puerto 3306). Pruebas automatizadas en SQLite en memoria con `PRAGMA foreign_keys=ON` (o `TEST_DATABASE_URL` contra MariaDB en CI).
- **Despliegue:** Backend Flask en **Render** (Web Service + **gunicorn**, `gunicorn run:app`; `waitress` queda como alternativa para correr en Windows, donde gunicorn no existe), frontend Vite en **Vercel** (`https://rentasimple.vercel.app`). Correo vía API HTTP de **Resend** (sin SMTP: puertos bloqueados en Render).
- **Frontend:** Node.js 24 LTS / Vite 8 en `frontend/` (`npm run dev` en puerto 5173).
- **Archivos ignorados:** Respetar rigurosamente el archivo `.gitignore` (`.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`, `uploads/`, `logs/`).

## Stack Técnico y Arquitectura
- **Backend:** Python 3.11+ con **Flask 3**, **Flask-SQLAlchemy**, **Flask-Migrate (Alembic)**, **Flask-Compress**, **Flask-CORS**, **Flask-Limiter**, **PyMySQL**, **PyJWT**, **cryptography** (Fernet para credenciales MP), **ReportLab** y SDK **resend** (correo HTTP, sin `smtplib` ni Flask-Mail).
  - Patrón de diseño: *Application Factory* (`backend/app/__init__.py`).
  - Arquitectura en capas:
    - `backend/app/models/`: 12 entidades de dominio con `.to_dict()` y `__table_args__ = {"mysql_auto_id_cache": "1"}` obligatorio en cada tabla (TiDB).
    - `backend/app/services/`: Lógica de negocio, transacciones, locking pesimista (`bloquear_para_escritura`), caché TTL por tenant (`cache_ttl.py`), mora diaria, balances, snapshots, liquidación de depósitos y generación de PDF. Única capa con `commit()` / `rollback()`.
    - `backend/app/routes/`: 14 Blueprints REST (validación, errores de dominio tipados `ErrorDominio` y respuestas HTTP). Prohibido ejecutar consultas ORM directas aquí.
    - `backend/app/utils/`: Autenticación (`auth.py`), errores (`errores.py`), fechas locales (`fechas.py` con `APP_TIMEZONE`), cifrado, caché HTTP ETag, observabilidad, sanitización y validaciones.
  - Tareas programadas y CLI: `backend/app/commands.py` (`flask crear-cuenta`, `flask poblar-demo`, `flask procesar-vencimientos-contratos --dias 30`, `flask cargar-ipc-semilla`, `flask eliminar-cuenta`).
- **Base de Datos:** Producción en **TiDB Serverless v8.5.3** (compatible MySQL); desarrollo local en MariaDB (`gestion_alquileres_db`) motor **InnoDB** (`utf8mb4_unicode_ci`).
  - Tablas (12): `cuentas`, `usuarios`, `propietarios`, `propiedades`, `inquilinos`, `contratos`, `contrato_ajustes`, `pagos`, `indices_economicos`, `mercadopago_config`, `enlaces_cobro_mercadopago`, `auditoria_eventos`.
  - Migraciones versionadas en `backend/migrations/` (`RENTASIMPLE_SKIP_BOOTSTRAP=1` para operar Alembic sin bootstrap automático).
  - Saneamiento idempotente de `AUTO_ID_CACHE`: `backend/saneamiento_auto_id_cache.py` (diagnóstico / `--aplicar` / `--eliminar-respaldos`) + `backend/db/saneamiento_autoincrement.sql`. Prohibido renumerar ids (rompe comprobantes emitidos).
- **Frontend:** React 19 (Vite 8) + React Router 7 + Tailwind CSS v4 + Lucide React + Axios + Vitest / Testing Library.
  - Infraestructura: `ErrorBoundary`, interceptor Axios con timeout/dedup 401/abort signals, `AuthContext` resistente a *cold starts* + sincronización multi-pestaña, `useAutoLogout` compartido entre pestañas, `useTokenRefresh` UTF-8 con reevaluación al recuperar foco, accesibilidad con `<dialog>` nativo (`DialogoNativo.jsx`) y fechas sin *drift* UTC (`Temporal` / calendario local).
  - Vistas operativas: Dashboard (`GET /api/dashboard/resumen`), Propietarios, Propiedades, Inquilinos, Contratos (Vigentes, Historial, Pendientes de Depósito e Historial IPC), Pagos (`/pagos`, mes corriente sin métricas tipo dashboard), Historial de Pagos (`/pagos/historial`), Usuarios (`ADMIN`), Mi Perfil (`/perfil`) y Callback Mercado Pago (`/mercadopago/callback`).

## Convenciones Estrictas de Negocio y Datos
1. **Precisión Monetaria:** Prohibido usar tipos flotantes para dinero en cálculos o persistencia. Utilizar `DECIMAL(12, 2)` en base de datos y `Numeric(12, 2)` / tipo `Decimal` en Python.
2. **Zona Horaria y Fechas de Negocio:** `APP_TIMEZONE` (`America/Argentina/Buenos_Aires` por defecto) rige vencimientos, mora y período corriente en backend (`app/utils/fechas.py`); el frontend calcula fechas locales con `Temporal` o calendario local (prohibido `toISOString().slice(0, 10)` sobre `new Date()`).
3. **Cálculo de Pagos, Mora y Snapshots:**
   - La mora diaria es punitoria y no forma parte del canon de alquiler base (RF05 compara bases imputadas contra el canon + expensas).
   - Los importes base e interés de mora se registran y desglosan por separado (`dias_retraso`, `interes_mora`).
   - Cada pago vigente de `ALQUILER` congela `canon_pactado_snapshot`, `expensas_snapshot`, `total_pactado_snapshot` y `es_proporcional_snapshot`; los ajustes IPC quedan trazados en `contrato_ajustes` para evitar retroactividad.
4. **Módulo de Pagos:**
   - `/pagos`: Muestra exclusivamente el mes corriente sin tarjetas de métricas tipo dashboard.
   - `/pagos/historial`: Ruta dedicada con selector de mes/año, opción "Todos los meses", toggle "Mostrar anulados" y filtros.
5. **Mapeo de Estados:**
   - Propiedades: `disponible`, `alquilada`, `mantenimiento` (más `activo` booleano para archivado lógico).
   - Contratos: `activo`, `finalizado`, `rescindido`.
   - Depósito en garantía: `PENDIENTE`, `PAGADO`, `DEVUELTO`, `RETENIDO`, `LIQUIDADO_PARCIAL`, `TRANSFERIDO`.
   - Conceptos de pago: `ALQUILER`, `DEPOSITO`.
   - Estado de pago: `VIGENTE`, `ANULADO`.
   - Medios de pago: `efectivo`, `transferencia`, `deposito`, `mercadopago`.
6. **Autenticación y Multi-Tenancy:**
   - JWT con validación estricta de `token_version` y `cuenta_id` en cada consulta protegida (fail-closed; recursos ajenos responden `404`).
   - Contraseñas mínimas: `12` caracteres para `ADMIN`, `8` para `OPERADOR`.
7. **Borrado lógico, inmutabilidad e integridad (HTTP `409` en conflictos, solo `ADMIN`):**
   - **Propietarios, Propiedades e Inquilinos:** archivado/reactivación lógica (`activo = False/True` vía `POST .../<id>/archivar` y `/reactivar`); `archivar` rechaza con `409` si hay contratos activos o dependencias vigentes; listados filtran activos por defecto (`?incluir_inactivos=1` muestra archivados).
   - **Contratos:** borrado físico permitido únicamente en contratos no activos y **sin pagos** (`DELETE /api/contratos/<id>`, expuesto en Historial); `409` en caso contrario.
   - **Pagos:** inmutables contablemente (`DELETE /api/pagos/<id>` responde `409`); se anulan vía `POST /api/pagos/<id>/anular` con motivo obligatorio (`estado = 'ANULADO'`), auditoría en `auditoria_eventos` y revocación inmediata del enlace público de recibo (`404`).
   - **Auditoría:** acciones críticas (anulaciones, liquidaciones/transferencias de depósito, ajustes IPC, archivados/reactivaciones, bajas/roles de usuario) se registran en `auditoria_eventos`.
8. **Recibos públicos (WhatsApp):** token firmado de propósito único (`proposito: recibo-pago`, **30 días** por defecto vía `RECIBO_TOKEN_EXP_DAYS`, sin usuario ni privilegios) vía `GET /api/pagos/<id>/recibo-token`; descarga anónima en `GET /api/pagos/<id>/recibo?token=...` (`401` sin credenciales, `403` token ajeno, `404` pago inexistente o anulado). URLs absolutas tras el proxy de Render usando `BACKEND_URL` o `X-Forwarded-Proto`.

## Reglas Críticas de Estabilidad (Windows / Flask / Vite)
1. **Conexión a BD:** `SQLALCHEMY_ENGINE_OPTIONS` debe incluir obligatoriamente `pool_pre_ping: True` y `pool_recycle: 300` para evitar cierres de socket (`WinError 10053`), y dimensionamiento `pool_size` / `max_overflow` condicional para MySQL/TiDB (exento en SQLite).
2. **Flask-Limiter:** Las peticiones CORS pre-flight `OPTIONS` deben estar exentas de rate limiting mediante `@limiter.request_filter` para evitar errores `429` ante montajes paralelos de React.
3. **Separación de Responsabilidades:** Prohibido ejecutar consultas ORM directas en `routes/`; delegar siempre a `services/`.
4. **Enfoque quirúrgico y verificación obligatoria:** Mantener retrocompatibilidad; tras cambios backend verificar con `.\venv\Scripts\python.exe -m ruff check app tests`, `bandit -r app -ll` y `pytest -q`; tras cambios frontend verificar con `npm run lint`, `npm test` y `npm run build`.
5. **Alembic en PowerShell / Click:** pasar números negativos con `--`, p. ej. `flask db downgrade -- -1`.
6. **CORS productivo:** `CORS_ORIGINS` fusiona la variable de entorno con los valores por defecto (`localhost:5173`, `127.0.0.1:5173`, `https://rentasimple.vercel.app`) y `supports_credentials=True`. No usar comodines con credenciales.
7. **Monitoreo:** Mitigar el *cold start* de Render con un cron externo de pings periódicos a `GET /api/health`.

## Comandos Clave de Desarrollo
- **Backend:**
  ```powershell
  cd backend
  .\venv\Scripts\Activate.ps1
  .\venv\Scripts\python.exe run.py
  # QA backend:
  .\venv\Scripts\python.exe -m ruff check app tests
  .\venv\Scripts\python.exe -m bandit -r app -ll
  .\venv\Scripts\python.exe -m pytest -q --cov=app --cov-report=term-missing
  ```
- **Frontend:**
  ```powershell
  cd frontend
  npm run lint
  npm test
  npm run build
  ```
