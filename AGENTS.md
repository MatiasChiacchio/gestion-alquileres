# AGENTS.md — Gestión de Alquileres

## Idioma y Comunicación
- Responder, explicar y documentar siempre en **español**.
- Mensajes de commit (formato Conventional Commits), nombres de variables, docstrings y comentarios técnicos en español.

## Entorno y Quirks Operativos
- **Ubicación de trabajo:** `C:\proyectos\gestion-alquileres`.
- **Entorno virtual Backend:** Usar estrictamente el intérprete dedicado en `backend\venv\Scripts\python.exe`. Prohibido invocar `python` o `pip` globales de Windows.
- **Gestión de Base de Datos:** Producción en **TiDB Serverless v8.5.3** (compatible MySQL, puerto `4000`, base `gestion_alquileres_db`). Desarrollo local con MariaDB mediante **Laragon** (puerto 3306).
- **Despliegue:** Backend Flask en **Render** (Web Service + **gunicorn**, `gunicorn run:app`; `waitress` queda como alternativa para correr en Windows, donde gunicorn no existe), frontend Vite en **Vercel** (`https://rentasimple.vercel.app`). Correo vía API HTTP de **Resend** (sin SMTP: puertos bloqueados en Render).
- **Frontend:** Node.js / Vite en `frontend/` (`npm run dev` en puerto 5173).
- **Archivos ignorados:** Respetar rigurosamente el archivo `.gitignore` (`.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`).

## Stack Técnico y Arquitectura
- **Backend:** Python 3.11+ con **Flask**, **Flask-SQLAlchemy**, **Flask-CORS**, **Flask-Limiter**, **PyMySQL**, **ReportLab** y SDK **resend** (correo HTTP, sin `smtplib` ni Flask-Mail).
  - Patrón de diseño: *Application Factory* (`backend/app/__init__.py`).
  - Arquitectura en capas:
    - `backend/app/models/`: Entidades de dominio y persistencia ORM con métodos `.to_dict()` y `__table_args__ = {"mysql_auto_id_cache": "1"}` obligatorio en cada tabla (TiDB).
    - `backend/app/services/`: Lógica de negocio, mora diaria, balances y generación de PDF.
    - `backend/app/routes/`: Controladores / Blueprints HTTP (validación y respuestas REST).
    - `backend/app/utils/`: Helpers de autenticación (`auth.py`), validaciones y formateo.
  - Tareas programadas: `backend/app/commands.py` (`flask procesar-vencimientos-contratos --dias 30`, apto para Cron Jobs).
- **Base de Datos:** Producción en **TiDB Serverless v8.5.3** (compatible MySQL); desarrollo local en MariaDB (`gestion_alquileres_db`) motor **InnoDB** (`utf8mb4_unicode_ci`).
  - Tablas: `usuarios`, `propiedades`, `inquilinos`, `contratos`, `pagos`.
  - Saneamiento idempotente de `AUTO_ID_CACHE`: `backend/saneamiento_auto_id_cache.py` (diagnóstico / `--aplicar` / `--eliminar-respaldos`) + `backend/db/saneamiento_autoincrement.sql`. Prohibido renumerar ids (rompe comprobantes emitidos).
- **Frontend:** React 18+ (Vite) + React Router + Tailwind CSS + Lucide React.
  - Vistas operativas: Dashboard, Propiedades, Inquilinos, Contratos, Pagos (mes corriente) e Historial de Pagos (`/pagos/historial`).

## Convenciones Estrictas de Negocio y Datos
1. **Precisión Monetaria:** Prohibido usar tipos flotantes para dinero. Utilizar `DECIMAL(12, 2)` en base de datos y `Numeric(12, 2)` / tipo `Decimal` en Python.
2. **Cálculo de Pagos y Mora:**
   - La mora diaria es punitoria y no forma parte del canon de alquiler base (RF05 compara bases contra el canon).
   - Los importes base e interés de mora se registran y desglosan por separado (`dias_retraso`, `interes_mora`).
3. **Módulo de Pagos:**
   - `/pagos`: Muestra exclusivamente el mes corriente sin tarjetas de métricas tipo dashboard.
   - `/pagos/historial`: Ruta dedicada con selector de mes/año, opción "Todos los meses" y filtros.
4. **Mapeo de Estados:**
   - Propiedades: `disponible`, `alquilada`, `mantenimiento`.
   - Contratos: `activo`, `finalizado`, `rescindido`.
   - Medios de pago: `efectivo`, `transferencia`, `deposito`.
5. **Autenticación:** JWT con validación estricta de `token_version` en cada consulta protegida.
6. **Borrados e integridad (HTTP 409, solo `ADMIN`):**
   - Inquilinos: cascada limitada a contratos inactivos **sin pagos** (libera cada propiedad a `disponible`); 409 si hay contrato activo o contratos con pagos.
   - Contratos: solo no activos y **sin pagos** (la UI lo expone en la pestaña Historial); 409 en caso contrario.
   - Anular un pago revoca su enlace público de recibo (pasa a `404`).
7. **Recibos públicos (WhatsApp):** token firmado de propósito único (`proposito: recibo-pago`, 365 días, sin usuario ni privilegios) vía `GET /api/pagos/<id>/recibo-token`; descarga anónima en `GET /api/pagos/<id>/recibo?token=...` (401 sin credenciales, 403 token ajeno, 404 pago anulado). URLs absolutas tras el proxy de Render leyendo `X-Forwarded-Proto`.

## Reglas Críticas de Estabilidad (Windows / Flask / Vite)
1. **Conexión a BD:** `SQLALCHEMY_ENGINE_OPTIONS` debe incluir obligatoriamente `pool_pre_ping: True` y `pool_recycle: 280` para evitar cierres de socket (`WinError 10053`).
2. **Flask-Limiter:** Las peticiones CORS pre-flight `OPTIONS` deben estar exentas de rate limiting mediante `@limiter.request_filter` para evitar errores `429` ante montajes paralelos de React.
3. **Separación de Responsabilidades:** Prohibido ejecutar consultas ORM directas en `routes/`; delegar siempre a `services/`.
4. **Enfoque quirúrgico:** No reescribir módulos completos innecesariamente; mantener retrocompatibilidad y comprobar con `npm run build` en frontend.
5. **CORS productivo:** `CORS_ORIGINS` fusiona la variable de entorno con los valores por defecto (`localhost:5173`, `127.0.0.1:5173`, `https://rentasimple.vercel.app`) y `supports_credentials=True`. No usar comodines con credenciales.
6. **Monitoreo:** Mitigar el *cold start* de Render con un cron externo de pings periódicos a `GET /api/health`.

## Comandos Clave de Desarrollo
- **Backend:**
  ```powershell
  cd backend
  .\venv\Scripts\Activate.ps1
  python run.py