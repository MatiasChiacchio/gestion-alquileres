"""Pruebas del comando CLI eliminar-cuenta (confirmación y errores)."""
from app import db
from app.models.cuenta import Cuenta


def _crear_cuenta(nombre="Cuenta CLI"):
    """Crea y persiste una cuenta de prueba."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db.session.add(cuenta)
    db.session.commit()
    return cuenta


def test_cli_eliminar_cuenta_con_force(app, runner):
    """Con --force borra sin preguntar e informa id y nombre."""
    with app.app_context():
        cuenta = _crear_cuenta("Borrar CLI")
        identificador = cuenta.id
    resultado = runner.invoke(app.cli, ["eliminar-cuenta", "--id", str(identificador), "--force"])
    assert resultado.exit_code == 0, resultado.output
    assert str(identificador) in resultado.output
    assert "Borrar CLI" in resultado.output
    with app.app_context():
        assert db.session.get(Cuenta, identificador) is None


def test_cli_eliminar_cuenta_principal_bloqueada(app, runner):
    """La cuenta id=1 se rechaza con mensaje claro."""
    resultado = runner.invoke(app.cli, ["eliminar-cuenta", "--id", "1", "--force"])
    assert resultado.exit_code != 0
    assert "cuenta principal" in resultado.output
    with app.app_context():
        assert db.session.get(Cuenta, 1) is not None


def test_cli_eliminar_cuenta_inexistente(app, runner):
    """Id sin cuenta asociada informa el error sin traza."""
    resultado = runner.invoke(app.cli, ["eliminar-cuenta", "--id", "9999", "--force"])
    assert resultado.exit_code != 0
    assert "No existe la cuenta solicitada" in resultado.output


def test_cli_eliminar_cuenta_aborta_sin_confirmacion(app, runner):
    """Responder 'n' cancela el borrado y conserva la cuenta."""
    with app.app_context():
        cuenta = _crear_cuenta("No borrar")
        identificador = cuenta.id
    resultado = runner.invoke(
        app.cli, ["eliminar-cuenta", "--id", str(identificador)], input="n\n"
    )
    assert resultado.exit_code != 0
    assert "Aborted" in resultado.output
    with app.app_context():
        assert db.session.get(Cuenta, identificador) is not None


def test_cli_eliminar_cuenta_confirma_interactivo(app, runner):
    """Responder 'y' confirma el borrado interactivo."""
    with app.app_context():
        cuenta = _crear_cuenta("Borrar interactivo")
        identificador = cuenta.id
    resultado = runner.invoke(
        app.cli, ["eliminar-cuenta", "--id", str(identificador)], input="y\n"
    )
    assert resultado.exit_code == 0, resultado.output
    assert "eliminada con éxito" in resultado.output
    with app.app_context():
        assert db.session.get(Cuenta, identificador) is None
