# RentaSimple — SaaS multi-tenant de gestión de alquileres

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Backend-Flask_3-000000?logo=flask&logoColor=white)
![React](https://img.shields.io/badge/Frontend-React_19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Bundler-Vite_8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/UI-Tailwind_CSS_v4-06B6D4?logo=tailwindcss&logoColor=white)
![TiDB](https://img.shields.io/badge/Base_de_datos-TiDB_Serverless-DC382D?logo=mysql&logoColor=white)
![Tests](https://img.shields.io/badge/Tests-352_backend_%2B_15_frontend-4CAF50?logo=pytest&logoColor=white)

**RentaSimple** es un SaaS multi-tenant para la gestión integral de alquileres inmobiliarios: propiedades, propietarios, inquilinos, contratos, cobros, ajustes periódicos por IPC, depósitos en garantía, auditoría contable y alertas automáticas. Cada inmobiliaria u organización opera como un tenant aislado (`cuenta`) con sus propios recursos y configuración de cobros.

Frontend en producción: `https://rentasimple.vercel.app`. Backend Flask servido con gunicorn en Render. Correo transaccional vía API HTTP de Resend (sin SMTP).

---

## 1. Descripción general

| Aspecto | Detalle |
|---------|---------|
| **Producto** | Gestión de propiedades, propietarios, inquilinos, contratos, liquidación de alquileres y expensas, mora punitoria diaria, depósitos en garantía, historial de ajustes IPC, comprobantes PDF, auditoría de eventos y recordatorios por correo |
| **Modelo** | SaaS multi-tenant con aislamiento lógico estricto por `cuenta_id` |
| **Backend** | Python 3.11+, Flask 3, Flask-SQLAlchemy, Flask-Migrate (Alembic), Flask-Compress, Flask-CORS, Flask-Limiter, PyMySQL, PyJWT, cryptography (Fernet), ReportLab, Resend SDK, gunicorn |
| **Frontend** | React 19, Vite 8, React Router 7, Tailwind CSS v4, Lucide React, Axios, Vitest + Testing Library |
| **Base de datos** | TiDB Serverless (compatible MySQL 8.0, puerto `4000`, base `gestion_alquileres_db`) en producción; MariaDB local vía Laragon (puerto `3306`) en desarrollo; SQLite en memoria con `PRAGMA foreign_keys=ON` para pruebas unitarias (más job CI contra MariaDB 10.11) |
| **Despliegue** | Backend: Web Service en Render · Frontend: Vercel |

Patrón backend: *Application Factory* en `backend/app/__init__.py` con arquitectura en capas:

- `backend/app/models/`: 12 entidades ORM (`Cuenta`, `Usuario`, `Propietario`, `Propiedad`, `Inquilino`, `Contrato`, `ContratoAjuste`, `Pago`, `IndiceEconomico`, `ConfiguracionMercadoPago`, `EnlaceCobroMercadoPago`, `AuditoriaEvento`) con `.to_dict()` y `__table_args__ = {"mysql_auto_id_cache": "1"}` en cada tabla.
- `backend/app/services/`: única capa con `commit()` / `rollback()`; encapsula locking pesimista (`bloquear_para_escritura`), caché TTL por tenant invalidada en cada `commit`, mora, proporcionales, expensas, snapshots, ajustes IPC con historial, depósitos (total, parcial/mixto y transferencia en renovación), PDF, correo, alertas, resumen consolidado del Dashboard y auditoría.
- `backend/app/routes/`: 14 Blueprints REST (`alerta`, `auditoria`, `auth`, `cobro`, `contrato`, `dashboard`, `indice`, `inquilino`, `mercadopago`, `pago`, `propiedad`, `propietario`, `usuario`, `webhook`); errores tipados `ErrorDominio` y paginación opcional `?page=&per_page=`, prohibidas las consultas ORM directas.
- `backend/app/utils/`: autenticación (`auth.py`), errores (`errores.py`), fechas locales (`fechas.py` con `APP_TIMEZONE`), caché TTL (`cache_ttl.py`), ETag SHA-256 (`http_cache.py`), cifrado, observabilidad, sanitización y validaciones.
- `backend/app/commands.py`: comandos CLI administrativos y de cron.

Vistas frontend (`frontend/src/pages/`): Dashboard consolidado (`GET /api/dashboard/resumen`), Propiedades, Propietarios, Inquilinos, Contratos (Vigentes, Historial, Pendientes de Depósito e historial de ajustes IPC), Pagos (`/pagos` mes corriente), Historial de Pagos (`/pagos/historial`), Usuarios (`ADMIN`), Mi Perfil (`/perfil`), Privacidad ARCO, recuperación de contraseña y callback OAuth de Mercado Pago (`/mercadopago/callback`). Modales implementados sobre `<dialog>` nativo accesible (`DialogoNativo`).

---

## 2. Arquitectura multi-tenant

El tenant del sistema es la **Cuenta** (`cuentas.id`). Todas las entidades de negocio llevan `cuenta_id` obligatorio con clave foránea: `usuarios`, `propietarios`, `propiedades`, `inquilinos`, `contratos`, `contrato_ajustes`, `pagos`, `auditoria_eventos`, `mercadopago_config` y `enlaces_cobro_mercadopago`. (`indices_economicos` es compartida globalmente y solo modificable por el administrador de plataforma o cron).

| Pieza | Comportamiento |
|-------|----------------|
| **JWT de sesión** | Al hacer login (`POST /api/auth/login`) el token HS256 embebe `sub`, `cuenta_id`, `token_version`, `rol` y una expiración de 8 horas (`JWT_EXPIRATION_MINUTES`, 480 por defecto). `POST /api/auth/refresh` renueva el token de una sesión vigente (sesión deslizante) sin revocar el anterior. Sin `cuenta_id` no hay acceso a datos. |
| **Resolución fail-closed** | `jwt_required` expone `g.cuenta_id` desde el payload (con fallback a la cuenta persistida del usuario para tokens legacy). Cada servicio exige `cuenta_id`: si falta falla de raíz; nunca lista, lee, crea ni muta fuera de la cuenta. |
| **Acceso cruzado** | Leer o mutar un recurso de otra cuenta responde `404` (`NoEncontradoError`), para no revelar existencia. |
| **Cuentas vs. usuarios** | Una cuenta agrupa una organización cliente (ej. una inmobiliaria). Sus usuarios (`ADMIN`, `OPERADOR`) pertenecen estrictamente a esa cuenta. El onboarding crea cuenta limpia + `ADMIN` inicial en una sola transacción. |
| **Unicidad por cuenta** | DNI de inquilino, DNI/CUIT de propietario y username/email son únicos dentro de su alcance por cuenta (permite demo idempotente sin colisiones entre tenants). |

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
flask poblar-demo --email admin@demo.example --yes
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

- **Alta:** `POST /api/contratos/` crea el contrato en `activo` y pasa la propiedad a `alquilada` en la misma transacción (409 `ConflictoError` si la propiedad no está `disponible` o ya tiene contrato activo). Acepta `deposito_monto`, `tipo_ajuste`, `frecuencia_ajuste_meses` y `fecha_ultimo_ajuste`.
- **Estados:** `activo`, `finalizado`, `rescindido`. Finalizar o rescindir libera la propiedad a `disponible`. La UI separa vigentes, historial y depósitos pendientes; el borrado físico solo está permitido en historial sin pagos (`DELETE /api/contratos/<id>`, solo `ADMIN`; `409` si está activo o tiene pagos).
- **Rescisión formal:** `POST /api/contratos/<id>/rescindir` o `PUT /api/contratos/<id>/estado` con `fecha_rescision` y `motivo_rescision` (hasta 255 caracteres).
- **Renovación / prórroga:** `POST /api/contratos/<id>/renovar` finaliza el anterior y crea el nuevo en una transacción, preservando `cuenta_id`. Con `transferir_deposito=true`, traslada el saldo en custodia al nuevo contrato marcando el anterior como `TRANSFERIDO` y registrándolo en auditoría.
- **Ajuste trimestral por IPC (solo canon) e historial:** fórmula compuesta en `Decimal`, sin flotantes:
  `MontoNuevo = MontoBase × (1+i1) × (1+i2) × (1+i3)`. Las expensas no se tocan.
  - Cada ajuste aplicado se registra en `contrato_ajustes` (`GET /api/contratos/<id>/ajustes`) para calcular el canon histórico por período sin retroactividad.
  - Simulación de solo lectura: `GET /api/contratos/<id>/simular-ajuste` (`?fecha=YYYY-MM-DD`; responde `pendiente_datos` con HTTP 200 si faltan índices).
  - Aplicación confirmada: `POST /api/contratos/<id>/aplicar-ajuste` (`422` si el trimestre no se cumplió, faltan índices o el monto no coincide).
- **Vencimientos:** comando y `POST /api/contratos/procesar-vencimientos` notifican por Resend los contratos que vencen en `--dias` (30 por defecto) con métricas `{encontrados, enviados, errores}`.
- **Dashboard y Centro de Alertas:** `GET /api/dashboard/resumen` consolida en una sola petición propiedades por estado, contratos activos/por vencer a 30 días, próximos cobros operativos, últimos pagos con `periodo_saldado`, depósitos pendientes, alertas y resumen financiero mensual con métricas de cobros parciales (`finanzas` oculto a `OPERADOR`, `None`). Los contratos **finalizados** solo alertan dentro de los últimos 30 días (`DIAS_HISTORICO_FINALIZADO`).

### 4.2. Liquidación de depósitos en garantía

- Ciclo de vida: `PENDIENTE → PAGADO → DEVUELTO / RETENIDO / LIQUIDADO_PARCIAL / TRANSFERIDO`.
- Los cobros con `concepto="DEPOSITO"` nunca integran el saldo del canon mensual ni generan mora; el período se deriva del mes de pago.
- Soporta liquidación total (`DEVUELTO` o `RETENIDO`), liquidación mixta exacta (`LIQUIDADO_PARCIAL` con `monto_devuelto + monto_retenido == total_cobrado` sobre contratos finalizados/rescindidos incluso tras cobros parciales) y transferencia a contrato renovado (`TRANSFERIDO`).
- Endpoints:
  - `GET /api/contratos/depositos-pendientes`
  - `GET /api/contratos/<id>/deposito`
  - `POST /api/contratos/<id>/deposito/cobros`
  - `POST /api/contratos/<id>/deposito/liquidar` (y `PUT /api/contratos/<id>/deposito` con payload mixto)
  - `GET /api/alertas`
- Precisión monetaria estricta: `DECIMAL(12,2)` en BD y `Decimal` en Python.
- Cálculo proporcional de alta tardía: si el ingreso es posterior al día 1, canon y expensas se prorratean por días reales de ocupación con redondeo por componente y `es_proporcional` en la liquidación; el vencimiento se adapta al mes de alta.

### 4.3. Cobranzas, inmutabilidad, comprobantes y recordatorios

- **Cuotas y filtros:** `GET /api/pagos/?periodo=YYYY-MM` o `?mes=&anio=` con filtros `?contrato_id=`, `?concepto=ALQUILER|DEPOSITO`, `?incluir_anulados=1` y paginación opcional `?page=&per_page=`. `/pagos` muestra solo el mes corriente; `/pagos/historial` ofrece selector mes/año, toggle de anulados y filtros.
- **Estado de saldo (RF05) y snapshots:** `GET /api/contratos/<id>/periodo/<YYYY-MM>/estado-saldo` calcula el total pactado (priorizando snapshot contable si ya existen pagos vigentes en el período), bases acumuladas (excluyendo `DEPOSITO` y `ANULADO`), saldo, `dias_retraso`, mora y desglose.
- **Alta de pago e idempotencia:** `POST /api/pagos/` acepta `monto` o `monto_total`, más header `X-Idempotency-Key` (replay `200` con el mismo registro; reintentos duplicados sin clave responden `409`).
- **Inmutabilidad contable y anulación:** `DELETE /api/pagos/<id>` está bloqueado (`409 Conflict`). Los pagos erróneos se anulan mediante `POST /api/pagos/<id>/anular` (solo `ADMIN`, motivo obligatorio), pasando a `estado='ANULADO'`, registrándose en `auditoria_eventos` y revocando el enlace público del recibo (`404`).
- **Comprobantes PDF y enlace público (WhatsApp):**
  - `GET /api/pagos/<id>/recibo-token` emite token firmado de propósito único (`proposito: recibo-pago`, **30 días** por defecto vía `RECIBO_TOKEN_EXP_DAYS`, sin usuario ni privilegios) y URL absoluta respetando `BACKEND_URL` o `X-Forwarded-Proto`.
  - `GET /api/pagos/<id>/recibo?token=...` descarga anónima (`401` sin credenciales, `403` token ajeno, `404` pago inexistente o anulado).
- **Recordatorios y Mercado Pago:** `POST /api/pagos/recordatorio/<contrato_id>` vía Resend; OAuth por tenant (`MP_APP_ID/SECRET`, `MP_WEBHOOK_SECRET`, `MP_FERNET_KEY`), enlaces de cobro y webhook `?cuenta_id=` con conciliación idempotente.

### 4.4. Archivado lógico, auditoría y autenticación segura

- **Archivado lógico:** Propietarios, propiedades e inquilinos soportan `POST /api/<recurso>/<id>/archivar` y `POST /api/<recurso>/<id>/reactivar` (`activo = false/true`), bloqueando el archivado con `409` si existen contratos activos u otros compromisos vigentes.
- **Auditoría:** `GET /api/auditoria` (`ADMIN`) expone el historial de eventos de auditoría de la cuenta (`auditoria_eventos`).
- **Autenticación y sesiones:** Login (`username | email | identificador`), validación estricta de `token_version`, longitudes mínimas (`12` ADMIN / `8` OPERADOR), cierre por inactividad compartido entre pestañas (`useAutoLogout`), renovación silenciosa UTF-8 (`useTokenRefresh`), logout idempotente (`200`), recuperación de clave con limpieza inmediata de `?token=` en URL y cabeceras defensivas + exención de `OPTIONS` en `Flask-Limiter`.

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
.\venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Copy-Item .env.example .env
```

Generar la firma JWT (mínimo 32 caracteres, obligatoria en producción):

```powershell
.\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
```

Completar `backend/.env` (ver sección 6), aplicar las migraciones (`flask db upgrade`) y arrancar:

```powershell
.\venv\Scripts\python.exe run.py
# O con Flask CLI:
$env:FLASK_APP="run.py"; .\venv\Scripts\python.exe -m flask run --port 5000
# API en http://127.0.0.1:5000/api · salud en GET /api/health
```

### 5.3. Frontend (React + Vite)

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
# Desarrollo en http://localhost:5173
# Verificación completa de frontend:
npm run lint
npm test
npm run build
```

El `.env` del frontend solo necesita `VITE_API_URL` (`http://localhost:5000/api` en local; URL `https` de Render en producción).

### 5.4. Verificación rápida

```powershell
curl.exe http://127.0.0.1:5000/api/health
```

```json
{ "status": "ok", "commit": "dev" }
```

### 5.5. Suite de pruebas, análisis estático y auditoría

```powershell
# Backend (aislado en SQLite en memoria con PRAGMA foreign_keys=ON)
cd backend
.\venv\Scripts\python.exe -m ruff check app tests
.\venv\Scripts\python.exe -m bandit -r app -ll
.\venv\Scripts\python.exe -m pytest -q --cov=app --cov-report=term-missing
# Resultado verificado: 352 passed (cobertura >= 75%)

# Frontend (ESLint + Vitest/Testing Library + Vite Build)
cd ..\frontend
npm run lint
npm test
npm run build
# Resultado verificado: 15 passed en 5 archivos, 0 errores de lint/build
```

Las pruebas backend corren por defecto contra SQLite en memoria con claves foráneas activadas (`PRAGMA foreign_keys=ON`); `conftest.py` acepta `TEST_DATABASE_URL` para ejecutar contra MariaDB (como en el job `backend-mariadb` de GitHub Actions) y limpia credenciales externas del entorno local para garantizar hermeticidad.

> Respetar `.gitignore`: nunca versionar `.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`, `uploads/` ni `logs/`.

---

## 6. Variables de entorno

### 6.1. Backend (`backend/.env`)

| Variable | Uso | Ejemplo |
|----------|-----|---------|
| `DATABASE_URL` | Conexión SQLAlchemy (TiDB en producción, MariaDB en local) | `mysql+pymysql://usuario:clave@host:4000/gestion_alquileres_db` |
| `SECRET_KEY` | Firma de JWT de sesión, recuperación y recibos; mínimo 32 caracteres, obligatoria en producción | Salida del generador `secrets` de la sección 5.2 |
| `APP_TIMEZONE` | Zona horaria IANA de negocio para vencimientos, mora y período corriente | `America/Argentina/Buenos_Aires` (defecto) |
| `JWT_EXPIRATION_MINUTES` | Vigencia del JWT de sesión (operativa continua) | `480` (8 h, defecto) |
| `RECIBO_TOKEN_EXP_DAYS` | Vigencia del enlace público de recibo (token de propósito único) | `30` (defecto) |
| `CACHE_TTL_SEGUNDOS` | TTL en segundos de caché en memoria por tenant para alertas/dashboard (`0` desactiva) | `30` (defecto) |
| `CORS_ORIGINS` | Orígenes extra separados por comas, sin comodines (local + Vercel ya incluidos por defecto) | `https://rentasimple.vercel.app` |
| `FRONTEND_URL` | URL pública del frontend (arma el enlace de recuperación) | `http://localhost:5173` en local |
| `RESEND_API_KEY` | Envío por API HTTP de Resend (SMTP bloqueado en Render) | `re_...` |
| `MAIL_FROM` | Remitente verificado en Resend | `RentaSimple <avisos@tudominio.com>` |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Admin inicial, solo si `usuarios` está vacía; clave de mínimo 12 caracteres | `admin` / correo real / clave robusta |
| `SERIE_IPC_ID` | (Opcional) ID de serie IPC en Datos Argentina si cambia el oficial | `145.3_INGNACNAL_DICI_M_15` (defecto) |
| `MERCADOPAGO_ACCESS_TOKEN` | (Opcional) Botón de pago en recordatorios; sin token los correos salen con datos de transferencia | Token de producción de Mercado Pago |
| `TRANSFER_BANCO` / `TRANSFER_CBU` / `TRANSFER_ALIAS` / `TRANSFER_TITULAR` | (Opcional) Datos bancarios para transferencia en los correos (fallback cuenta 1; cada cuenta puede guardar los suyos) | Datos de la cuenta de la inmobiliaria |
| `MP_APP_ID` / `MP_APP_SECRET` / `MP_WEBHOOK_SECRET` / `MP_FERNET_KEY` / `BACKEND_URL` | (Opcional) Cobros automatizados por tenant: OAuth, firma de webhook, cifrado de tokens y URL pública | Ver `app/config.py` |
| `RENTASIMPLE_SKIP_BOOTSTRAP` | Si vale `1`, omite `db.create_all()` al iniciar (requerido para `flask db migrate/upgrade`) | `1` en tareas Alembic |

Constantes de aplicación: `MAX_CONTENT_LENGTH = 10 MB` y `SQLALCHEMY_ENGINE_OPTIONS` por dialecto: siempre `pool_pre_ping: True` y `pool_recycle: 300`; en MySQL/TiDB se agregan `pool_size = hilos + 1` y `max_overflow = hilos * 2` (`WAITRESS_THREADS`, default 4 → `5`/`8`). SQLite (pruebas) usa `SingletonThreadPool`, por eso omite esas opciones de tamaño.

### 6.2. Frontend (`frontend/.env`)

| Variable | Uso | Ejemplo |
|----------|-----|---------|
| `VITE_API_URL` | URL base del backend (debe ser `https` en producción) | `http://localhost:5000/api` en local |

---

## 7. Estabilidad, despliegue y operación

- **CORS productivo:** `CORS_ORIGINS` fusiona la variable de entorno con `localhost:5173`, `127.0.0.1:5173` y `https://rentasimple.vercel.app`, con `supports_credentials=True`. Sin comodines con credenciales. Los pre-flight `OPTIONS` están exentos de *rate limiting*.
- **Compatibilidad TiDB:** cada tabla declara `mysql_auto_id_cache = 1`; el script idempotente `backend/saneamiento_auto_id_cache.py` migra tablas preexistentes sin renumerar ids.
- **Salud y *cold start*:** `GET /api/health` está exento de límite, no requiere autenticación, responde `200`/`503` e incluye `commit`. El frontend tolera `502/503` de arranque en `AuthContext` sin cerrar la sesión guardada.
- **Logs de seguridad:** `backend/logs/security.log` rotativo (5 MB × 5) con intentos fallidos de login, cambios de clave fallidos y respuestas `403`/`429` sanitizadas.
- **Borrados e integridad:** propietarios/propiedades/inquilinos se archivan lógicamente (`activo`); contratos solo se eliminan en historial sin pagos; los pagos nunca se borran sino que se anulan (`ANULADO`, revocando su enlace de recibo).

### 7.1. CDN, caché y cabeceras (frontend)

`frontend/vercel.json` declara la política de caché (`max-age=31536000, immutable` en `/assets/*`, `max-age=0, must-revalidate` en `/index.html`) y cabeceras de seguridad (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, `Content-Security-Policy`).

### 7.2. Balanceador de carga y proxy inverso (referencia)

`deploy/nginx.example.conf` documenta un proxy Nginx de referencia con `upstream least_conn + keepalive 32`, cabeceras `proxy_set_header` y timeouts encapsulados dentro del virtual host HTTPS (`443`), `client_max_body_size 10m` y headers completos de seguridad (incluidos `Content-Security-Policy` y `Permissions-Policy`).

---

## 8. Mapa de estados y reglas de negocio

| Entidad | Valores válidos |
|---------|-----------------|
| Propiedades | `disponible`, `alquilada`, `mantenimiento` (+ `activo` lógico) |
| Contratos | `activo`, `finalizado`, `rescindido` |
| Depósito en garantía | `PENDIENTE`, `PAGADO`, `DEVUELTO`, `RETENIDO`, `LIQUIDADO_PARCIAL`, `TRANSFERIDO` |
| Pagos (concepto / estado) | Conceptos: `ALQUILER`, `DEPOSITO` · Estados: `VIGENTE`, `ANULADO` |
| Medios de pago | `efectivo`, `transferencia`, `deposito`, `mercadopago` |
| Roles | `ADMIN`, `OPERADOR` |

Reglas duras: dinero solo en `Decimal`; mora punitoria separada de la base; snapshots contables por período; `/pagos` sin tarjetas tipo dashboard; JWT con `token_version`; recibos públicos con matriz `401/403/404`.

---

## 9. Mantenimiento, migraciones y backups

### 9.1. Backups automáticos de TiDB Cloud Serverless

TiDB Cloud respalda automáticamente la instancia a diario (ver [Back Up and Restore Serverless](https://docs.pingcap.com/tidbcloud/backup-and-restore-serverless/)).

### 9.2. Backups offsite diarios (GitHub Actions)

El workflow `.github/workflows/backup-database.yml` respalda TiDB Serverless todos los días a las **03:00 UTC** sin `--single-transaction` y conserva `backup_tidb_<base>_<fecha>.sql.gz` como artefacto durante 30 días.

### 9.3. Contingencia local bajo demanda

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\backend\scripts\backup_db.ps1
```

### 9.4. Restauración ante desastre (procedimiento)

1. Consola TiDB Cloud → instancia → **Backup** → **Restore** (o reinyectar dump completo / filtrado por `cuenta_id` sobre base aislada).
2. Verificar conteos por tabla + `GET /api/health`.
3. Rotar credenciales si hubo compromiso, actualizar `DATABASE_URL` en Render y redeploy.

### 9.5. Migraciones versionadas (Flask-Migrate / Alembic)

El esquema vive en `backend/migrations/` desde el baseline `a98c00adad8e`, cubriendo todas las columnas, índices y tablas de Fases 1–4.

```powershell
cd backend
$env:FLASK_APP = "run.py"
# Generar revisión contra base scratch (nunca prod):
$env:DATABASE_URL = "sqlite:///mig-scratch.db"; $env:RENTASIMPLE_SKIP_BOOTSTRAP = "1"
.\venv\Scripts\python.exe -m flask db migrate -m "descripcion del cambio"
# Aplicar y verificar reversibilidad:
.\venv\Scripts\python.exe -m flask db upgrade
.\venv\Scripts\python.exe -m flask db downgrade -- -1
.\venv\Scripts\python.exe -m flask db upgrade
# Sincronizar una base viva que ya tiene el esquema:
.\venv\Scripts\python.exe -m flask db stamp head
```

### 9.6. Sincronización mensual de índices IPC (GitHub Actions)

El workflow `.github/workflows/sync_indices.yml` mantiene al día `indices_economicos` con `RENTASIMPLE_SKIP_BOOTSTRAP=1` usando `backend/scripts/sync_indices_manual.py`, verificando TLS mediante `TIDB_SSL_CA` o el bundle confiable de `certifi`.

### 9.7. Workflows de CI/CD y auditoría

- `.github/workflows/tests.yml`: ejecuta `ruff check app tests` + `pytest -q --cov=app --cov-fail-under=75`, un job `backend-mariadb` (MariaDB 10.11 con `flask db upgrade -> downgrade -- -1 -> upgrade` y suite crítica), y el job frontend (`npm run lint`, `npm test`, `npm run build`).
- `.github/workflows/security-audit.yml`: corre `pip-audit` (`requirements.txt` y `requirements-dev.txt`), `ruff`, `bandit -r app -ll` y `npm audit` (`--omit=dev --audit-level=moderate` y `--audit-level=high`).

---

*RentaSimple · Backend Flask en Render + frontend Vite en Vercel + TiDB Serverless. Desarrollo local: `backend/` (puerto 5000) + `frontend/` (puerto 5173) + MariaDB local (puerto 3306).*
