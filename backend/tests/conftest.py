"""Fixtures comunes de pytest: app Flask aislada para tests.

Por defecto corre contra ``sqlite:///:memory:`` con claves foráneas
activadas (``PRAGMA foreign_keys=ON``). En CI o pruebas contra MariaDB
acepta ``TEST_DATABASE_URL`` (nunca apunta al ``.env`` de producción).
"""
import os
import sqlite3

import pytest
from sqlalchemy import event
from sqlalchemy.engine import Engine

# Se fija antes de importar la app para que Config nunca apunte a TiDB/MariaDB
# salvo que TEST_DATABASE_URL se haya configurado explícitamente para pruebas.
_db_test_url = (os.getenv("TEST_DATABASE_URL") or "").strip() or "sqlite:///:memory:"
os.environ["DATABASE_URL"] = _db_test_url

# Hermeticidad: los tests aíslan disco, correo y pasarelas aunque el .env
# local del desarrollador defina credenciales o parámetros de entorno.
# Se fijan vacías antes de importar la app porque load_dotenv no pisa
# variables ya existentes en el entorno.
for _var_entorno in (
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
    "RESEND_API_KEY",
    "MERCADOPAGO_ACCESS_TOKEN",
    "MP_APP_ID",
    "MP_APP_SECRET",
    "MP_WEBHOOK_SECRET",
    "MP_WEBHOOK_PERMISIVO",
    "MP_FERNET_KEY",
    "JWT_EXPIRATION_MINUTES",
    "RECIBO_TOKEN_EXP_DAYS",
    "TRUST_PROXY_HOPS",
):
    os.environ[_var_entorno] = ""

from app import create_app, db  # noqa: E402
from app.extensions import limiter  # noqa: E402


@event.listens_for(Engine, "connect")
def _habilitar_fk_sqlite(dbapi_connection, _connection_record):
    """Activa integridad referencial estricta en SQLite (paridad con MariaDB/TiDB)."""
    if isinstance(dbapi_connection, sqlite3.Connection):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


@pytest.fixture()
def app():
    """Instancia Flask en modo testing con esquema creado y limiter limpio."""
    aplicacion = create_app()
    aplicacion.config.update({"TESTING": True})
    limiter.reset()
    with aplicacion.app_context():
        db.create_all()
        try:
            yield aplicacion
        finally:
            limiter.reset()
            db.session.remove()
            db.drop_all()


@pytest.fixture()
def client(app):
    """Test client HTTP de Flask."""
    return app.test_client()


@pytest.fixture()
def runner(app):
    """CLI runner de Flask para invocar comandos personalizados."""
    return app.test_cli_runner()


@pytest.fixture()
def db_session(app):
    """Sesión de BD dentro del contexto de la app de prueba."""
    with app.app_context():
        yield db.session
        db.session.remove()
