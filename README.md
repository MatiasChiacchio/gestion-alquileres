# RentaSimple — SaaS multi-tenant de gestión de alquileres

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Backend-Flask_3-000000?logo=flask&logoColor=white)
![React](https://img.shields.io/badge/Frontend-React_19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Bundler-Vite_8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/UI-Tailwind_CSS_v4-06B6D4?logo=tailwindcss&logoColor=white)
![TiDB](https://img.shields.io/badge/Base_de_datos-TiDB_Serverless-DC382D?logo=mysql&logoColor=white)
![Tests](https://img.shields.io/badge/Tests-184-4CAF50?logo=pytest&logoColor=white)

**RentaSimple** es un SaaS multi-tenant para la gestión integral de alquileres inmobiliarios: contratos, cobros, ajustes periódicos por IPC, depósitos en garantía y alertas automáticas. Cada inmobiliaria u organización opera como un tenant aislado (`cuenta`) con sus usuarios, propiedades, inquilinos, contratos y pagos propios.

Frontend en producción: `https://rentasimple.vercel.app`. Backend Flask servido con gunicorn en Render. Correo transaccional vía API HTTP de Resend (sin SMTP).

---

## 1. Descripción general

| Aspecto | Detalle |
|---------|---------|
| **Producto** | Gestión de propiedades, propietarios, inquilinos, contratos, liquidación de alquileres y expensas, mora punitoria diaria, depósitos en garantía, comprobantes PDF y recordatorios por correo |
| **Modelo** | SaaS multi-tenant con aislamiento lógico por `cuenta_id` |
| **Backend** | Python 3.11+, Flask 3, Flask-SQLAlchemy, Flask-CORS, Flask-Limiter, PyMySQL, PyJWT, ReportLab, Resend SDK, gunicorn |
| **Frontend** | React 19, Vite 8, React Router 7, Tailwind CSS v4, Lucide React, Axios |
| **Base de datos** | TiDB Serverless (compatible MySQL 8.0, puerto `4000`, base `gestion_alquileres_db`) en producción; MariaDB local vía Laragon (puerto `3306`) en desarrollo; SQLite en memoria solo para pruebas |
| **Despliegue** | Backend: Web Service en Render · Frontend: Vercel |

Patrón backend: *Application Factory* en `backend/app/__init__.py` con arquitectura en capas:

- `backend/app/models/`: entidades ORM con `.to_dict()` y `__table_args__ = {"mysql_auto_id_cache": "1"}` obligatorio en cada tabla (autoincrementales de a 1 en TiDB).
- `backend/app/services/`: única capa con `commit()` / `rollback()`; mora, proporcionales, expensas, ajustes IPC, depósitos, PDF, correo, alertas y multi-tenant fail-closed.
- `backend/app/routes/`: 12 Blueprints REST; solo validación y respuestas, prohibidas las consultas ORM directas.
- `backend/app/utils/`: autenticación (`auth.py`), validaciones y sanitización.
- `backend/app/commands.py`: comandos CLI administrativos y de cron.

Vistas frontend (`frontend/src/pages/`): Dashboard, Propiedades, Propietarios, Inquilinos, Contratos, Pagos (mes corriente en `/pagos`), Historial de Pagos (`/pagos/historial`), Usuarios (solo `ADMIN`), recuperación de contraseña y callback de Mercado Pago.

---

## 2. Arquitectura multi-tenant

El tenant del sistema es la **Cuenta** (`cuentas.id`). Todas las entidades de negocio llevan `cuenta_id` obligatorio con clave foránea: `cuentas`, `usuarios`, `propietarios`, `propiedades`, `inquilinos`, `contratos`, `pagos`, más configuración de Mercado Pago y enlaces de cobro.

| Pieza | Comportamiento |
|-------|----------------|
| **JWT de sesión** | Al hacer login (`POST /api/auth/login`) el token HS256 embebe `sub`, `cuenta_id`, `token_version`, `rol` y una expiración de 8 horas para operativa continua (`JWT_EXPIRATION_MINUTES`, 480 por defecto). `POST /api/auth/refresh` renueva el token de una sesión vigente (sesión deslizante) sin revocar el anterior. Sin `cuenta_id` no hay acceso a datos. |
| **Resolución fail-closed** | `jwt_required` expone `g.cuenta_id` desde el payload (con fallback a la cuenta persistida del usuario para tokens legacy). Cada servicio exige `cuenta_id`: si es `None` retorna vacío o `404`; nunca lista, lee, crea ni borra fuera de la cuenta. No existe fallback entre cuentas. |
| **Acceso cruzado** | Leer o mutar un recurso de otra cuenta responde `404` (no `403`), para no revelar existencia. El aislamiento está cubierto por pruebas (`test_aislamiento_failclosed`, `test_propietario_aislamiento`). |
| **Cuentas vs. usuarios** | Una cuenta agrupa una organización cliente (ej. una inmobiliaria). Sus usuarios (`ADMIN`, `OPERADOR`) pertenecen estrictamente a esa cuenta. El onboarding crea cuenta limpia + `ADMIN` inicial en una sola transacción (sin cuentas huérfanas). |
| **Unicidad por cuenta** | DNI de inquilino, DNI/CUIT de propietario y username/email son únicos dentro de su alcance por cuenta, lo que permite demo idempotente sin colisiones entre tenants. |

---

## 3. Comandos CLI del backend

Todos se ejecutan desde `backend/` con el entorno virtual activo y `FLASK_APP=run.py` (ver `.env.example`). Los comandos de escritura son transaccionales: ante fallo hacen `rollback` y no dejan datos parciales.

| Comando | Propósito | Ámbito tenant |
|---------|-----------|---------------|
| `flask crear-cuenta` | Onboarding de un cliente nuevo: crea la cuenta y su usuario `ADMIN` inicial | Crea un tenant limpio |
| `flask poblar-demo` | Puebla datos demo acotados e idempotentes para pruebas (propietario, propiedades, inquilinos, contratos, pagos y ajustes pendientes) | Solo el tenant indicado; jamás toca otras cuentas ni borra datos |
| `flask procesar-vencimientos-contratos` | Cron de avisos de contratos próximos a vencer por correo | Si se pasa `cuenta_id` desde el servicio, solo esa cuenta; el CLI global recorre tenants |
| `flask cargar-ipc-semilla` | Carga el respaldo local de variaciones IPC cuando Datos Argentina no responde | Global (tabla de índices compartida, sin dato de tenant) |
| `flask crear-propietario` | Atajo legacy: crea cuenta + admin con `username = email` | Crea un tenant |
| `flask eliminar-cuenta` | Baja total de un tenant y sus datos (pide confirmación salvo `--force`) | Solo el ID indicado |

### 3.1. `flask crear-cuenta`

```bash
flask crear-cuenta --nombre "Inmobiliaria X" --nombre-admin "Nombre Apellido" --email "correo@ejemplo.com" --username "usuario" --password "ClaveDe12+Caracteres"
```

| Flag | Requerido | Regla |
|------|-----------|-------|
| `--nombre` | Sí | Nombre de la organización (ej. `Inmobiliaria Norte`). No vacío. |
| `--nombre-admin` | Sí | Nombre completo del administrador inicial. No vacío. |
| `--email` | Sí | Email del admin; formato válido y único en todo el sistema. |
| `--username` | Sí | Usuario de login; único en todo el sistema. |
| `--password` | Sí | Mínimo 12 caracteres (aplica `LONGITUD_MINIMA_CLAVE_ADMIN`). Se guarda con hash Werkzeug. |

Salida esperada:

```text
Cuenta 'Inmobiliaria X' creada con éxito. Cuenta id=7, admin=correo@ejemplo.com (username=usuario).
```

Ante email o username duplicado el comando aborta con mensaje y la cuenta no persiste.

### 3.2. `flask poblar-demo`

```bash
flask poblar-demo --email correo@ejemplo.com --yes
# O por nombre (acepta coincidencia parcial) o por id:
flask poblar-demo --cuenta "Nombre Cuenta" --yes
flask poblar-demo --cuenta-id 7 --yes
```

| Flag | Uso |
|------|-----|
| `--email` | Resuelve la cuenta a partir de un usuario existente (su `cuenta_id`). |
| `--cuenta` | Resuelve por nombre del tenant; acepta coincidencia parcial (ej. `--cuenta demo` encuentra `Inmobiliaria Demo`). |
| `--cuenta-id` | Resuelve directo por ID numérico. |
| `--yes` | Omite la confirmación interactiva (útil en CI y scripts). Sin el flag pide confirmación. |

La demo crea una cartera fija (propietario `30-71234567-9`, dos o tres inmuebles, inquilinos y contratos con pagos) reutilizando lo existente por documento y dirección dentro de la cuenta. Re-ejecutarla no duplica. Resumen de salida:

```text
Demo poblada en cuenta id=7 ('Inmobiliaria X'): propietarios=1 propiedades=3 inquilinos=2 contratos=2 pagos=3.
```

### 3.3. Comandos de operación

```bash
# Avisos de vencimiento (apta para Cron Job en Render, diaria)
flask procesar-vencimientos-contratos --dias 30

# Respaldo IPC local (idempotente, pisa los mismos meses sin duplicar)
flask cargar-ipc-semilla

# Sincronización manual de índices IPC contra la base conectada (idempotente)
.\venv\Scripts\python.exe scripts\sync_indices_manual.py --limite-meses 24

# Baja de tenant (destructiva, pide confirmación)
flask eliminar-cuenta --id 7
flask eliminar-cuenta --id 7 --force
```

---

## 4. Flujos principales del sistema

### 4.1. Contratos, renovación, rescisión y ajustes por IPC

- **Alta:** `POST /api/contratos/` crea el contrato en `activo` y pasa la propiedad a `alquilada` en la misma transacción. Acepta `deposito_monto`, `tipo_ajuste`, `frecuencia_ajuste_meses` y `fecha_ultimo_ajuste`.
- **Estados:** `activo`, `finalizado`, `rescindido`. Finalizar o rescindir libera la propiedad a `disponible`. La UI separa vigentes e historial; el borrado físico solo está permitido en historial sin pagos (`DELETE /api/contratos/<id>`, solo `ADMIN`; `409` si está activo o tiene pagos).
- **Rescisión formal:** `POST /api/contratos/<id>/rescindir` o `PUT /api/contratos/<id>/estado` con `fecha_rescision` (hoy por defecto) y `motivo_rescision` (hasta 255 caracteres).
- **Renovación / prórroga:** `POST /api/contratos/<id>/renovar` finaliza el anterior y crea el nuevo en una transacción, preservando `cuenta_id`.
- **Ajuste trimestral por IPC (solo canon):** fórmula compuesta en `Decimal`, sin flotantes:
  `MontoNuevo = MontoBase × (1+i1) × (1+i2) × (1+i3)`. Las expensas no se tocan.
  - Fuente oficial: serie mensual del IPC Nacional (INDEC, base dic 2016) vía `https://apis.datos.gob.ar/series/api/series/` (ID vigente `145.3_INGNACNAL_DICI_M_15`, sobreescribible con `SERIE_IPC_ID`). Sincronización con `POST /api/indices/sincronizar` (últimos 12 meses por defecto, máximo 120). La consulta envía `limit=1000` (máximo de la API) y acota con `start_date` la ventana reciente: sin `limit` la API solo devuelve las primeras 100 observaciones (2016-12 en adelante) y el año en curso nunca se sincronizaba.
  - Respaldo sin red: `flask cargar-ipc-semilla` precarga las últimas variaciones verificadas; los ajustes siguen calculándose aunque el servidor estatal caiga.
  - Simulación de solo lectura: `GET /api/contratos/<id>/simular-ajuste` (acepta `?fecha=YYYY-MM-DD`; responde `pendiente_datos` con HTTP 200 si faltan índices, no es error).
  - Aplicación confirmada: `POST /api/contratos/<id>/aplicar-ajuste` actualiza canon y fecha de último ajuste; `422` si el trimestre no se cumplió, faltan índices o el monto no coincide.
- **Vencimientos:** comando y `POST /api/contratos/procesar-vencimientos` notifican por Resend los contratos que vencen en `--dias` (30 por defecto) con métricas `{encontrados, enviados, errores}`.
- **Centro de alertas (Dashboard):** consolida fin de vigencia de contratos, mora del mes, depósitos por cobrar, ajustes IPC pendientes y depósitos en custodia sin liquidar. Los contratos **finalizados** (vencidos sin renovar) solo alertan dentro de los últimos `DIAS_HISTORICO_FINALIZADO` (30) días; pasado ese tope no pueblan la lista. Cada alerta puede ocultarse manualmente durante la sesión con el botón ✕ ("Ocultar por ahora"): el descarte es solo de UI (no se guarda en `localStorage` ni en backend) y al recargar la vista reaparecen completas.

### 4.2. Liquidación de depósitos en garantía

- El depósito se pacta en `deposito_monto` al crear el contrato. Su ciclo de vida es `PENDIENTE → PAGADO → DEVUELTO / RETENIDO`.
- Los cobros con `concepto="DEPOSITO"` nunca integran el saldo del canon mensual ni generan mora; el período se deriva del mes de pago.
- Endpoints:
  - `GET /api/contratos/depositos-pendientes`: contratos no activos con depósito en custodia sin liquidar. Alimenta el badge, la tarjeta de alertas y el total en custodia del Dashboard (`contrato_id`, `estado_contrato`, `propiedad`, `inquilino`, `fecha_fin`, `deposito_monto`, `total_cobrado`, `deposito_estado` + resumen `cantidad/total_en_custodia`).
  - `GET /api/contratos/<id>/deposito`: monto, estado, cobrado y saldo; contratos sin depósito responden neutral sin romper listados.
  - `POST /api/contratos/<id>/deposito/cobros`, `POST /api/contratos/<id>/deposito/liquidar` y `GET /api/alertas` (incluye sección de depósitos) completan el flujo de devolución y retención por expensas o daños.
- Precisión monetaria estricta: `DECIMAL(12,2)` en BD y `Decimal` en Python; prohibidos los flotantes para dinero.
- Cálculo proporcional de alta tardía: si el ingreso es posterior al día 1, canon y expensas se prorratean por días reales de ocupación con redondeo por componente y `es_proporcional` en la liquidación; el vencimiento se adapta al mes de alta para evitar mora prematura.

### 4.3. Cobranzas, comprobantes y recordatorios

- **Cuotas:** `GET /api/pagos/?periodo=YYYY-MM` o `?mes=&anio=` (el período tiene prioridad) con filtros `?contrato_id=` y `?concepto=ALQUILER|DEPOSITO`. `/pagos` muestra solo el mes corriente; `/pagos/historial` ofrece selector mes/año, opción de todos los meses y filtros.
- **Estado de saldo (RF05):** `GET /api/contratos/<id>/periodo/<YYYY-MM>/estado-saldo` retorna total pactado (canon + expensas, proporcional si aplica), total abonado, saldo, `dias_retraso`, mora calculada y desglose. La mora diaria es punitoria y no forma parte de la base del canon; base e interés se registran por separado (`dias_retraso`, `interes_mora`). `incluir_mora=false` la bonifica conservando los días.
- **Alta de pago:** `POST /api/pagos/` acepta `monto` (base de capital) o `monto_total` (importe bruto a cobrar): con `monto_total` el servicio descuenta la mora recalculada y aplica el resto a capital, de modo que el total persistido coincide exactamente con el importe indicado. Si el total no alcanza a cubrir la mora, se bonifica. El formulario de cobro usa esta vía y muestra el total exigible ya precargado.
- **Comprobantes PDF:** generación centralizada en backend con ReportLab (`pdf_service`), con canon pactado, base imputada, mora cobrada o bonificada, total y saldo.
- **Enlace público para WhatsApp:**
  - `GET /api/pagos/<id>/recibo-token` (con sesión) emite token firmado de propósito único (`proposito: recibo-pago`, 365 días, sin usuario ni privilegios) y URL absoluta que respeta `X-Forwarded-Proto` tras el proxy de Render.
  - `GET /api/pagos/<id>/recibo?token=...` descarga anónima: `401` sin credenciales, `403` token de otro pago, `404` pago inexistente o anulado. Anular un pago (`DELETE /api/pagos/<id>`, solo `ADMIN`) revoca su enlace.
- **Recordatorios:** `POST /api/pagos/recordatorio/<contrato_id>` con `{"periodo": "YYYY-MM"}` opcional envía el correo de vencimiento vía Resend (con botón de Mercado Pago o datos de transferencia según configuración del tenant). No persiste ni altera saldos. Fallos de envío responden `502` sin `500`.
- **Cobros con Mercado Pago:** configuración OAuth por tenant (`MP_APP_ID/SECRET`, `MP_WEBHOOK_SECRET`, `MP_FERNET_KEY` con tokens cifrados), enlaces de cobro y webhook `?cuenta_id=` con conciliación idempotente.

### 4.4. Autenticación segura y sesiones

- Login: `POST /api/auth/login` acepta `username | email | identificador` + `password | clave`. Responde `{token, usuario}` o `401`/`403` con mensajes sanitizados. Intentos fallidos se registran en `backend/logs/security.log`.
- Cada consulta protegida valida firma HS256, expiración y `token_version` contra la BD: cambiar la clave o deshabilitar el usuario invalida los JWT en vuelo. Cuenta deshabilitada responde `403`.
- Expiración en dos capas: JWT de 8 horas (`JWT_EXPIRATION_MINUTES`, 480 por defecto) para no expulsar al usuario activo a mitad de jornada, y hook `useAutoLogout` (900.000 ms) que cierra por inactividad y redirige a `/login?motivo=inactividad`. El hook `useTokenRefresh` renueva el JWT a mitad de vida (sesión deslizante) mientras hay sesión activa, y el interceptor Axios solo limpia la sesión ante un `401` real (nunca ante errores de red ni en rutas públicas/login).
- Logout idempotente: `POST /api/auth/logout` incrementa `token_version` si hay Bearer válido y siempre responde `200`, para que el cliente limpie el estado local sin errores de consola (nunca `401` aquí).
- Recuperación: `POST /api/auth/forgot-password` (límite `3 por hora`, siempre `200` con mensaje genérico) y `POST /api/auth/reset-password` con token dedicado. El enlace se arma con `FRONTEND_URL`.
- Defensa en profundidad: cabeceras `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`; errores JSON sin trazas; `html.escape` en plantillas de correo; tope de cuerpo 10 MB con validación de firma binaria en adjuntos; `rate limiting` con pre-flight `OPTIONS` exento.

---

## 5. Instalación y puesta en marcha local

### 5.1. Requisitos previos

| Herramienta | Versión mínima | Notas |
|-------------|----------------|-------|
| Python | 3.11+ | Usar siempre `backend/venv/Scripts/python.exe`; prohibido el Python global de Windows |
| Node.js + npm | Node 24.22.1 LTS+ + npm 11+ | Frontend Vite 8 en `frontend/` (puerto 5173). Versión fijada en `frontend/.nvmrc` y `engines` |
| Base local | MariaDB 10.6+ vía Laragon (puerto 3306) o TiDB Serverless (puerto 4000) | Base `gestion_alquileres_db`, motor InnoDB `utf8mb4_unicode_ci` |

### 5.2. Backend (Flask)

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Generar la firma JWT (mínimo 32 caracteres, obligatoria en producción):

```powershell
.\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
```

Completar `backend/.env` (ver sección 6), aplicar por única vez las migraciones `backend/db/migracion_*.sql` y arrancar:

```powershell
# Opción 1: servidor de desarrollo
.\venv\Scripts\python.exe run.py
# Opción 2: CLI Flask
$env:FLASK_APP="run.py"; flask run --port 5000
# API en http://127.0.0.1:5000/api · salud en GET /api/health
```

### 5.3. Frontend (React + Vite)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
# Desarrollo en http://localhost:5173
# Compilación de producción (verificar siempre tras cambios de UI):
npm run build
```

El `.env` del frontend solo necesita `VITE_API_URL` (`http://localhost:5000/api` en local; URL `https` de Render en producción).

### 5.4. Verificación rápida

```powershell
curl.exe http://127.0.0.1:5000/api/health
```

```json
{ "status": "ok" }
```

`200` con `ok` indica API + BD disponibles; `503` con `database: disconnected` indica falla de conexión (revisar `DATABASE_URL` y credenciales).

### 5.5. Suite de pruebas unitarias

```powershell
cd backend
.\venv\Scripts\python.exe -m pytest tests/unit -q
```

```text
184 passed
```

Las pruebas corren aisladas contra SQLite en memoria (`conftest.py` fija `DATABASE_URL=sqlite:///:memory:`); nunca tocan TiDB ni MariaDB. Para una corrida 100 % local, ejecutar sin variables `CLOUDINARY_*` en el entorno (con esas variables los tests de adjuntos intentan la nube real).

> Respetar `.gitignore`: nunca versionar `.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/` ni `uploads/`.

---

## 6. Variables de entorno

### 6.1. Backend (`backend/.env`)

| Variable | Uso | Ejemplo |
|----------|-----|---------|
| `DATABASE_URL` | Conexión SQLAlchemy (TiDB en producción, MariaDB en local) | `mysql+pymysql://usuario:clave@host:4000/gestion_alquileres_db` |
| `SECRET_KEY` | Firma de JWT de sesión, recuperación y recibos; mínimo 32 caracteres, obligatoria en producción | Salida del generador `secrets` de la sección 5.2 |
| `JWT_EXPIRATION_MINUTES` | Vigencia del JWT de sesión (operativa continua) | `480` (8 h, defecto) |
| `RECIBO_TOKEN_EXP_DAYS` | Vigencia del enlace público de recibo (token de propósito único) | `30` (defecto) |
| `CORS_ORIGINS` | Orígenes extra separados por comas, sin comodines (local + Vercel ya incluidos por defecto) | `https://rentasimple.vercel.app` |
| `FRONTEND_URL` | URL pública del frontend (arma el enlace de recuperación) | `http://localhost:5173` en local |
| `RESEND_API_KEY` | Envío por API HTTP de Resend (SMTP bloqueado en Render) | `re_...` |
| `MAIL_FROM` | Remitente verificado en Resend | `RentaSimple <avisos@tudominio.com>` |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Admin inicial, solo si `usuarios` está vacía; clave de mínimo 12 caracteres | `admin` / correo real / clave robusta |
| `SERIE_IPC_ID` | (Opcional) ID de serie IPC en Datos Argentina si cambia el oficial | `145.3_INGNACNAL_DICI_M_15` (defecto) |
| `MERCADOPAGO_ACCESS_TOKEN` | (Opcional) Botón de pago en recordatorios; sin token los correos salen con datos de transferencia | Token de producción de Mercado Pago |
| `TRANSFER_BANCO` / `TRANSFER_CBU` / `TRANSFER_ALIAS` / `TRANSFER_TITULAR` | (Opcional) Datos bancarios para transferencia en los correos | Datos de la cuenta de la inmobiliaria |
| `MP_APP_ID` / `MP_APP_SECRET` / `MP_WEBHOOK_SECRET` / `MP_FERNET_KEY` / `BACKEND_URL` | (Opcional) Cobros automatizados por tenant: OAuth, firma de webhook, cifrado de tokens y URL pública del webhook | Ver `app/config.py` |

Constantes de aplicación (no son variables de entorno): `MAX_CONTENT_LENGTH = 10 MB` y `SQLALCHEMY_ENGINE_OPTIONS` por dialecto: siempre `pool_pre_ping: True` y `pool_recycle: 300` (evita `WinError 10053` por sockets cerrados); solo en MySQL/TiDB se agregan `pool_size = hilos + 1` y `max_overflow = hilos * 2` (`WAITRESS_THREADS`, nombre histórico conservado por retrocompatibilidad con las env vars de Render: default 4 → `5`/`8`). SQLite (pruebas) usa `SingletonThreadPool`, que rechaza `max_overflow`: por eso las opciones de tamaño son condicionales.

### 6.2. Frontend (`frontend/.env`)

| Variable | Uso | Ejemplo |
|----------|-----|---------|
| `VITE_API_URL` | URL base del backend (debe ser `https` en producción) | `http://localhost:5000/api` en local |

---

## 7. Estabilidad, despliegue y operación

- **CORS productivo:** `CORS_ORIGINS` fusiona la variable de entorno con `localhost:5173`, `127.0.0.1:5173` y `https://rentasimple.vercel.app`, con `supports_credentials=True`. Sin comodines con credenciales. Los pre-flight `OPTIONS` están exentos de *rate limiting* para evitar `429` ante montajes paralelos de React.
- **Compatibilidad TiDB:** cada tabla declara `mysql_auto_id_cache = 1`; el script idempotente `backend/saneamiento_auto_id_cache.py` (`--aplicar`, `--eliminar-respaldos`) migra tablas preexistentes sin renumerar ids (renumerar rompería comprobantes emitidos).
- **Salud y *cold start*:** `GET /api/health` está exento de límite, no requiere autenticación, responde `200`/`503` e incluye `commit` (SHA corto leído de `RENDER_GIT_COMMIT`, que Render inyecta en cada deploy; fuera de Render vale `dev`), así se verifica qué versión está viva con un simple `curl`. Un cron externo de pings periódicos a esa ruta mantiene tibio el Web Service en Render.
- **Logs de seguridad:** `backend/logs/security.log` rotativo (5 MB × 5) con intentos fallidos de login y respuestas `403`/`429` con IP y ruta sanitizadas.
- **Borrados e integridad:** inquilinos con cascada limitada a contratos inactivos sin pagos (libera cada propiedad a `disponible`); contratos solo no activos sin pagos; pagos se anulan (revocan su recibo público). Todo lo denegado por integridad responde `409` y exige rol `ADMIN` en la UI de Historial.

### 7.1. CDN, caché y cabeceras (frontend)

`frontend/vercel.json` declara la política de caché y los headers de seguridad del sitio servido por Vercel:

| Ruta | `Cache-Control` | Motivo |
|------|-----------------|--------|
| `/assets/*` | `public, max-age=31536000, immutable` | Vite emite nombres con hash de contenido: cambiar un archivo cambia su URL, así que la copia cacheada nunca queda obsoleta. |
| `/logo.png`, `/logo.webp` | `public, max-age=604800, stale-while-revalidate=86400` | Nombre estable (favicon y `<picture>`): una semana de caché con refresco en segundo plano. |
| `/index.html` | `public, max-age=0, must-revalidate` | Es el único archivo sin hash: debe revalidarse para que un deploy nuevo apunte a los assets nuevos. |
| Todas | Headers de seguridad (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`) | Mismos valores que ya envía Flask (`app/__init__.py`), para no depender de un solo borde. |

**Cloudflare (opcional, delante de Vercel):** habilitar el *proxy naranja* sobre un dominio propio suma una segunda capa de caché de estáticos. Reglas a respetar:

1. *Cache Rules*: cachear solo `/assets/*` y `/logo.*` (Bypass para `/` y `/index.html`), replicando la tabla anterior.
2. `Caching → Tiered Cache` activado; `Rocket Loader` **desactivado** (reordena la carga de los módulos ES de Vite).
3. Si además se proxifica el backend de Render, subir el *timeout* de origen (>100 s): el *cold start* del Web Service lo supera, y el cron externo de pings a `GET /api/health` (§7) es lo que lo mantiene tibio.

### 7.2. Balanceador de carga y proxy inverso (referencia)

En producción el backend corre como un único Web Service de Render con `gunicorn run:app` (`WEB_CONCURRENCY=1`, worker `sync`, puerto `10000`), sin balanceador propio que configurar. Para desplegarlo en un VPS (o delante de varias instancias del servidor WSGI) el repositorio incluye `deploy/nginx.example.conf` como referencia lista para adaptar:

| Punto | Qué resuelve |
|-------|--------------|
| `upstream` con `least_conn` + `keepalive 32` | Reparte por conexiones activas y reutiliza sockets contra el backend WSGI; sin `keepalive` el proxy abre una conexión por request y agota el pool de TiDB. |
| `X-Forwarded-Proto` / `X-Forwarded-Host` | Sin ellas Flask cree que sirve por `http` y arma enlaces `http://` en los recibos públicos (el token viaja en la query). |
| `client_max_body_size 10m` | Igual que `MAX_CONTENT_LENGTH`: cambiar solo uno mueve el punto donde falla la carga de adjuntos. |
| `gzip` en el proxy | No recomprime lo que ya sale comprimido de `flask-compress` (Nginx respeta `Content-Encoding`); cubre estáticos y respuestas propias de Nginx. |
| `proxy_read_timeout 60s`, `location = /api/health` sin `access_log` | Evita `502` en la generación de PDF y el ruido del cron de pings. |

La relación entre instancias y conexiones a base está al pie del archivo: `pool_size = hilos + 1` y `max_overflow = hilos * 2` **por proceso**, así que el techo total es `instancias × (pool_size + max_overflow)`.

---

## 8. Mapa de estados y reglas de negocio

| Entidad | Valores válidos |
|---------|-----------------|
| Propiedades | `disponible`, `alquilada`, `mantenimiento` |
| Contratos | `activo`, `finalizado`, `rescindido` |
| Depósito en garantía | `PENDIENTE`, `PAGADO`, `DEVUELTO`, `RETENIDO` |
| Medios de pago | `efectivo`, `transferencia`, `deposito` |
| Conceptos de pago | `ALQUILER`, `DEPOSITO` |
| Roles | `ADMIN`, `OPERADOR` |

Reglas duras: dinero solo en `Decimal`; mora punitoria separada de la base; `/pagos` sin tarjetas tipo dashboard; JWT con `token_version`; recibos públicos con matriz `401/403/404`.

---

## 9. Mantenimiento y backups

### 9.1. Backups automáticos de TiDB Cloud Serverless

TiDB Cloud respalda automáticamente la instancia a diario, sin intervención del repositorio (ver [Back Up and Restore Serverless](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/)):

| Concepto | Detalle |
|----------|---------|
| **Ciclo** | Diario (hora fija en plan gratuito, configurable en planes pagos: consola → Backup → Backup Setting) |
| **Retención** | Plan gratuito: 1 día · Planes pagos/Essential: configurable 1–30 días (defecto 14) |
| **PITR** | Solo Essential (preview): restaura a cualquier instante dentro de la retención. En Starter **no** disponible: el RPO equivale a la edad del último snapshot diario |
| **Backups manuales** | No soportados en Serverless: la contingencia manual es el dump local de la sección 9.3 |

Recomendación operativa: verificar cada mes en la consola que exista al menos un snapshot vigente dentro de la retención (RPO real = antigüedad del último snapshot).

### 9.2. Backups offsite diarios (GitHub Actions)

El workflow `.github/workflows/backup-database.yml` respalda TiDB Serverless todos los días a las **03:00 UTC** (00:00 en Argentina, sin operación) y también puede dispararse a mano desde la pestaña *Actions* del repositorio.

| Concepto | Detalle |
|----------|---------|
| Disparo | `cron: '0 3 * * *'` + ejecución manual (`workflow_dispatch`) |
| Salida | `backup_tidb_<base>_<fecha>.sql.gz` (se valida con `gzip -t` antes de publicar) |
| Retención | 30 días como artefacto de GitHub Actions |

Secrets requeridos (Settings → Secrets and variables → Actions):

| Secret | Uso |
|--------|-----|
| `TIDB_HOST` | Host de la instancia TiDB Serverless |
| `TIDB_PORT` | Puerto de conexión (`4000`) |
| `TIDB_USER` | Usuario de backup |
| `TIDB_PASSWORD` | Contraseña (viaja por `MYSQL_PWD`; nunca como argumento) |
| `TIDB_NAME` | Base a respaldar (`gestion_alquileres_db`) |

El workflow aborta con mensaje explícito si falta algún secret. No usa `--single-transaction`: es incompatible con TiDB Serverless y rompe el volcado con el error 1305 (detalle en `AGENTS.md`).

### 9.3. Contingencia local bajo demanda

Si el workflow falla o la nube queda inaccesible, tomar el dump desde una máquina local. Repetirlo antes de cambios destructivos (`eliminar-cuenta`, saneamientos, upgrades de esquema):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\backend\scripts\backup_db.ps1
```

El script `backend/scripts/backup_db.ps1`:

- Lee la conexión de `backend/.env` (`DATABASE_URL`) y permite override por CLI (`-Host`, `-Port`, `-User`, `-Database`).
- Solicita la contraseña con prompt seguro (`Read-Host -AsSecureString`) solo si no está en el `.env`; nunca la imprime ni la pasa por línea de comandos (usa `MYSQL_PWD`).
- Escribe `backend/backups/backup_rentasimple_<fecha>.sql` (carpeta ignorada por git) y borra el archivo si `mysqldump` falla: no conserva volcados parciales.
- Requiere `mysqldump` (cliente MySQL 8.x) en el `PATH`; con Laragon el binario está en `C:\laragon\bin\mysql\mysql-8.4.3-winx64\bin`.

Las banderas del dump (`--ssl-mode=REQUIRED`, `--skip-lock-tables`, `--quick`, `--set-gtid-purged=OFF`, `--no-tablespaces`, `--default-character-set=utf8mb4` y `--skip-column-statistics` si el cliente lo soporta) están alineadas entre el script y el workflow.

### 9.4. Restauración ante desastre (procedimiento)

1. Consola TiDB Cloud → instancia → **Backup** → **Restore**.
2. Elegir modo: snapshot específico o punto en el tiempo (solo Essential, dentro de la retención).
3. El restore crea una **instancia nueva** (tarda minutos; si supera 3 h se cancela solo y la origen queda intacta).
4. Verificar la nueva instancia (`SELECT COUNT(*)` por tabla + `GET /api/health` contra ella).
5. Rotar credenciales si hubo compromiso, actualizar `DATABASE_URL` en Render y redeploy.
6. A nivel aplicación no hay borrado físico de negocio salvo proceso documentado: inquilinos/contratos bloquean con `409` si hay pagos; los pagos se **anulan** (revocan su recibo) en vez de reescribirse, por lo que el rollback de datos equivale al restore del punto 3.
7. **Restauración desde dump** (artefacto del workflow §9.2 o `backend/backups/` §9.3): inyectar el `.sql`/`.sql.gz` completo sobre TiDB y validar conteos por tabla + `GET /api/health`. Para restaurar **un solo tenant** sin pisar el resto, montar el dump en una base local aislada, filtrar por `cuenta_id` y reinyectar únicamente esos datos (procedimiento detallado en `AGENTS.md`).

### 9.5. Migraciones versionadas (Flask-Migrate / Alembic)

El esquema vive en `backend/migrations/` con baseline `a98c00adad8e` (10 tablas + 12 índices Fase 1). El arranque en Render mantiene el bootstrap histórico (`db.create_all()` idempotente); las migraciones gobiernan los cambios futuros.

```powershell
cd backend
$env:FLASK_APP = "run.py"
# Generar una revisión tras modificar modelos (contra base scratch, nunca prod):
$env:DATABASE_URL = "sqlite:///mig-scratch.db"; $env:RENTASIMPLE_SKIP_BOOTSTRAP = "1"
.\venv\Scripts\python.exe -m flask db migrate -m "descripcion del cambio"
# Aplicar en el entorno objetivo:
.\venv\Scripts\python.exe -m flask db upgrade
# Sincronizar una base viva que YA tiene el esquema (no recrea nada):
.\venv\Scripts\python.exe -m flask db stamp head
# Revertir la última revisión de esquema (solo DDL; los datos requieren restore §9.4):
.\venv\Scripts\python.exe -m flask db downgrade -1
```

Regla: jamás `upgrade` en producción sin dump previo (§9.3) ni sin probar la revisión en staging.

### 9.6. Sincronización mensual de índices IPC (GitHub Actions)

El workflow `.github/workflows/sync_indices.yml` mantiene al día la serie global de índices IPC (`indices_economicos`) que alimenta el ajuste trimestral por IPC:

| Concepto | Detalle |
|----------|---------|
| Disparo | `cron: '0 18 15 * *'` (día 15, 18:00 UTC, tras la publicación mensual del INDEC) + ejecución manual (`workflow_dispatch` con `limite_meses`, `anio` y `usar_semilla`) |
| Comando | `python scripts/sync_indices_manual.py --limite-meses <N>` con `RENTASIMPLE_SKIP_BOOTSTRAP=1` (no modifica el esquema) |
| Idempotencia | `registrar_indice` hace upsert por `(tipo, período)`: re-ejecutarlo corrige datos provisorios sin duplicar filas |
| Credenciales | `DATABASE_URL` (tiene prioridad) o los secrets `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_NAME` |
| CA TLS | El certificado ISRG Root X1 no se versiona (`.gitignore` excluye `*.pem`); el workflow lo descarga en `backend/certs/` y el script lo usa para verificar |

Si la fuente externa no responde, el job termina con salida 1 salvo que se dispare con `usar_semilla`; el respaldo local (`IPC_SEMILLA`, ver §3.3) queda disponible para no bloquear los ajustes.

---

*RentaSimple · Backend Flask en Render + frontend Vite en Vercel + TiDB Serverless. Desarrollo local: `backend/` (puerto 5000) + `frontend/` (puerto 5173) + MariaDB local (puerto 3306).*
