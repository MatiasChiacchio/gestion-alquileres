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
├── backend/
│   ├── app/
│   │   ├── models/         # Entidades de dominio y ORM (Propiedad, Inquilino, Contrato, Pago)
│   │   ├── services/       # Lógica de negocio (cálculo de deudas, conciliación, validaciones)
│   │   ├── routes/         # Endpoints de la API REST (Blueprints)
│   │   ├── config.py       # Configuraciones de entorno
│   │   └── __init__.py     # Inicialización y Application Factory
│   ├── requirements.txt    # Dependencias de Python
│   ├── .env.example        # Plantilla de variables de entorno del servidor
│   └── run.py              # Punto de entrada de la API
│
├── frontend/
│   ├── src/
│   │   ├── components/     # Componentes visuales reutilizables
│   │   ├── pages/          # Vistas principales (Dashboard, Cobros, Directorio)
│   │   ├── services/       # Clientes HTTP para consumo de la API
│   │   └── App.jsx
│   ├── package.json
│   └── tailwind.config.js
│
├── .gitignore
└── README.md
