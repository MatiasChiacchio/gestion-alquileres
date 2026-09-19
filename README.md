# Gestión de Alquileres — Plataforma integral de administración inmobiliaria

![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Backend-Flask_3-000000?logo=flask&logoColor=white)
![MariaDB](https://img.shields.io/badge/Base_de_datos-MariaDB-003545?logo=mariadb&logoColor=white)
![SQLAlchemy](https://img.shields.io/badge/ORM-SQLAlchemy-D71F00?logo=python&logoColor=white)
![JWT](https://img.shields.io/badge/Auth-JWT_con_token__version-000000?logo=jsonwebtokens&logoColor=white)
![ReportLab](https://img.shields.io/badge/PDF-ReportLab Servidor-C0272D)
![React](https://img.shields.io/badge/Frontend-React_19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Bundler-Vite_8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/UI-Tailwind_CSS_dark--first-06B6D4?logo=tailwindcss&logoColor=white)
![jsPDF](https://img.shields.io/badge/Recibos-jsPDF_cliente-FF6159)
![Lucide](https://img.shields.io/badge/Iconos-Lucide_React-F56565)

Plataforma web integral para la administración inmobiliaria: gestión de **propiedades**, **contratos de locación**, **cobranzas de alquileres con mora** y **usuarios con roles** (`ADMIN`, `OPERADOR`). Incluye tablero operativo, recibos oficiales con desglose contable, alertas de vencimiento y recuperación de contraseña por correo.

---

## 1. Descripción general del proyecto

Sistema cliente-servidor desacoplado bajo API REST, con backend en capas (rutas → servicios → modelos) y frontend SPA con enrutado protegido por rol.

| Capa | Stack |
|------|-------|
| **Backend** | Python 3.10+ / Flask 3 (Application Factory + Blueprints), SQLAlchemy 3, MariaDB en producción (o SQLite para pruebas aisladas en `backend/tests/`), JWT propio con `token_version` (PyJWT), ReportLab para recibos PDF en servidor, Flask-CORS, Flask-Limiter, PyMySQL, Waitress para producción |
| **Frontend** | React 19 (Vite 8), Tailwind CSS v4 con sistema **dark-first permanente**, Lucide React, jsPDF para comprobantes en cliente (+ `html2canvas` como apoyo de captura cuando se requiere), Axios, React Router 7, Framer Motion |
| **Base de datos** | MariaDB `gestion_alquileres_db` (InnoDB, `utf8mb4_unicode_ci`). Tablas: `usuarios`, `propiedades`, `inquilinos`, `contratos`, `pagos` |
| **Acceso** | Roles `ADMIN` y `OPERADOR`. Borrados (`DELETE`) y panel `/usuarios` restringidos a `ADMIN`. Sesión con validación estricta de `token_version` (revoca JWT previos al cambiar clave o deshabilitar cuenta) |

### Arquitectura

- **Backend (`backend/app/`):** `models/` (entidades ORM con `.to_dict()`), `services/` (lógica de negocio transaccional: mora diaria, balances, PDF, alertas), `routes/` (Blueprints HTTP: validación y códigos de estado, sin consultas ORM directas), `utils/` (`auth.py` con `@jwt_requerido` / `@roles_requeridos`), `middlewares/` (manejo global de excepciones).
- **Estabilidad Windows / Flask / Vite:** `SQLALCHEMY_ENGINE_OPTIONS` con `pool_pre_ping=True` y `pool_recycle=280` (evita `WinError 10053`); las peticiones CORS pre-flight `OPTIONS` están exentas de *rate limiting* vía `@limiter.request_filter` (evita `429` por montajes paralelos de React).

---

## 2. Características y reglas de negocio clave

### Gestión inmobiliaria

- **Ubicación geográfica normalizada:** jerarquía `Provincia` → `Localidad` → `Dirección` (columnas `provincia`, `localidad` obligatorias por validación en altas nuevas; `NULLABLE` para no romper filas históricas).
- **Tipos de inmuebles:** casas, departamentos, locales, cocheras, etc. (campo `tipo`). Si `tipo == 'departamento'`, se habilitan datos de unidad: `piso`, `numero_depto` (`numero_depto`), `torre` y `expensas` (`DECIMAL(12,2)`).
- **Estados de propiedad:** `disponible`, `alquilada`, `mantenimiento`. **Precisión monetaria estricta:** prohibidos los flotantes para dinero; `DECIMAL(12,2)` en BD y `Numeric(12,2)` / `Decimal` en Python (`precio_base`, `monto_mensual`, `monto`, `interes_mora`).

### Contratos

| Aspecto | Detalle |
|---------|---------|
| Estados | `activo`, `finalizado`, `rescindido` |
| Vistas | Separación entre **contratos vigentes** e **historial de finalizados/rescindidos** |
| Rescisión formal | Registro de `fecha_rescision` + `motivo_rescision` con **liberación automática** de la unidad a estado `disponible` |
| Condiciones económicas | `monto_mensual`, `dia_pago` (1–31, por defecto 10) y `porcentaje_mora_diaria` (% diario punitorio) |

### Cobranzas y mora

- **Pagos parciales:** un período (`YYYY-MM`) puede saldarse en varios pagos; cálculo automático de saldos adeudados y arrastre por período.
- **Días de atraso:** cada pago registra `dias_retraso` e `interes_mora` por separado. La mora diaria es **punitoria** y **no forma parte del canon base** (RF05 compara bases contra el canon).
- **Mora opt-in (bonificable):** tanto en alta (`POST /api/pagos`) como en edición (`PUT /api/pagos/<id>`) se puede cobrar o **bonificar punitorios sin tocar el canon base**.
- **Medios de pago:** `efectivo`, `transferencia`, `deposito`.
- **Módulo de pagos:** `/pagos` muestra **exclusivamente el mes corriente** sin tarjetas de métricas tipo dashboard; `/pagos/historial` es la ruta dedicada con **selector de mes/año, opción "Todos los meses" y filtros**.
- **Recibos oficiales:** desglose contable exhaustivo (canon pactado, base imputada, mora cobrada o bonificada, total cobrado y saldo del período). Doble vía: **ReportLab en servidor** (`pdf_service.py` + `GET /api/pagos/<id>/recibo`) y **jsPDF en cliente** (`frontend/src/utils/pdfGenerator.js`, formato `REC-000123`).

### Alertas y notificaciones

- **Flujo idempotente de avisos de vencimiento a 30 días** (`alerta_service.py` + `alerta_routes.py` → `/api/alertas`) con trazabilidad en `contratos.notificado_vencimiento_30d` (se marca una sola vez, no se re-notifica).
- **Correo SMTP** (Gmail + contraseña de aplicación) para recuperación de contraseña y recordatorios; datos bancarios de transferencia y botón opcional de **Mercado Pago** (`MERCADOPAGO_ACCESS_TOKEN`) en los recordatorios.

### Interfaz

- **Sistema de diseño dark-first permanente unificado al 100 %** (Tailwind v4 + `ThemeContext`, script anti-FOUC en `index.html`).
- **Modales contenidos con scroll interno** (`ModalAlerta`, `ModalComprobante`, `ModalEditarPago`, `ConfirmModal`): nunca desbordan el *viewport*.
- ***Code-splitting* por rutas** en el frontend (`React.lazy` + `Suspense` en `App.jsx` con `CargadorRuta`).
- **Rutas frontend:** `/dashboard`, `/propiedades`, `/inquilinos`, `/contratos`, `/pagos`, `/pagos/historial`, `/usuarios` (solo `ADMIN`), `/login`, `/forgot-password`, `/reset-password`. Alias legacy `/cobros` → `PagosPage`.

---

## 3. Requisitos previos

| Requisito | Versión / detalle |
|-----------|-------------------|
| Python | 3.10+ (recomendado 3.11+) |
| Node.js y npm | Node.js 18+ y npm (frontend Vite 8) |
| Servidor MariaDB / MySQL | Vía **Laragon**, XAMPP o servicio local; puerto `3306`, base `gestion_alquileres_db` (producción). SQLite solo para pruebas aisladas en `backend/tests/` |

---

## 4. Guía de instalación y configuración

### 4.1. Clonación del repositorio

```bash
git clone <URL_DEL_REPOSITORIO>
cd gestion-alquileres
```

### 4.2. Backend (Flask + MariaDB)

Ubicación: `backend/`. Usar **estrictamente** el intérprete dedicado en `backend\venv\Scripts\python.exe` (prohibido `python`/`pip` globales de Windows).

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

#### Configuración del archivo `.env`

Copiar la plantilla y completar los valores (ver `backend/.env.example`):

```powershell
Copy-Item .env.example .env
```

Ejemplo mínimo (no usar en producción):

```env
FLASK_APP=run.py
FLASK_ENV=development
# Mínimo 32 caracteres. Generar con: python -c "import secrets; print(secrets.token_hex(32))"
SECRET_KEY=coloca_aqui_una_clave_aleatoria_de_al_menos_32_caracteres
DATABASE_URL=mysql+pymysql://root:tu_password@localhost:3306/gestion_alquileres_db

# Administrador inicial (solo se crea si la tabla 'usuarios' está vacía; clave de mínimo 12 caracteres)
ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@tuinmobiliaria.com
ADMIN_PASSWORD=coloca_aqui_una_contrasena_robusta_admin

# Orígenes CORS permitidos (lista separada por comas)
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173

# Correo SMTP (Gmail con contraseña de aplicación de 16 caracteres)
MAIL_SERVER=smtp.gmail.com
MAIL_PORT=587
MAIL_USE_TLS=True
MAIL_USERNAME=tu_correo@gmail.com
MAIL_PASSWORD=tu_app_password_de_16_caracteres
MAIL_DEFAULT_SENDER=Gestión de Alquileres <tu_correo@gmail.com>
```

Variables opcionales (también en `.env.example`):

```env
# Mercado Pago (botón de pago en recordatorios; sin token los correos salen igual con transferencia)
MERCADOPAGO_ACCESS_TOKEN=tu_access_token_de_mercado_pago
# Datos bancarios para transferencia
TRANSFER_BANCO=nombre_del_banco
TRANSFER_CBU=0000000000000000000000
TRANSFER_ALIAS=TU.ALIAS.MP
TRANSFER_TITULAR=nombre_del_titular
# URL pública del frontend (enlace de recuperación de contraseña)
FRONTEND_URL=http://localhost:5173
```

> Sin `SECRET_KEY` válida la app no arranca en producción; en desarrollo se genera una efímera. Sin variables `ADMIN_*` no se crea ningún usuario inicial.

#### Scripts de migración SQL (orden cronológico)

Ejecutar **una vez** contra `gestion_alquileres_db` (idempotentes, `ADD COLUMN IF NOT EXISTS`, no borran datos). Requieren MariaDB 10.2+:

1. `backend/migracion_departamentos.sql` — columnas de unidad (`piso`, `numero_depto`, `torre`, `expensas`).
2. `backend/migracion_provincia_localidad.sql` — ubicación jerárquica (`provincia`, `localidad`).
3. `backend/migracion_rescision_contrato.sql` — trazabilidad de rescisión (`fecha_rescision`, `motivo_rescision`).

Migraciones complementarias ya incluidas en el historial (aplicar si la base es anterior):

- `backend/migracion_mora.sql` — `dia_pago`, `porcentaje_mora_diaria` en `contratos`; `dias_retraso`, `interes_mora` en `pagos`.
- `backend/migracion_notificacion_vencimiento.sql` — flag idempotente `notificado_vencimiento_30d` en `contratos`.

Ejemplo con cliente MySQL/MariaDB:

```powershell
mysql -u root -p gestion_alquileres_db < migracion_departamentos.sql
mysql -u root -p gestion_alquileres_db < migracion_provincia_localidad.sql
mysql -u root -p gestion_alquileres_db < migracion_rescision_contrato.sql
mysql -u root -p gestion_alquileres_db < migracion_mora.sql
mysql -u root -p gestion_alquileres_db < migracion_notificacion_vencimiento.sql
```

#### Carga de datos de prueba

```powershell
# Datos generales de demostración
.\venv\Scripts\python.exe seed.py
# Escenario específico de mora / pagos parciales
.\venv\Scripts\python.exe seed_mora.py
```

#### Ejecución del servidor

```powershell
# Desarrollo (puerto 5000, recarga con debug)
.\venv\Scripts\python.exe run.py
# Alternativa vía CLI de Flask
flask run
```

En producción servir con **Waitress** (nunca `debug` con `FLASK_ENV=production` o `FLASK_DEBUG=0`). Endpoints base: `http://127.0.0.1:5000/api` · salud: `GET /api/health`.

### 4.3. Frontend (React + Vite)

Ubicación: `frontend/`.

```powershell
cd frontend
npm install
Copy-Item .env.example .env
```

Configuración de `.env` (ver `frontend/.env.example`):

```env
# URL base del backend Flask (debe ser https en producción)
VITE_API_URL=http://127.0.0.1:5000/api
```

```powershell
# Modo desarrollo (puerto 5173)
npm run dev
# Compilación para producción (verificar siempre tras cambios de UI)
npm run build
# Vista previa de la compilación
npm run preview
```

> Respetar `.gitignore`: nunca versionar `.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`.

---

## 5. Estructura del repositorio

```text
gestion-alquileres/
├── AGENTS.md                  ← Reglas del proyecto (stack, convenciones, comandos)
├── README.md
├── backend/
│   ├── run.py                 ← Punto de entrada (create_app, puerto 5000)
│   ├── requirements.txt       ← Flask, SQLAlchemy, CORS, Limiter, PyMySQL, ReportLab, PyJWT…
│   ├── .env / .env.example    ← SECRET_KEY, DATABASE_URL, MAIL_*, ADMIN_*, FRONTEND_URL
│   ├── seed.py / seed_mora.py ← Datos de prueba (general / escenario de mora)
│   ├── migracion_*.sql        ← Migraciones idempotentes (departamentos, provincia/localidad,
│   │                              rescisión, mora, notificación de vencimiento)
│   ├── tests/                 ← Pruebas aisladas (SQLite)
│   └── app/                   ← Application Factory y arquitectura en capas
│       ├── __init__.py        ← create_app: CORS, blueprints, create_all, seeder admin, /api/health
│       ├── config.py          ← Config centralizada (BD con pool_pre_ping/recycle, JWT, SMTP, Mercado Pago)
│       ├── extensions.py / commands.py
│       ├── models/            ← ORM + .to_dict(): propiedad, inquilino, contrato, pago, usuario
│       ├── services/          ← Negocio: propiedad, inquilino, contrato, pago (mora RF05),
│       │                        pdf (ReportLab), auth (JWT 12 h + efímeros 15 min, RBAC, baja lógica),
│       │                        email (SMTP), alerta (vencimiento 30 d), mercadopago
│       ├── routes/            ← Blueprints: auth, usuarios (ADMIN), propiedades, inquilinos,
│       │                        contratos, pagos (+/recibo), cobros (compat), alertas
│       ├── utils/             ← auth.py (@jwt_requerido, @roles_requeridos, token_version), response_helper
│       └── middlewares/       ← Manejo global de excepciones
└── frontend/
    ├── index.html             ← Script anti-FOUC de tema oscuro
    ├── vite.config.js / eslint.config.js / package.json
    ├── .env / .env.example    ← VITE_API_URL
    └── src/
        ├── main.jsx           ← Entrada (StrictMode + ThemeProvider + App)
        ├── App.jsx            ← Router + AuthProvider con code-splitting (lazy/Suspense);
        │                        /usuarios bajo RoleRoute(ADMIN)
        ├── index.css / App.css← Tailwind v4 (@custom-variant dark)
        ├── api/               ← client.js (Axios + Bearer + interceptor 401), authStorage,
        │                        authService, usuarioService, propiedadService,
        │                        inquilinoService, contratoService, pagoService, alertaService
        ├── context/           ← AuthContext (isAdmin/isOperador, login/logout), ThemeContext (dark-first)
        ├── components/        ← Layout, ProtectedRoute, RoleRoute, ConfirmModal, ModalAlerta,
        │                        ModalComprobante, ModalEditarPago, TablaPagos,
        │                        TablaCobrosPendientes, PasswordInput
        ├── pages/             ← Dashboard, Propiedades, Inquilinos, Contratos,
        │                        Pagos (mes corriente), PagosHistorial (selector + Todos los meses),
        │                        Usuarios (ADMIN), Login, Forgot/ResetPassword, NotFound
        └── utils/             ← pdfGenerator.js (jsPDF, REC-000123 + desglose contable),
                                 formatters.js, pagos.js, propiedades.js
```

### Tabla rápida de estados

| Entidad | Valores válidos |
|---------|-----------------|
| Propiedades | `disponible`, `alquilada`, `mantenimiento` |
| Contratos | `activo`, `finalizado`, `rescindido` |
| Medios de pago | `efectivo`, `transferencia`, `deposito` |
| Roles | `ADMIN`, `OPERADOR` |

---

*Proyecto de uso interno inmobiliario. Backend Flask en `backend/` (puerto 5000) + frontend Vite en `frontend/` (puerto 5173) + MariaDB `gestion_alquileres_db` (puerto 3306).*
