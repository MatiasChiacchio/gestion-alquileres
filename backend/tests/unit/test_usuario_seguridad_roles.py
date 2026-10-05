"""Pruebas de seguridad de roles: anti-autoedición y último ADMIN activo."""
import pytest

from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services import auth_service


def _crear_cuenta(db_session, nombre="Cuenta Roles"):
    """Crea y persiste una cuenta de prueba."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.commit()
    return cuenta


def _crear_usuario(db_session, cuenta_id, username, rol="OPERADOR", activo=True):
    """Crea y persiste un usuario de la cuenta con el rol indicado."""
    usuario = Usuario(
        cuenta_id=cuenta_id,
        username=username,
        password_hash="hash",
        nombre=username,
        email=f"{username}@test.com",
        rol=rol,
        activo=activo,
    )
    db_session.add(usuario)
    db_session.commit()
    return usuario


def test_no_permite_cambiar_propio_rol(db_session):
    """El actor no puede cambiarse el rol a sí mismo (anti-bloqueo)."""
    cuenta = _crear_cuenta(db_session)
    admin = _crear_usuario(db_session, cuenta.id, "admin1", rol="ADMIN")

    with pytest.raises(ValueError, match="No podés modificar tu propio rol"):
        auth_service.cambiar_rol_usuario(admin.id, admin.id, "OPERADOR", cuenta_id=cuenta.id)

    db_session.refresh(admin)
    assert admin.rol == "ADMIN"


def test_no_degrada_unico_admin_activo(db_session):
    """Degradar al único ADMIN activo se rechaza aunque el actor sea otro."""
    cuenta = _crear_cuenta(db_session)
    unico = _crear_usuario(db_session, cuenta.id, "unico", rol="ADMIN")
    operador = _crear_usuario(db_session, cuenta.id, "operador", rol="OPERADOR")

    with pytest.raises(ValueError, match="nico administrador activo"):
        auth_service.cambiar_rol_usuario(
            operador.id, unico.id, "OPERADOR", cuenta_id=cuenta.id
        )

    db_session.refresh(unico)
    assert unico.rol == "ADMIN"


def test_permite_cambiar_rol_otro_usuario_con_mas_admins(db_session):
    """Con dos ADMIN activos, uno puede degradar al otro sin romper la garantía."""
    cuenta = _crear_cuenta(db_session)
    actor = _crear_usuario(db_session, cuenta.id, "admin_actor", rol="ADMIN")
    objetivo = _crear_usuario(db_session, cuenta.id, "admin_objetivo", rol="ADMIN")

    resultado = auth_service.cambiar_rol_usuario(
        actor.id, objetivo.id, "OPERADOR", cuenta_id=cuenta.id
    )

    assert resultado.rol == "OPERADOR"
    db_session.refresh(actor)
    assert actor.rol == "ADMIN"


def test_reenviar_mismo_rol_propio_es_inofensivo(db_session):
    """Reenviar el rol actual propio no es un cambio: se acepta sin mutar nada."""
    cuenta = _crear_cuenta(db_session)
    admin = _crear_usuario(db_session, cuenta.id, "admin2", rol="ADMIN")

    resultado = auth_service.cambiar_rol_usuario(
        admin.id, admin.id, "ADMIN", cuenta_id=cuenta.id
    )

    assert resultado.rol == "ADMIN"


def test_no_permite_autodesactivacion(db_session):
    """El actor no puede desactivar su propia cuenta."""
    cuenta = _crear_cuenta(db_session)
    admin = _crear_usuario(db_session, cuenta.id, "admin3", rol="ADMIN")

    with pytest.raises(ValueError, match="No puede desactivar su propia cuenta"):
        auth_service.cambiar_estado_usuario(admin.id, admin.id, False, cuenta_id=cuenta.id)


def test_no_desactiva_unico_admin_activo(db_session):
    """Desactivar al único ADMIN activo se rechaza aunque el actor sea otro."""
    cuenta = _crear_cuenta(db_session)
    unico = _crear_usuario(db_session, cuenta.id, "unico2", rol="ADMIN")
    operador = _crear_usuario(db_session, cuenta.id, "operador2", rol="OPERADOR")

    with pytest.raises(ValueError, match="nico administrador activo"):
        auth_service.cambiar_estado_usuario(
            operador.id, unico.id, False, cuenta_id=cuenta.id
        )

    db_session.refresh(unico)
    assert unico.activo is True
