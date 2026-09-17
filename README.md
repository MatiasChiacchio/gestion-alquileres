# Sistema de Gestión y Control de Alquileres

Aplicación web responsiva y multiplataforma diseñada para centralizar, agilizar y transparentar la administración de propiedades en alquiler. Permite gestionar contratos, vencimientos y estados de cuenta en tiempo real, facilitando el registro inmediato de pagos desde dispositivos móviles y el análisis financiero integral desde computadoras de escritorio.

---

## Características Principales

* **Control de Inmuebles e Inquilinos:** Catálogo de unidades disponibles/ocupadas y directorio de inquilinos con acceso directo a contacto.
* **Gestión de Contratos:** Asociación formal entre propiedad e inquilino, estipulando importes pactados, fechas de vigencia y día de vencimiento mensual.
* **Registro Rápido de Cobros (Mobile-First):** Carga ágil de cobros en menos de un minuto desde el celular, discriminando medio de pago (efectivo, transferencia) y período liquidado.
* **Soporte de Pagos Parciales:** Cálculo automático de saldos adeudados y arrastre de saldos pendientes por período.
* **Panel de Control (Dashboard):** Semáforo de estados (*Al día*, *Pendiente*, *Atrasado*) y métricas de recaudación mensual acumulada vs. deuda pendiente.
* **Comprobantes Digitales:** Generación de recibos de pago con detalle de saldo para ser compartidos vía WhatsApp o correo.

---

## Arquitectura y Tecnologías

El sistema adopta una **Arquitectura Cliente - Servidor Desacoplada (API REST)** con el backend estructurado bajo un patrón de **Arquitectura en 3 Capas** (Controladores, Servicios y Acceso a Datos) modelado mediante **Programación Orientada a Objetos (POO)**.

### Stack Tecnológico

* **Backend:** Python 3.11+ / Flask (modularizado con Blueprints)
* **ORM & Persistencia:** SQLAlchemy + Flask-Migrate
* **Base de Datos:** MySQL 8.0
* **Frontend:** React (Vite) + Tailwind CSS (Diseño Mobile-First / PWA)
* **Iconografía:** Lucide React
* **Control de Versiones:** Git & GitHub

---

## Estructura del Proyecto

gestion-alquileres/
├── AGENTS.md                  ← reglas del proyecto (stack, convenciones, comandos)
├── README.md
├── .agents/                   ← skills (flask, rest-api, adhd, etc.)
│
├── backend/                   ← Flask + SQLAlchemy + MariaDB (XAMPP :3306)
│   ├── run.py                 ← punto de entrada (create_app + debug :5000)
│   ├── seed.py                ← seeder manual
│   ├── requirements.txt
│   ├── .env / .env.example    ← SECRET_KEY, DATABASE_URL, MAIL_*, ADMIN_*, FRONTEND_URL
│   ├── venv/                  ← intérprete dedicado (ignorado por git)
│   └── app/                   ← application factory + 3 capas
│       ├── __init__.py        ← create_app: CORS, blueprints, create_all,
│       │                        migración defensiva + seeder admin, /api/health
│       ├── config.py          ← Config (DB, SECRET_KEY, SMTP Gmail, FRONTEND_URL)
│       ├── models/            ← ORM + .to_dict()
│       │   ├── propiedad.py   ← propiedades
│       │   ├── inquilino.py
│       │   ├── contrato.py
│       │   ├── pago.py
│       │   └── usuario.py     ← usuarios (username, email, nombre, rol,
│       │                        activo/baja lógica, creado_en)
│       ├── services/          ← lógica de negocio + único commit()/rollback()
│       │   ├── propiedad_service.py
│       │   ├── inquilino_service.py
│       │   ├── contrato_service.py
│       │   ├── pago_service.py      ← saldos RF05, validación a cuenta
│       │   ├── pdf_service.py       ← recibo PDF (reportlab)
│       │   ├── auth_service.py      ← login, JWT 12h, tokens recuperación 15min,
│       │   │                        registro, gestión usuarios, seeder/migración
│       │   └── email_service.py     ← SMTP (smtplib) correo recuperación
│       ├── routes/            ← blueprints (validación + status, sin db directa)
│       │   ├── auth_routes.py       ← /api/auth: login, me, forgot/reset-password
│       │   ├── usuario_routes.py    ← /api/usuarios (solo ADMIN): lista, alta,
│       │   │                        estado, rol, reset clave
│       │   ├── propiedad_routes.py  ← /api/propiedades (DELETE solo ADMIN)
│       │   ├── inquilino_routes.py  ← /api/inquilinos   (DELETE solo ADMIN)
│       │   ├── contrato_routes.py   ← /api/contratos    (DELETE solo ADMIN)
│       │   └── pago_routes.py       ← /api/pagos + /recibo (DELETE solo ADMIN)
│       ├── utils/
│       │   ├── auth.py              ← @jwt_required (activo + g.usuario_actual)
│       │   │                        + @roles_required (RBAC)
│       │   └── response_helper.py   ← (vacío/reservado)
│       └── middlewares/       ← manejo global de excepciones (reservado)
│
└── frontend/                  ← React 19 + Vite 8 + Tailwind 4 + axios
    ├── index.html             ← script anti-FOUC del tema
    ├── vite.config.js / eslint.config.js / package.json
    └── src/
        ├── main.jsx           ← StrictMode + ThemeProvider + App
        ├── App.jsx            ← AuthProvider + Router: /login, /forgot-password,
        │                        /reset-password (públicas); Layout protegido;
        │                        /usuarios bajo RoleRoute(ADMIN)
        ├── index.css / App.css ← Tailwind v4 (@custom-variant dark), sin h1/h2 globales
        ├── api/               ← capa HTTP (axios + interceptores)
        │   ├── client.js            ← baseURL :5000/api, Bearer auto, 401→/login
        │   ├── authStorage.js       ← token/usuario en localStorage
        │   ├── authService.js       ← login/logout/me/forgot/reset
        │   ├── usuarioService.js    ← CRUD personal (ADMIN)
        │   ├── propiedadService.js / inquilinoService.js
        │   ├── contratoService.js / pagoService.js
        ├── context/
        │   ├── AuthContext.jsx      ← usuario/token/isAuthenticated/isAdmin/
        │   │                        isOperador/cargando/login/logout (+/me al montar)
        │   └── ThemeContext.jsx     ← light/dark persistente (app-theme)
        ├── components/
        │   ├── Layout.jsx           ← sidebar fijo + enlace Usuarios solo admin +
        │   │                        usuario/logout/toggle tema
        │   ├── ProtectedRoute.jsx   ← exige sesión
        │   └── RoleRoute.jsx        ← exige sesión + rol
        ├── pages/
        │   ├── DashboardPage.jsx    ← KPIs + últimos cobros + vencimientos 30d
        │   ├── PropiedadesPage.jsx  ← filtros + tabla/tarjetas (del. solo ADMIN)
        │   ├── InquilinosPage.jsx   ← búsqueda + WhatsApp (del. solo ADMIN)
        │   ├── ContratosPage.jsx    ← filtros + finalizar/rescindir
        │   ├── PagosPage.jsx        ← filtros/RF05 + comprobante/WhatsApp/PDF
        │   ├── UsuariosPage.jsx     ← (solo ADMIN) tabla personal + 3 modales
        │   ├── LoginPage.jsx
        │   ├── ForgotPasswordPage.jsx / ResetPasswordPage.jsx
        └── utils/
            └── pdfGenerator.js      ← helpers recibo cliente (jspdf)
