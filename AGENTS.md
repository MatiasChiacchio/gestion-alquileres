# AGENTS.md — Gestión de Alquileres

## Idioma y Comunicación
- Responder, explicar y documentar siempre en **español**.
- Mensajes de commit (formato Conventional Commits), nombres de variables, docstrings y comentarios técnicos en español.

## Entorno y Quirks Operativos
- **Ubicación de trabajo:** `C:\Proyectos\gestion-alquileres`.
- **Entorno virtual Backend:** Usar estrictamente el intérprete dedicado en `backend\venv\Scripts\python.exe`. Prohibido invocar `python` o `pip` globales de Windows.
- **Gestión de Base de Datos:** MariaDB corriendo localmente mediante **Laragon** (puerto 3306, base `gestion_alquileres_db`).
- **Frontend:** Node.js / Vite en `frontend/` (`npm run dev` en puerto 5173).
- **Archivos ignorados:** Respetar rigurosamente el archivo `.gitignore` (`.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`).

## Stack Técnico y Arquitectura
- **Backend:** Python 3.11+ con **Flask**, **Flask-SQLAlchemy**, **Flask-CORS**, **Flask-Limiter**, **PyMySQL** y **ReportLab**.
  - Patrón de diseño: *Application Factory* (`backend/app/__init__.py`).
  - Arquitectura en capas:
    - `backend/app/models/`: Entidades de dominio y persistencia ORM con métodos `.to_dict()`.
    - `backend/app/services/`: Lógica de negocio, mora diaria, balances y generación de PDF.
    - `backend/app/routes/`: Controladores / Blueprints HTTP (validación y respuestas REST).
    - `backend/app/utils/`: Helpers de autenticación (`auth.py`), validaciones y formateo.
- **Base de Datos:** MariaDB (`gestion_alquileres_db`) motor **InnoDB** (`utf8mb4_unicode_ci`).
  - Tablas: `usuarios`, `propiedades`, `inquilinos`, `contratos`, `pagos`.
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

## Reglas Críticas de Estabilidad (Windows / Flask / Vite)
1. **Conexión a BD:** `SQLALCHEMY_ENGINE_OPTIONS` debe incluir obligatoriamente `pool_pre_ping: True` y `pool_recycle: 280` para evitar cierres de socket (`WinError 10053`).
2. **Flask-Limiter:** Las peticiones CORS pre-flight `OPTIONS` deben estar exentas de rate limiting mediante `@limiter.request_filter` para evitar errores `429` ante montajes paralelos de React.
3. **Separación de Responsabilidades:** Prohibido ejecutar consultas ORM directas en `routes/`; delegar siempre a `services/`.
4. **Enfoque quirúrgico:** No reescribir módulos completos innecesariamente; mantener retrocompatibilidad y comprobar con `npm run build` en frontend.

## Comandos Clave de Desarrollo
- **Backend:**
  ```powershell
  cd backend
  .\venv\Scripts\Activate.ps1
  python run.py