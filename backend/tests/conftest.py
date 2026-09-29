"""Fixtures comunes de pytest: app Flask aislada con SQLite en memoria.

Todo test corre contra `sqlite:///:memory:`; nunca contra TiDB (producción)
ni MariaDB (desarrollo local). Requiere el venv del proyecto.
"""
import os

import pytest

# Se fija antes de importar la app para que Config nunca apunte a TiDB/MariaDB.
os.environ["DATABASE_URL"] = "sqlite:///:memory:"

from app import create_app, db  # noqa: E402


@pytest.fixture()
def app():
    """Instancia Flask en modo testing con esquema creado."""
    aplicacion = create_app()
    aplicacion.config.update({"TESTING": True})
    with aplicacion.app_context():
        db.create_all()
        yield aplicacion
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
    """Sesión de BD con esquema creado y limpieza posterior."""
    with app.app_context():
        db.create_all()
        yield db.session
        db.session.remove()
        db.drop_all()
