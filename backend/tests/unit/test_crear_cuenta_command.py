"""Comando `flask crear-cuenta`: onboarding de tenants con ADMIN inicial."""
import pytest
from werkzeug.security import check_password_hash

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, cuenta_service

CLAVE_VALIDA = "clave-segura-12345"


def _invocar_crear_cuenta(app, runner, **ajustes):
    """Invoca el CLI con argumentos válidos por defecto más los ajustes."""
    argumentos = {
        "nombre": "Inmobiliaria Norte",
        "email": "admin@norte.com",
        "nombre-admin": "Juan Pérez",
        "username": "juan.norte",
        "password": CLAVE_VALIDA,
    }
    # Los kwargs usan guion bajo (nombre_admin); el CLI usa guion.
    for clave, valor in ajustes.items():
        argumentos[clave.replace("_", "-")] = valor
    linea = ["crear-cuenta"]
    for clave, valor in argumentos.items():
        linea += [f"--{clave}", valor]
    return runner.invoke(app.cli, linea)


def test_crear_cuenta_exitosa_con_admin_vinculado(app, runner):
    """Crea la cuenta y su ADMIN con hash seguro; la cuenta nace limpia."""
    resultado = _invocar_crear_cuenta(app, runner)
    assert resultado.exit_code == 0, resultado.output
    assert "Inmobiliaria Norte" in resultado.output
    with app.app_context():
        cuenta = Cuenta.query.filter_by(nombre="Inmobiliaria Norte").first()
        assert cuenta is not None
        assert cuenta.activo is True
        usuario = Usuario.query.filter_by(username="juan.norte").first()
        assert usuario is not None
        assert usuario.rol == "ADMIN"
        assert usuario.activo is True
        assert usuario.cuenta_id == cuenta.id
        assert usuario.email == "admin@norte.com"
        assert usuario.nombre == "Juan Pérez"
        # Hash seguro: verifica pero nunca guarda el texto plano.
        assert usuario.password_hash != CLAVE_VALIDA
        assert check_password_hash(usuario.password_hash, CLAVE_VALIDA)
        # Cuenta limpia: 0 propiedades, 0 contratos, 0 pagos.
        assert Propiedad.query.filter_by(cuenta_id=cuenta.id).count() == 0
        assert Contrato.query.filter_by(cuenta_id=cuenta.id).count() == 0
        assert Pago.query.filter_by(cuenta_id=cuenta.id).count() == 0


def test_crear_cuenta_email_duplicado_no_deja_huerfana(app, runner):
    """Email en uso: se rechaza y no persiste la cuenta huérfana."""
    with app.app_context():
        existente, _admin = cuenta_service.crear_cuenta_con_admin(
            nombre="Cuenta Existente",
            email="admin@norte.com",
            nombre_admin="Ana Existente",
            username="ana.existente",
            password=CLAVE_VALIDA,
        )
        existente_id = existente.id
        cuentas_previas = Cuenta.query.count()
    resultado = _invocar_crear_cuenta(app, runner, nombre="Inmobiliaria Sur")
    assert resultado.exit_code != 0
    assert "correo" in resultado.output.lower()
    with app.app_context():
        assert Cuenta.query.count() == cuentas_previas
        assert Cuenta.query.filter_by(nombre="Inmobiliaria Sur").first() is None
        assert db.session.get(Cuenta, existente_id) is not None


def test_crear_cuenta_username_duplicado_no_deja_huerfana(app, runner):
    """Username en uso: se rechaza y no persiste la cuenta huérfana."""
    with app.app_context():
        cuenta_service.crear_cuenta_con_admin(
            nombre="Cuenta Existente",
            email="otro@example.com",
            nombre_admin="Ana Existente",
            username="juan.norte",
            password=CLAVE_VALIDA,
        )
        cuentas_previas = Cuenta.query.count()
    resultado = _invocar_crear_cuenta(app, runner, email="nuevo@example.com")
    assert resultado.exit_code != 0
    assert "usuario" in resultado.output.lower()
    with app.app_context():
        assert Cuenta.query.count() == cuentas_previas


def test_crear_cuenta_clave_corta_se_rechaza(app, runner):
    """Clave menor a 12 caracteres: se rechaza sin persistir nada."""
    with app.app_context():
        cuentas_previas = Cuenta.query.count()
    resultado = _invocar_crear_cuenta(app, runner, password="corta123")
    assert resultado.exit_code != 0
    assert "12 caracteres" in resultado.output
    with app.app_context():
        assert Cuenta.query.count() == cuentas_previas
        assert Usuario.query.filter_by(username="juan.norte").first() is None


def test_crear_cuenta_email_invalido_se_rechaza(app, runner):
    """Email con formato inválido: se rechaza sin persistir nada."""
    resultado = _invocar_crear_cuenta(app, runner, email="no-es-un-email")
    assert resultado.exit_code != 0
    assert "correo" in resultado.output.lower()


def test_crear_cuenta_argumentos_faltantes_falla(app, runner):
    """Sin --password (opción requerida) Click aborta con error de uso."""
    resultado = runner.invoke(
        runner.app.cli,
        [
            "crear-cuenta",
            "--nombre",
            "Inmobiliaria Norte",
            "--email",
            "admin@norte.com",
            "--nombre-admin",
            "Juan Pérez",
            "--username",
            "juan.norte",
        ],
    )
    assert resultado.exit_code != 0
    assert "password" in resultado.output.lower()


def test_crear_cuenta_admin_aislado_de_otros_tenants(app, runner):
    """Cada admin solo pertenece y ve su cuenta: sin visibilidad cruzada."""
    assert _invocar_crear_cuenta(app, runner).exit_code == 0
    assert _invocar_crear_cuenta(
        app,
        runner,
        nombre="Inmobiliaria Sur",
        email="admin@sur.com",
        nombre_admin="María Sur",
        username="maria.sur",
    ).exit_code == 0
    with app.app_context():
        norte = Cuenta.query.filter_by(nombre="Inmobiliaria Norte").first()
        sur = Cuenta.query.filter_by(nombre="Inmobiliaria Sur").first()
        assert norte.id != sur.id
        admin_norte = Usuario.query.filter_by(username="juan.norte").first()
        admin_sur = Usuario.query.filter_by(username="maria.sur").first()
        assert admin_norte.cuenta_id == norte.id
        assert admin_sur.cuenta_id == sur.id
        # Cada tenant lista solo sus usuarios.
        correos_norte = {u.email for u in auth_service.listar_usuarios(cuenta_id=norte.id)}
        correos_sur = {u.email for u in auth_service.listar_usuarios(cuenta_id=sur.id)}
        assert correos_norte == {"admin@norte.com"}
        assert correos_sur == {"admin@sur.com"}
        # El JWT del admin norte porta su cuenta_id (alcance de sesión).
        autenticado = auth_service.autenticar_usuario("juan.norte", CLAVE_VALIDA)
        assert autenticado.cuenta_id == norte.id


def test_servicio_crear_cuenta_con_admin_retorna_tupla(db_session):
    """El servicio retorna (cuenta, usuario) con ADMIN activo."""
    cuenta, usuario = cuenta_service.crear_cuenta_con_admin(
        nombre="Inmobiliaria Servicio",
        email="servicio@example.com",
        nombre_admin="Ada Servicio",
        username="ada.servicio",
        password=CLAVE_VALIDA,
    )
    assert cuenta.id is not None
    assert usuario.rol == "ADMIN"
    assert usuario.cuenta_id == cuenta.id


def test_servicio_crear_cuenta_con_admin_valida_entradas(db_session):
    """El servicio rechaza nombre vacío y clave corta con ValueError."""
    cuentas_previas = db_session.query(Cuenta).count()
    with pytest.raises(ValueError, match="organización"):
        cuenta_service.crear_cuenta_con_admin(
            nombre="  ",
            email="valido@example.com",
            nombre_admin="Ada",
            username="ada",
            password=CLAVE_VALIDA,
        )
    with pytest.raises(ValueError, match="12 caracteres"):
        cuenta_service.crear_cuenta_con_admin(
            nombre="Cuenta X",
            email="valido@example.com",
            nombre_admin="Ada",
            username="ada",
            password="corta",
        )
    assert db_session.query(Cuenta).count() == cuentas_previas
