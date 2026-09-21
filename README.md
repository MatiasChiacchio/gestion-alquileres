# Gestión de Alquileres — Plataforma integral de administración inmobiliaria

![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Backend-Flask_3-000000?logo=flask&logoColor=white)
![TiDB](https://img.shields.io/badge/Base_de_datos-TiDB_Serverless_v8.5.3-DC382D?logo=mysql&logoColor=white)
![SQLAlchemy](https://img.shields.io/badge/ORM-SQLAlchemy-D71F00?logo=python&logoColor=white)
![JWT](https://img.shields.io/badge/Auth-JWT_con_token__version-000000?logo=jsonwebtokens&logoColor=white)
![ReportLab](https://img.shields.io/badge/PDF-ReportLab Servidor-C0272D)
![React](https://img.shields.io/badge/Frontend-React_19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Bundler-Vite_8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/UI-Tailwind_CSS_dark--first-06B6D4?logo=tailwindcss&logoColor=white)
![jsPDF](https://img.shields.io/badge/Recibos-jsPDF_cliente-FF6159)
![Lucide](https://img.shields.io/badge/Iconos-Lucide_React-F56565)
![Render](https://img.shields.io/badge/Backend-Render-46E3B7?logo=render&logoColor=black)
![Vercel](https://img.shields.io/badge/Frontend-Vercel-000000?logo=vercel&logoColor=white)
![Resend](https://img.shields.io/badge/Email-Resend_API-000000)

Plataforma web integral para la administración inmobiliaria: gestión de **propiedades**, **contratos de locación**, **cobranzas de alquileres con mora** y **usuarios con roles** (`ADMIN`, `OPERADOR`). Incluye tablero operativo, recibos oficiales con desglose contable, alertas de vencimiento y recuperación de contraseña por correo.

---

## 1. Descripción general del proyecto

Sistema cliente-servidor desacoplado bajo API REST, con backend en capas (rutas → servicios → modelos) y frontend SPA con enrutado protegido por rol.

| Capa | Stack |
|------|-------|
| **Backend** | Python 3.10+ / Flask 3 (Application Factory + Blueprints), SQLAlchemy 3, **TiDB Serverless v8.5.3** en producción (compatible MySQL) con `AUTO_ID_CACHE=1` por tabla, JWT propio con `token_version` (PyJWT), ReportLab para recibos PDF en servidor, correo vía API HTTP de **Resend** (SDK, sin SMTP), Flask-CORS (orígenes local + Vercel por defecto, `supports_credentials`), Flask-Limiter, PyMySQL, Waitress para producción |
| **Frontend** | React 19 (Vite 8) desplegado en **Vercel**, Tailwind CSS v4 con sistema **dark-first permanente**, Lucide React, jsPDF para comprobantes en cliente (+ `html2canvas` como apoyo de captura cuando se requiere), Axios, React Router 7, Framer Motion |
| **Base de datos** | **TiDB Serverless v8.5.3** en producción (compatible MySQL, puerto `4000`); MariaDB local vía Laragon (puerto `3306`) para desarrollo; SQLite solo para pruebas aisladas en `backend/tests/`. Base `gestion_alquileres_db`. Tablas: `usuarios`, `propiedades`, `inquilinos`, `contratos`, `pagos` |
| **Acceso** | Roles `ADMIN` y `OPERADOR`. Borrados (`DELETE`) y panel `/usuarios` restringidos a `ADMIN`. Sesión con validación estricta de `token_version` (revoca JWT previos al cambiar clave o deshabilitar cuenta) |

### Arquitectura

- **Backend (`backend/app/`):** `models/` (entidades ORM con `.to_dict()` y `__table_args__ = {"mysql_auto_id_cache": "1"}` en cada tabla por TiDB), `services/` (lógica de negocio transaccional: mora diaria, balances, PDF, alertas, correo Resend), `routes/` (Blueprints HTTP: validación y códigos de estado, sin consultas ORM directas), `utils/` (`auth.py` con `@jwt_requerido` / `@roles_requeridos`), `middlewares/` (manejo global de excepciones).
- **Auto-incremento en TiDB:** TiDB reserva `AUTO_INCREMENT` en lotes de 30000 por nodo; con `AUTO_ID_CACHE=1` los ids crecen de a 1. El script idempotente `backend/saneamiento_auto_id_cache.py` (diagnóstico, `--aplicar`, `--eliminar-respaldos`) migra tablas preexistentes sin renumerar ids ni romper comprobantes ya emitidos.
- **CORS producción:** `CORS_ORIGINS` fusiona la variable de entorno con los valores por defecto (`http://localhost:5173`, `http://127.0.0.1:5173`, `https://gestion-alquileres-tan.vercel.app`), con `supports_credentials=True`, métodos `GET/POST/PUT/PATCH/DELETE/OPTIONS` y cabeceras `Content-Type, Authorization` sobre `/api/*`.
- **Esquema tras proxy:** las URLs absolutas de recibos respetan `X-Forwarded-Proto` del proxy inverso de Render (sin `ProxyFix`, lectura directa del header con fallback a `https`).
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

### Integridad en borrados (HTTP 409)

Todos los `DELETE` están restringidos al rol `ADMIN`. La integridad contable se protege devolviendo `409 Conflict` en lugar de borrar con datos asociados:

| Entidad | Regla de borrado | Bloqueo con 409 |
|---------|------------------|-----------------|
| **Inquilinos** (`DELETE /api/inquilinos/<id>`) | Cascada limitada a contratos **inactivos sin pagos** (vía `eliminar_contrato`, que libera cada propiedad a `disponible`); retorna `{"eliminado": true, "contratos_eliminados": [...]}` | Contrato activo, o algún contrato con pagos registrados |
| **Contratos** (`DELETE /api/contratos/<id>`, expuesto en la pestaña **Historial** del frontend con modal de confirmación) | Exclusivo para contratos **no activos y sin pagos**; libera la propiedad si no le queda otro contrato activo | Contrato activo o con pagos en el historial |
| **Propiedades** | Solo sin contratos asociados | Historial o contrato activo |
| **Pagos** (anulación) | Elimina el registro y altera el saldo del período; **revoca el enlace público** del recibo (pasa a responder `404`) | — |

### Cobranzas y mora

- **Pagos parciales:** un período (`YYYY-MM`) puede saldarse en varios pagos; cálculo automático de saldos adeudados y arrastre por período.
- **Días de atraso:** cada pago registra `dias_retraso` e `interes_mora` por separado. La mora diaria es **punitoria** y **no forma parte del canon base** (RF05 compara bases contra el canon).
- **Mora opt-in (bonificable):** tanto en alta (`POST /api/pagos`) como en edición (`PUT /api/pagos/<id>`) se puede cobrar o **bonificar punitorios sin tocar el canon base**.
- **Medios de pago:** `efectivo`, `transferencia`, `deposito`.
- **Módulo de pagos:** `/pagos` muestra **exclusivamente el mes corriente** sin tarjetas de métricas tipo dashboard; `/pagos/historial` es la ruta dedicada con **selector de mes/año, opción "Todos los meses" y filtros**.
- **Recibos oficiales:** desglose contable exhaustivo (canon pactado, base imputada, mora cobrada o bonificada, total cobrado y saldo del período). Doble vía: **ReportLab en servidor** (`pdf_service.py` + `GET /api/pagos/<id>/recibo`) y **jsPDF en cliente** (`frontend/src/utils/pdfGenerator.js`, formato `REC-000123`).
- **Enlaces públicos de recibos (WhatsApp):** `GET /api/pagos/<id>/recibo-token` (con JWT) emite un token firmado de **propósito único** (`proposito: recibo-pago`, vigencia **365 días**) y la URL absoluta del comprobante. `GET /api/pagos/<id>/recibo?token=...` descarga el PDF **sin sesión**: solo identifica el pago (sin usuario ni privilegios, nunca expone el JWT de sesión). Matriz de acceso: sin credenciales → `401`; token de otro pago → `403`; pago inexistente o anulado → `404` (la anulación revoca el enlace).

### Alertas y notificaciones

- **Flujo idempotente de avisos de vencimiento a 30 días** (`alerta_service.py` + `alerta_routes.py` → `/api/alertas`) con trazabilidad en `contratos.notificado_vencimiento_30d` (se marca una sola vez, no se re-notifica).
- **Correo vía API HTTP de Resend** (SDK `resend`, sin SMTP: los puertos salientes están bloqueados en Render) para recuperación de contraseña y recordatorios; `enviar_correo(...)` retorna `True/False` con `logging` sin interrumpir a quien llama. Datos bancarios de transferencia y botón opcional de **Mercado Pago** (`MERCADOPAGO_ACCESS_TOKEN`) en los recordatorios.
- **Tarea programada de vencimientos:** comando Flask `flask procesar-vencimientos-contratos --dias 30` (`backend/app/commands.py`), apto para Cron Jobs: notifica contratos activos que vencen en el plazo y reporta `{encontrados, enviados, errores}`.

### Interfaz

- **Sistema de diseño dark-first permanente unificado al 100 %** (Tailwind v4 + `ThemeContext`, script anti-FOUC en `index.html`).
- **Modales contenidos con scroll interno** (`ModalAlerta`, `ModalComprobante`, `ModalEditarPago`, `ConfirmModal`): nunca desbordan el *viewport*.
- ***Code-splitting* por rutas** en el frontend (`React.lazy` + `Suspense` en `App.jsx` con `CargadorRuta`).
- **Mobile-first con drawer responsive** (`Layout.jsx`): en móvil, header compacto con botón hamburguesa, drawer lateral con *backdrop* (cierra por navegación, botón o tecla `Escape`) y avatar de sesión; desde `md` en adelante, barra lateral estática.
- **Favicon personalizado** (`/icon-casa.png`) servido desde los assets estáticos de Vite (`frontend/public/`).
- **Rutas frontend:** `/dashboard`, `/propiedades`, `/inquilinos`, `/contratos`, `/pagos`, `/pagos/historial`, `/usuarios` (solo `ADMIN`), `/login`, `/forgot-password`, `/reset-password`. Alias legacy `/cobros` → `PagosPage`.

---

## 3. Requisitos previos

| Requisito | Versión / detalle |
|-----------|-------------------|
| Python | 3.10+ (recomendado 3.11+) |
| Node.js y npm | Node.js 18+ y npm (frontend Vite 8) |
| Servidor MySQL-compatible | **Producción:** TiDB Serverless v8.5.3 (puerto `4000`). **Desarrollo local:** MariaDB vía **Laragon**, XAMPP o servicio local (puerto `3306`). Base `gestion_alquileres_db`. SQLite solo para pruebas aisladas en `backend/tests/` |

---

## 4. Guía de instalación y configuración

### 4.1. Clonación del repositorio

```bash
git clone <URL_DEL_REPOSITORIO>
cd gestion-alquileres
```

### 4.2. Backend (Flask + TiDB/MySQL)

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
# Producción (TiDB Serverless, puerto 4000) o desarrollo local (MariaDB, puerto 3306)
DATABASE_URL=mysql+pymysql://<usuario>:<clave>@<host>:4000/gestion_alquileres_db

# Administrador inicial (solo se crea si la tabla 'usuarios' está vacía; clave de mínimo 12 caracteres)
ADMIN_USERNAME=admin
ADMIN_EMAIL=admin@tuinmobiliaria.com
ADMIN_PASSWORD=coloca_aqui_una_contrasena_robusta_admin

# Orígenes CORS permitidos (lista separada por comas; local + Vercel ya incluidos por defecto)
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,https://gestion-alquileres-tan.vercel.app

# Correo vía API HTTP de Resend (los puertos SMTP están bloqueados en Render)
RESEND_API_KEY=re_tu_api_key_de_resend
MAIL_FROM=Gestión de Alquileres <tu_correo@tudominio.com>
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

Ejecutar **una vez** contra `gestion_alquileres_db` (idempotentes, `ADD COLUMN IF NOT EXISTS`, no borran datos). Requieren MySQL/MariaDB 10.2+ o TiDB (compatible):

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

> Contra TiDB Serverless usar el cliente `mysql` con el host/puerto de `DATABASE_URL` (puerto `4000`, TLS según el panel de TiDB Cloud).

#### Saneamiento de auto-incremento en TiDB (solo producción)

TiDB reservaba `AUTO_INCREMENT` en lotes de 30000 por nodo (`AUTO_ID_CACHE=30000`), lo que producía ids como `[1, 2, 30001, 60001]`. Los modelos nuevos ya nacen con `AUTO_ID_CACHE=1`; para tablas preexistentes, el script idempotente `backend/saneamiento_auto_id_cache.py` las recrea con la cláusula (swap atómico con respaldo, **sin renumerar ids** ni romper comprobantes emitidos):

```powershell
# Solo diagnostica (no modifica nada)
.\venv\Scripts\python.exe saneamiento_auto_id_cache.py
# Ejecuta el swap (ventana de mantenimiento, con backup previo vía mysqldump)
.\venv\Scripts\python.exe saneamiento_auto_id_cache.py --aplicar
# Elimina las tablas de respaldo una vez verificado
.\venv\Scripts\python.exe saneamiento_auto_id_cache.py --eliminar-respaldos
```

Diagnóstico SQL complementario: `backend/saneamiento_autoincrement.sql` (documenta la causa raíz verificada con `SHOW CREATE TABLE`).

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
│   ├── .env / .env.example    ← SECRET_KEY, DATABASE_URL (TiDB), RESEND_*, MAIL_FROM,
│   │                              ADMIN_*, CORS_ORIGINS, FRONTEND_URL
│   ├── seed.py / seed_mora.py ← Datos de prueba (general / escenario de mora)
│   ├── migracion_*.sql        ← Migraciones idempotentes (departamentos, provincia/localidad,
│   │                              rescisión, mora, notificación de vencimiento)
│   ├── saneamiento_auto_id_cache.py ← Saneamiento idempotente AUTO_ID_CACHE=1 en TiDB
│   │                              (diagnóstico, --aplicar, --eliminar-respaldos)
│   ├── saneamiento_autoincrement.sql ← Diagnóstico SQL de la causa raíz (saltos +30000)
│   ├── tests/                 ← Pruebas aisladas (SQLite)
│   └── app/                   ← Application Factory y arquitectura en capas
│       ├── __init__.py        ← create_app: CORS, blueprints, create_all, seeder admin, /api/health
│       ├── config.py          ← Config centralizada (BD TiDB + pool_pre_ping/recycle,
│       │                              JWT, Resend, CORS local+Vercel, Mercado Pago)
│       ├── extensions.py / commands.py ← Limiter/logs + CLI cron (procesar-vencimientos-contratos)
│       ├── models/            ← ORM + .to_dict() + AUTO_ID_CACHE=1: propiedad, inquilino,
│       │                        contrato, pago, usuario
│       ├── services/          ← Negocio: propiedad, inquilino, contrato, pago (mora RF05),
│       │                        pdf (ReportLab), auth (JWT 12 h + efímeros 15 min + tokens
│       │                        de recibo 365 d, RBAC, baja lógica),
│       │                        email (Resend HTTP), alerta (vencimiento 30 d), mercadopago
│       ├── routes/            ← Blueprints: auth, usuarios (ADMIN), propiedades, inquilinos,
│       │                        contratos, pagos (+/recibo y /recibo-token público), alertas
│       ├── utils/             ← auth.py (@jwt_requerido, @roles_requeridos, token_version), response_helper
│       └── middlewares/       ← Manejo global de excepciones
└── frontend/
    ├── index.html             ← Script anti-FOUC de tema oscuro + favicon /icon-casa.png
    ├── vite.config.js / eslint.config.js / package.json
    ├── .env / .env.example    ← VITE_API_URL (https de la API en producción)
    ├── public/                ← Assets estáticos: icon-casa.png, favicon.svg, icons.svg, robots.txt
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

## 6. Despliegue, monitoreo y verificación

### Destinos de despliegue

| Pieza | Destino | Notas |
|-------|---------|-------|
| Backend Flask | **Render** (Web Service) | Build: `pip install -r requirements.txt`. Servir con Waitress en producción. Variables de entorno: `SECRET_KEY`, `DATABASE_URL` (TiDB), `RESEND_API_KEY`, `MAIL_FROM`, `CORS_ORIGINS`, `FRONTEND_URL`, `MERCADOPAGO_ACCESS_TOKEN`, `TRANSFER_*` |
| Frontend React | **Vercel** (`https://gestion-alquileres-tan.vercel.app`) | Build: `npm run build`. Variable: `VITE_API_URL` con el `https` de la API en Render |
| Base de datos | **TiDB Serverless v8.5.3** | Compatible MySQL (puerto `4000`). Aplicar migraciones `*.sql` y el saneamiento `AUTO_ID_CACHE` una sola vez |

### Mitigación de *cold start* en Render

El plan gratuito de Render suspende el servicio por inactividad. Estrategia: **cron job externo con pings periódicos** al endpoint de salud (sin autenticación, no toca la BD más allá de `SELECT 1`):

```text
GET https://<tu-servicio>.onrender.com/api/health
→ 200 {"status": "ok", "database": "conectada"} · 503 si la BD no responde
```

Configurar el intervalo en el proveedor de cron (cada 5–14 minutos mantiene el servicio tibio). La tarea de vencimientos (`flask procesar-vencimientos-contratos --dias 30`) puede programarse como Cron Job independiente.

### Comandos de verificación

```powershell
# Frontend: compilación de producción (obligatoria tras cambios de UI)
cd frontend
npm run build

# Backend: sintaxis de los módulos tocados por la migración de correo/CORS
cd ..\backend
.\venv\Scripts\python.exe -m py_compile app\services\email_service.py app\config.py app\__init__.py

# Salud de la API (local o Render)
curl http://127.0.0.1:5000/api/health

# Saneamiento TiDB en modo diagnóstico (no modifica nada)
.\venv\Scripts\python.exe saneamiento_auto_id_cache.py
```

---

*Proyecto de uso interno inmobiliario. Backend Flask en Render + frontend Vite en Vercel (`gestion-alquileres-tan.vercel.app`) + TiDB Serverless v8.5.3. Desarrollo local: `backend/` (puerto 5000) + `frontend/` (puerto 5173) + MariaDB vía Laragon (puerto 3306).*
