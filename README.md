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

```text
gestion-alquileres/
├── AGENTS.md                   ← Reglas del proyecto (stack, convenciones, comandos)
├── README.md
├── .agents/                    ← Habilidades y directivas del entorno (flask, rest-api, etc.)
│
├── backend/                    ← Flask + SQLAlchemy + MariaDB (XAMPP :3306)
│   ├── run.py                  ← Punto de entrada (create_app + debug :5000)
│   ├── seed.py                 ← Seeder manual
│   ├── requirements.txt
│   ├── .env / .env.example     ← SECRET_KEY, DATABASE_URL, MAIL_*, ADMIN_*, FRONTEND_URL
│   ├── venv/                   ← Entorno virtual dedicado (ignorado por Git)
│   └── app/                    ← Application factory y arquitectura de 3 capas
│       ├── __init__.py         ← create_app: CORS, blueprints, create_all,
│       │                         migración defensiva + seeder admin, /api/health
│       ├── config.py           ← Configuración centralizada (DB, JWT, SMTP Gmail, FRONTEND_URL)
│       ├── models/             ← Mapeo relacional ORM y serializadores .to_dict()
│       │   ├── propiedad.py    ← Modelo de inmuebles
│       │   ├── inquilino.py    ← Modelo de inquilinos
│       │   ├── contrato.py     ← Modelo de contratos de locación
│       │   ├── pago.py         ← Modelo de cobros y estados
│       │   └── usuario.py      ← Modelo corporativo (username, email, nombre, rol,
│       │                         activo/baja lógica, creado_en)
│       ├── services/           ← Lógica de negocio transaccional (commit/rollback)
│       │   ├── propiedad_service.py
│       │   ├── inquilino_service.py
│       │   ├── contrato_service.py
│       │   ├── pago_service.py       ← Cálculo de saldos RF05 y pagos a cuenta
│       │   ├── pdf_service.py        ← Generación de recibos PDF en servidor (ReportLab)
│       │   ├── auth_service.py       ← Autenticación JWT (12 h), tokens efímeros (15 min),
│       │   │                           baja lógica, RBAC y seeder administrativo
│       │   └── email_service.py      ← Despacho de correos de recuperación vía SMTP (smtplib)
│       ├── routes/             ← Blueprints y endpoints REST (validación y códigos HTTP)
│       │   ├── auth_routes.py        ← /api/auth: login, me, forgot/reset-password
│       │   ├── usuario_routes.py     ← /api/usuarios (ADMIN): alta, lista, estado, rol, reset clave
│       │   ├── propiedad_routes.py   ← /api/propiedades (DELETE restringido a ADMIN)
│       │   ├── inquilino_routes.py   ← /api/inquilinos   (DELETE restringido a ADMIN)
│       │   ├── contrato_routes.py    ← /api/contratos    (DELETE restringido a ADMIN)
│       │   └── pago_routes.py        ← /api/pagos + /recibo (DELETE restringido a ADMIN)
│       ├── utils/
│       │   ├── auth.py               ← Decoradores @jwt_required (baja lógica) y @roles_required
│       │   └── response_helper.py    ← Helpers auxiliares de formato de respuesta
│       └── middlewares/        ← Manejo global de excepciones
│
└── frontend/                   ← React 19 + Vite 8 + Tailwind CSS v4 + Axios
    ├── index.html              ← Inyección de script anti-FOUC para tema oscuro
    ├── vite.config.js / eslint.config.js / package.json
    └── src/
        ├── main.jsx            ← Punto de entrada (StrictMode + ThemeProvider + App)
        ├── App.jsx             ← Router y AuthProvider: rutas públicas (/login,
        │                         /forgot-password, /reset-password), Layout protegido
        │                         y /usuarios bajo RoleRoute(ADMIN)
        ├── index.css / App.css ← Estilos base de Tailwind v4 (@custom-variant dark)
        ├── api/                ← Clientes HTTP y llamadas centralizadas
        │   ├── client.js             ← Instancia Axios (:5000/api), Bearer automático e interceptor 401
        │   ├── authStorage.js        ← Persistencia de tokens y perfil en localStorage
        │   ├── authService.js        ← Métodos de autenticación y recuperación de clave
        │   ├── usuarioService.js     ← Operaciones de administración de usuarios (ADMIN)
        │   ├── propiedadService.js / inquilinoService.js
        │   └── contratoService.js / pagoService.js
        ├── context/
        │   ├── AuthContext.jsx       ← Contexto de sesión (roles isAdmin/isOperador, login, logout)
        │   └── ThemeContext.jsx      ← Persistencia de tema visual (light/dark)
        ├── components/
        │   ├── Layout.jsx            ← Barra lateral fija, navegación por rol y toggle de tema
        │   ├── ProtectedRoute.jsx    ← Guardián de rutas autenticadas
        │   └── RoleRoute.jsx         ← Guardián de control de acceso jerárquico (RBAC)
        ├── pages/
        │   ├── DashboardPage.jsx     ← Métricas clave, últimos cobros y vencimientos a 30 días
        │   ├── PropiedadesPage.jsx   ← Catálogo, filtros y acciones (borrado solo ADMIN)
        │   ├── InquilinosPage.jsx    ← Gestión, contacto por WhatsApp (borrado solo ADMIN)
        │   ├── ContratosPage.jsx     ← Administración, finalización y rescisión de contratos
        │   ├── PagosPage.jsx         ← Registro de pagos RF05, comprobantes y reportes
        │   ├── UsuariosPage.jsx      ← Panel administrativo de personal (solo ADMIN)
        │   ├── LoginPage.jsx         ← Inicio de sesión corporativo
        │   ├── ForgotPasswordPage.jsx / ResetPasswordPage.jsx ← Circuito de recuperación
        └── utils/
            └── pdfGenerator.js       ← Generador de comprobantes en el cliente (jsPDF)
