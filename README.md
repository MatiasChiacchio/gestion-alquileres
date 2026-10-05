# RentaSimple — Plataforma SaaS de Gestión Inmobiliaria y Cobranzas

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Backend-Flask_3-000000?logo=flask&logoColor=white)
![React](https://img.shields.io/badge/Frontend-React_19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Bundler-Vite_8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/UI-Tailwind_CSS-06B6D4?logo=tailwindcss&logoColor=white)
![TiDB](https://img.shields.io/badge/Base_de_datos-TiDB_Serverless-DC382D?logo=mysql&logoColor=white)
![Pytest](https://img.shields.io/badge/Tests-71_pasando-4CAF50?logo=pytest&logoColor=white)

**RentaSimple** es una plataforma ágil para la administración de propiedades, contratos de locación, liquidación de expensas, cobros proporcionales y emisión de comprobantes. Está diseñada para que múltiples inmobiliarias o administraciones operen sobre la misma plataforma con aislamiento estricto de datos, cobranzas trazables peso por peso y notificaciones automáticas por correo.

---

## 1. Características principales

### Multi-tenant seguro

- Aislamiento estricto por `cuenta_id` en todas las entidades (`cuentas`, `usuarios`, `propiedades`, `inquilinos`, `contratos`, `pagos`).
- Resolución **fail-closed**: sin cuenta en la sesión no hay listados, lecturas, altas ni borrados; no existe fallback entre cuentas.
- El JWT de sesión transporta el tenant y cada servicio filtra por la cuenta titular (acceso cruzado responde `404`).

### Gestión de contratos y alquileres

- Estados de contrato: `activo`, `finalizado`, `rescindido`, con vistas separadas de vigentes e historial.
- Rescisión formal con `fecha_rescision` y `motivo_rescision`, con liberación automática de la unidad.
- Control de **depósitos en garantía**: monto pactado (`deposito_monto`), ciclo de vida `PENDIENTE → PAGADO → DEVUELTO/RETENIDO`, y recibo diferenciado que nunca integra el saldo del canon mensual.
- **Prórrogas y renovaciones**: la renovación finaliza el contrato anterior y crea el nuevo en la misma transacción, preservando la cuenta titular.

### Cálculo proporcional automático

- Si el ingreso es posterior al día 1 del mes, el canon y las expensas se liquidan por **días reales de ocupación**:

  ```text
  canon_proporcional    = round(canon / dias_mes * dias_ocupados, 2)
  expensas_proporcionales = round(expensas / dias_mes * dias_ocupados, 2)
  ```

- Cada componente se prorratea por separado con redondeo bancario y la liquidación expone `es_proporcional` con su desglose.
- El vencimiento se adapta al mes de alta (período de gracia) para **evitar moras prematuras** sobre un inquilino recién ingresado.
- Precisión monetaria estricta: `DECIMAL(12, 2)` en base de datos y `Decimal` en Python; prohibidos los flotantes para dinero.

### Seguridad y sesiones

- **Cierre de sesión automático por inactividad a los 15 minutos**, en dos capas coherentes: hook `useAutoLogout` en el frontend (900.000 ms) y expiración del JWT en el backend (`JWT_EXPIRATION_MINUTES`, 15 por defecto).
- **Revocación server-side** mediante versionado de tokens (`token_version`): cambiar la clave o deshabilitar un usuario invalida los JWT en vuelo.
- Cabeceras HTTP defensivas en cada respuesta: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` y `Referrer-Policy: no-referrer`.
- Respuestas de error sanitizadas (JSON genérico sin trazas internas) y **sanitización estricta de las plantillas de correo** (`html.escape` en cada valor interpolado).
- Límite de tamaño de cuerpo de 10 MB (`MAX_CONTENT_LENGTH`) más validación de firma binaria (magic bytes) en adjuntos de contrato.

### Comprobantes y notificaciones

- **Emisión centralizada de recibos oficiales en PDF desde el backend** (ReportLab), con desglose contable: canon pactado, base imputada, mora cobrada o bonificada, total cobrado y saldo del período.
- Enlaces públicos de recibo para compartir por WhatsApp: token firmado de propósito único (`recibo-pago`, 365 días) con matriz `401/403/404`.
- **Avisos automáticos por correo** vía API HTTP de Resend: recuperación de contraseña, recordatorios de vencimiento y avisos de contratos próximos a vencer (comando `flask procesar-vencimientos-contratos --dias 30`, apto para Cron Jobs).

---

## 2. Arquitectura y stack tecnológico

| Capa | Stack | Despliegue |
|------|-------|------------|
| **Frontend** | React 19, Vite 8, Tailwind CSS v4, Lucide React, React Router 7, Axios | Vercel (`https://rentasimple.vercel.app`) |
| **Backend** | Flask 3 (Application Factory + Blueprints), Flask-SQLAlchemy, Flask-CORS, Flask-Limiter, PyJWT, ReportLab, Resend (HTTP, sin SMTP), PyMySQL, Waitress | Render (Web Service) |
| **Base de datos** | TiDB Serverless, compatible MySQL (puerto `4000`); MariaDB local para desarrollo (puerto `3306`); SQLite solo para pruebas aisladas | TiDB Cloud |

### Decisiones de arquitectura

- **Capas estrictas**: `routes/` (validación y respuestas HTTP, sin ORM directo) → `services/` (lógica transaccional: mora, proporcionales, expensas, PDF, correo, alertas) → `models/` (ORM con `.to_dict()`).
- **Multi-tenant en el núcleo**: `cuenta_id` obligatorio con clave foránea en cada entidad; los servicios exigen cuenta (fail-closed) y las rutas la toman de la sesión.
- **Compatibilidad TiDB**: cada tabla declara `__table_args__ = {"mysql_auto_id_cache": "1"}` para que los autoincrementales crezcan de a 1; el script idempotente `backend/saneamiento_auto_id_cache.py` migra tablas preexistentes sin renumerar ids.
- **CORS productivo**: `CORS_ORIGINS` fusiona la variable de entorno con los orígenes por defecto (desarrollo local + dominio de Vercel), con `supports_credentials=True`; los pre-flight `OPTIONS` están exentos de *rate limiting*.
- **Salud y *cold start***: `GET /api/health` (exento de límite, responde `200`/`503` sin autenticación) sirve tanto de sonda como de objetivo para el cron externo que mantiene tibio el servicio en Render.

### Tabla rápida de estados

| Entidad | Valores válidos |
|---------|-----------------|
| Propiedades | `disponible`, `alquilada`, `mantenimiento` |
| Contratos | `activo`, `finalizado`, `rescindido` |
| Depósito en garantía | `PENDIENTE`, `PAGADO`, `DEVUELTO`, `RETENIDO` |
| Medios de pago | `efectivo`, `transferencia`, `deposito` |
| Roles | `ADMIN`, `OPERADOR` |

---

## 3. Instalación y puesta en marcha local

### 3.1. Clonar el repositorio

```bash
git clone <URL_DEL_REPOSITORIO>
cd <carpeta-del-repositorio>
```

### 3.2. Backend (Flask + TiDB/MySQL)

Ubicación: `backend/`. Usar el intérprete del entorno virtual dedicado (en Windows: `backend\venv\Scripts\python.exe`).

```bash
cd backend
python -m venv venv
```

```bash
# Windows (PowerShell)
.\venv\Scripts\Activate.ps1
# Linux / macOS
source venv/bin/activate
```

```bash
pip install -r requirements.txt
Copy-Item .env.example .env   # Windows
# cp .env.example .env         # Linux / macOS
```

Generar la clave de firma JWT (mínimo 32 caracteres, obligatoria en producción):

```python
import secrets
print(secrets.token_hex(32))
```

Completar el `.env` (ver sección 4), aplicar las migraciones `backend/db/migracion_*.sql` una sola vez y arrancar:

```bash
python run.py
# API en http://127.0.0.1:5000/api · salud en GET /api/health
```

### 3.3. Frontend (React + Vite)

Ubicación: `frontend/`.

```bash
cd frontend
npm install
cp .env.example .env
```

```bash
# Desarrollo (puerto 5173)
npm run dev
# Compilación de producción (verificar siempre tras cambios de UI)
npm run build
```

El `.env` del frontend solo necesita la URL del backend (`VITE_API_URL=http://127.0.0.1:5000/api` en local; `https` de la API en producción).

### 3.4. Verificar que todo responde

```bash
curl http://127.0.0.1:5000/api/health
```

```json
{
  "status": "ok"
}
```

### 3.5. Suite de pruebas unitarias (71 tests)

```bash
cd backend
.\venv\Scripts\python.exe -m pytest tests/ -q
```

```text
71 passed
```

Las pruebas corren aisladas contra SQLite en memoria (`backend/tests/conftest.py` fija `DATABASE_URL=sqlite:///:memory:`); nunca tocan TiDB ni MariaDB. Nota de aislamiento: los tests de adjuntos usan el disco local salvo que existan credenciales `CLOUDINARY_*` en el entorno, en cuyo caso intentan la nube real; para una corrida 100 % local, ejecutar sin esas variables.

> Respetar `.gitignore`: nunca versionar `.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/` ni `uploads/`.

---

## 4. Variables de entorno principales

### Backend (`backend/.env`)

| Variable | Uso | Ejemplo / valor |
|----------|-----|-----------------|
| `DATABASE_URL` | Conexión SQLAlchemy (TiDB en producción, MariaDB en local) | `mysql+pymysql://<usuario>:<clave>@<host>:4000/<base>` |
| `SECRET_KEY` | Firma de todos los JWT (sesión, recuperación, recibos); mínimo 32 caracteres, obligatoria en producción | Salida del generador `secrets` de la sección 3.2 |
| `JWT_EXPIRATION_MINUTES` | Vigencia del JWT de sesión / cierre por inactividad | `15` (defecto) |
| `CORS_ORIGINS` | Orígenes extra permitidos, separados por comas y sin comodines (local + Vercel ya incluidos por defecto) | `https://rentasimple.vercel.app` |
| `FRONTEND_URL` | URL pública del frontend (arma el enlace de recuperación de contraseña) | `http://localhost:5173` en local |
| `MAX_CONTENT_LENGTH` | Tope de cuerpo de 10 MB; es **constante de aplicación**, no variable de entorno | `10 * 1024 * 1024` en `app/config.py` |
| `RESEND_API_KEY` | Envío de correos vía API HTTP de Resend (los puertos SMTP están bloqueados en Render) | `re_...` |
| `MAIL_FROM` | Remitente verificado en Resend | `RentaSimple <avisos@tudominio.com>` |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Administrador inicial (solo si `usuarios` está vacía; clave de mínimo 12 caracteres) | `admin` / correo real / clave robusta |

### Frontend (`frontend/.env`)

| Variable | Uso | Ejemplo / valor |
|----------|-----|-----------------|
| `VITE_API_URL` | URL base del backend (debe ser `https` en producción) | `http://127.0.0.1:5000/api` en local |

---

*RentaSimple · Backend Flask en Render + frontend Vite en Vercel + TiDB Serverless. Desarrollo local: `backend/` (puerto 5000) + `frontend/` (puerto 5173) + MariaDB local (puerto 3306).*
