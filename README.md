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
backend/
├── app/
│   ├── __init__.py          # Fábrica de la aplicación (create_app)
│   ├── config.py            # Configuración de entorno y MariaDB
│   ├── models/              # Capa de datos (Propiedad, Inquilino, Contrato, Pago)
│   │   ├── __init__.py
│   │   ├── propiedad.py
│   │   ├── inquilino.py
│   │   ├── contrato.py
│   │   └── pago.py
│   ├── routes/              # Controladores / Endpoints (Blueprints)
│   │   ├── __init__.py
│   │   ├── propiedad_routes.py
│   │   ├── inquilino_routes.py
│   │   ├── contrato_routes.py
│   │   └── pago_routes.py
│   ├── services/            # Lógica de negocio (Cálculo de saldos, moras)
│   │   ├── __init__.py
│   │   ├── contrato_service.py
│   │   └── pago_service.py
│   ├── utils/               # Funciones auxiliares (respuestas estandarizadas, helpers)
│   │   ├── __init__.py
│   │   └── response_helper.py
│   └── middlewares/         # Manejo global de excepciones y filtros
│       ├── __init__.py
│       └── error_handler.py
├── tests/                   # Pruebas automatizadas (unitarias e integración)
│   ├── unit/
│   └── integration/
├── venv/                    # Entorno virtual aislado
├── .env                     # Variables locales
├── .env.example
├── requirements.txt         # Dependencias pip
└── run.py                   # Entry point para ejecutar la API
