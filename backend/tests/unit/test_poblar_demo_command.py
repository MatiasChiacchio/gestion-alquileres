"""Comando `flask poblar-demo`: tenant obligatorio y demo acotada por cuenta."""
from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.models.usuario import Usuario
from app.services import auth_service, demo_service


def _crear_cuenta(nombre):
    """Crea y persiste una cuenta de prueba."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db.session.add(cuenta)
    db.session.commit()
    return cuenta


def _crear_admin(cuenta_id, email, username=None):
    """Crea un ADMIN dentro de la cuenta indicada."""
    return auth_service.registrar_usuario(
        username=username or email,
        password="clave-demo-123456",
        nombre="Admin Demo",
        email=email,
        rol="ADMIN",
        cuenta_id=cuenta_id,
    )


def test_poblar_demo_sin_tenant_exige_indicarlo(app, runner):
    """Sin --cuenta-id/--cuenta/--email se rechaza (fail-closed)."""
    resultado = runner.invoke(app.cli, ["poblar-demo", "--yes"])
    assert resultado.exit_code != 0
    assert "tenant" in resultado.output.lower()


def test_poblar_demo_email_inexistente_falla(app, runner):
    """Un email sin usuario asociado informa el error sin traza."""
    resultado = runner.invoke(
        app.cli, ["poblar-demo", "--email", "nadie@example.com", "--yes"]
    )
    assert resultado.exit_code != 0
    assert "No existe usuario" in resultado.output


def test_poblar_demo_cuenta_inexistente_falla(app, runner):
    """Un nombre de cuenta desconocido sugiere crearla."""
    resultado = runner.invoke(
        app.cli, ["poblar-demo", "--cuenta", "Cuenta Fantasma Xyz", "--yes"]
    )
    assert resultado.exit_code != 0
    assert "No existe la cuenta" in resultado.output


def test_poblar_demo_acotada_a_la_cuenta(app, runner):
    """Todo lo creado pertenece al tenant indicado; la otra cuenta intacta."""
    with app.app_context():
        demo = _crear_cuenta("Inmobiliaria Demo")
        otra = _crear_cuenta("Otra Inmobiliaria")
        demo_id, otra_id = demo.id, otra.id
    resultado = runner.invoke(
        app.cli, ["poblar-demo", "--cuenta-id", str(demo_id), "--yes"]
    )
    assert resultado.exit_code == 0, resultado.output
    assert f"cuenta id={demo_id}" in resultado.output
    with app.app_context():
        for modelo in (Propietario, Propiedad, Inquilino, Contrato, Pago):
            creados = modelo.query.filter_by(cuenta_id=demo_id).all()
            assert creados, f"sin {modelo.__tablename__} demo"
            ajenos = modelo.query.filter(
                modelo.cuenta_id != demo_id, modelo.cuenta_id == otra_id
            ).all()
            assert ajenos == []
        # La tercera propiedad queda disponible como stock demo.
        disponible = Propiedad.query.filter_by(
            cuenta_id=demo_id, direccion="Av. Gutnisky 2100, Local 4 (Demo)"
        ).first()
        assert disponible is not None
        assert disponible.estado == "disponible"
        # Los contratos demo quedaron activos con sus pagos del mes anterior.
        assert Contrato.query.filter_by(cuenta_id=demo_id, estado="activo").count() == 2


def test_poblar_demo_idempotente(app, runner):
    """Re-ejecutar no duplica: mismos totales y mismos ids."""
    with app.app_context():
        demo = _crear_cuenta("Inmobiliaria Demo")
        demo_id = demo.id
    assert runner.invoke(app.cli, ["poblar-demo", "--cuenta-id", str(demo_id), "--yes"]).exit_code == 0
    with app.app_context():
        totales_primera = {
            "propiedades": Propiedad.query.filter_by(cuenta_id=demo_id).count(),
            "inquilinos": Inquilino.query.filter_by(cuenta_id=demo_id).count(),
            "contratos": Contrato.query.filter_by(cuenta_id=demo_id).count(),
            "pagos": Pago.query.filter_by(cuenta_id=demo_id).count(),
            "ids_pagos": sorted(p.id for p in Pago.query.filter_by(cuenta_id=demo_id).all()),
        }
    resultado = runner.invoke(app.cli, ["poblar-demo", "--cuenta-id", str(demo_id), "--yes"])
    assert resultado.exit_code == 0, resultado.output
    with app.app_context():
        assert Propiedad.query.filter_by(cuenta_id=demo_id).count() == totales_primera["propiedades"]
        assert Inquilino.query.filter_by(cuenta_id=demo_id).count() == totales_primera["inquilinos"]
        assert Contrato.query.filter_by(cuenta_id=demo_id).count() == totales_primera["contratos"]
        assert Pago.query.filter_by(cuenta_id=demo_id).count() == totales_primera["pagos"]
        assert sorted(p.id for p in Pago.query.filter_by(cuenta_id=demo_id).all()) == totales_primera["ids_pagos"]


def test_poblar_demo_por_email_y_nombre_parcial(app, runner):
    """--email resuelve la cuenta del usuario; --cuenta acepta parcial ('demo')."""
    with app.app_context():
        demo = _crear_cuenta("Inmobiliaria Demo")
        _crear_admin(demo.id, "demo.titular@example.com")
        demo_id = demo.id
    assert runner.invoke(
        app.cli, ["poblar-demo", "--email", "demo.titular@example.com", "--yes"]
    ).exit_code == 0
    with app.app_context():
        assert Propiedad.query.filter_by(cuenta_id=demo_id).count() == 3
    assert runner.invoke(app.cli, ["poblar-demo", "--cuenta", "demo", "--yes"]).exit_code == 0


def test_usuarios_aislados_por_tenant(db_session):
    """Cada ADMIN solo lista su cuenta: nadie ve usuarios ajenos."""
    cuenta_a = Cuenta(nombre="Cuenta A", activo=True)
    cuenta_b = Cuenta(nombre="Cuenta B", activo=True)
    db_session.add_all([cuenta_a, cuenta_b])
    db_session.commit()
    _crear_admin(cuenta_a.id, "titular.a@example.com", "titular_a")
    _crear_admin(cuenta_b.id, "matiasdanielchiacchio@gmail.com", "matias_demo")
    usuarios_a = auth_service.listar_usuarios(cuenta_id=cuenta_a.id)
    usuarios_b = auth_service.listar_usuarios(cuenta_id=cuenta_b.id)
    correos_a = {u.email for u in usuarios_a}
    correos_b = {u.email for u in usuarios_b}
    assert "titular.a@example.com" in correos_a
    assert "matiasdanielchiacchio@gmail.com" not in correos_a
    assert "matiasdanielchiacchio@gmail.com" in correos_b
    assert "titular.a@example.com" not in correos_b
    assert Usuario.query.filter_by(cuenta_id=cuenta_a.id).count() == 1
    assert Usuario.query.filter_by(cuenta_id=cuenta_b.id).count() == 1


def test_resolver_cuenta_demo_sin_datos_rechaza(db_session):
    """El resolver exige tenant explícito (sin fallback a cuenta 1)."""
    import pytest

    with pytest.raises(ValueError, match="tenant"):
        demo_service.resolver_cuenta_demo()
