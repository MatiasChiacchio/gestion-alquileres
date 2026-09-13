# AGENTS.md — Gestión de Alquileres (MVP)

## Idioma y Comunicación
- Responder, explicar y documentar siempre en **español**.
- Mensajes de commit (formato Conventional Commits), nombres de variables, docstrings y comentarios técnicos en español.

## Entorno y Quirks Operativos
- **Ubicación de trabajo:** `C:\Proyectos\gestion-alquileres`.
- **Entorno virtual:** Usar estrictamente el intérprete dedicado en `backend\venv\Scripts\python.exe`. Prohibido invocar `python` o `pip` globales de Windows.
- **Gestión de Base de Datos:** MariaDB corriendo localmente mediante XAMPP (puerto 3306). No intentar levantar contenedores Docker ni configurar servicios externos.
- **Archivos ignorados:** Respetar rigurosamente el archivo `.gitignore` (`.env`, `venv/`, `node_modules/`, `__pycache__/`, `dist/`).

## Stack Técnico y Arquitectura
- **Backend:** Python 3.11+ con **Flask**, **Flask-SQLAlchemy**, **Flask-CORS** y **PyMySQL**.
  - Patrón de diseño: *Application Factory* (`backend/app/__init__.py`).
  - Arquitectura limpia desacoplada en 3 capas:
    - `backend/app/models/`: Entidades de dominio y persistencia ORM con métodos `.to_dict()`.
    - `backend/app/services/`: Lógica de negocio, cálculos de mora, devengamiento y balances de saldos.
    - `backend/app/routes/`: Controladores / Blueprints HTTP (validación de payload y códigos de estado REST).
    - `backend/app/utils/`: Helpers de respuesta estandarizada y formateo.
    - `backend/app/middlewares/`: Manejo global de excepciones.
- **Base de Datos:** MariaDB (`gestion_alquileres_db`) motor **InnoDB** con codificación `utf8mb4_unicode_ci`.
  - Tablas existentes: `propiedades`, `inquilinos`, `contratos`, `pagos`.
- **Frontend (Planificado):** React (Vite) + Tailwind CSS (enfoque Mobile-First, SPA).

## Convenciones Estrictas de Negocio y Datos
1. **Precisión Monetaria:** Prohibido usar tipos flotantes para cálculos de dinero. Utilizar `DECIMAL(12, 2)` en base de datos y `Numeric(12, 2)` / tipo `Decimal` en Python.
2. **Formato de Respuestas JSON:**
   - Éxito: `{"status": "success", "data": ...}`
   - Error: `{"status": "error", "message": "Descripción clara del error"}`
3. **Mapeo de Estados:**
   - Propiedades: `disponible`, `alquilada`, `mantenimiento`.
   - Contratos: `activo`, `finalizado`, `rescindido`.
   - Medios de pago: `efectivo`, `transferencia`, `deposito`.
4. **Período de Facturación:** Manejar siempre el formato de cadena `"YYYY-MM"` (ej. `"2026-09"`).

## Comandos Clave de Desarrollo
Ejecutar dentro del directorio `backend/`:
- **Activar entorno virtual:**
  `.\venv\Scripts\Activate.ps1`
- **Servidor local (Debug):**
  `python run.py`
- **Comprobación de conectividad:**
  `curl http://localhost:5000/api/health`

## Reglas de Modificación de Código
1. **Enfoque quirúrgico:** No reescribir módulos completos si solo se agrega una función, endpoint o campo. Mantener el código existente intacto.
2. **Seguridad y Secretos:** Jamás quemar (hardcodear) contraseñas, tokens o URIs en el código fuente; leer siempre desde `backend/app/config.py` mediante variables de entorno (`.env`).
3. **Separación de Responsabilidades:** No colocar consultas directas de base de datos (`db.session.query(...)`) dentro de los archivos de rutas (`routes/`); delegar toda la lógica a la capa de servicios (`services/`).

## Skills Registradas y Procedimientos
El asistente debe aplicar las directivas almacenadas en `.agents/skills/` según la tarea:
- `.agents/skills/i-have-adhd/SKILL.md`: Modo de salida directo, sin preámbulos, listas cortas y primera línea accionable.
- `.agents/skills/flask-api-development/SKILL.md`: Estructura y patrones REST para Flask y Blueprints.
- `.agents/skills/flask-sqlalchemy-mariadb/SKILL.md`: Persistencia, transacciones en servicios y precisión monetaria con `Numeric(12, 2)`.
- `.agents/skills/rest-api-design/SKILL.md`: Verbos HTTP estándar, códigos de estado y diseño de URLs.
- `.agents/skills/vercel-react-best-practices/SKILL.md`: Buenas prácticas de componentes y rendimiento para la futura etapa de React.