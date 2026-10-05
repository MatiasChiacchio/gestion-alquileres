"""CRUD de Propietarios: altas, validación, unicidad por cuenta y borrado 409."""
import pytest

from app import db
from app.models.cuenta import Cuenta
from app.services import propietario_service, propiedad_service


def _cuenta(db_session, nombre="Cuenta Prop"):
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.commit()
    return cuenta


def test_crear_y_obtener_propietario(db_session):
    """Alta válida persiste y se recupera por id en la misma cuenta."""
    cuenta = _cuenta(db_session)
    creado = propietario_service.crear_propietario(
        {"nombre_completo": "Ana Pérez", "dni_cuit": "27123456789",
         "email": "ana@mail.com", "telefono": "370-1234567"},
        cuenta_id=cuenta.id,
    )
    assert creado.id is not None
    assert creado.cuenta_id == cuenta.id
    obtenido = propietario_service.obtener_propietario_por_id(
        creado.id, cuenta_id=cuenta.id
    )
    assert obtenido.nombre_completo == "Ana Pérez"
    assert obtenido.to_dict()["dni_cuit"] == "27123456789"


def test_crear_sin_nombre_rechaza(db_session):
    """El nombre completo es obligatorio."""
    cuenta = _cuenta(db_session)
    with pytest.raises(ValueError, match="nombre completo"):
        propietario_service.crear_propietario({"dni_cuit": "12345678"}, cuenta_id=cuenta.id)


def test_email_invalido_rechaza(db_session):
    """Email con formato inválido se rechaza."""
    cuenta = _cuenta(db_session)
    with pytest.raises(ValueError, match="email"):
        propietario_service.crear_propietario(
            {"nombre_completo": "X", "email": "no-es-mail"}, cuenta_id=cuenta.id
        )


def test_dni_unico_por_cuenta_permitido_en_otra(db_session):
    """Mismo documento en otra cuenta no colisiona; en la misma sí."""
    cuenta_a = _cuenta(db_session, "Cuenta A")
    cuenta_b = Cuenta(nombre="Cuenta B", activo=True)
    db_session.add(cuenta_b)
    db_session.commit()
    propietario_service.crear_propietario(
        {"nombre_completo": "Hijo Uno", "dni_cuit": "30123456"}, cuenta_id=cuenta_a.id
    )
    # Otra cuenta: permitido.
    otro = propietario_service.crear_propietario(
        {"nombre_completo": "Hijo Uno B", "dni_cuit": "30123456"}, cuenta_id=cuenta_b.id
    )
    assert otro.id is not None
    # Misma cuenta: bloqueado.
    with pytest.raises(ValueError, match="Ya existe un propietario"):
        propietario_service.crear_propietario(
            {"nombre_completo": "Duplicado", "dni_cuit": "30123456"}, cuenta_id=cuenta_a.id
        )


def test_actualizar_sin_campos_rechaza(db_session):
    """Actualizar sin campos válidos lanza ValueError."""
    cuenta = _cuenta(db_session)
    creado = propietario_service.crear_propietario(
        {"nombre_completo": "Original"}, cuenta_id=cuenta.id
    )
    with pytest.raises(ValueError, match="No hay campos"):
        propietario_service.actualizar_propietario(creado.id, {}, cuenta_id=cuenta.id)


def test_eliminar_sin_propiedades_ok_y_con_propiedades_409(db_session):
    """Sin inmuebles se elimina; con inmuebles se bloquea (ruta mapea a 409)."""
    cuenta = _cuenta(db_session)
    libre = propietario_service.crear_propietario(
        {"nombre_completo": "Libre"}, cuenta_id=cuenta.id
    )
    resultado = propietario_service.eliminar_propietario(libre.id, cuenta_id=cuenta.id)
    assert resultado == {"eliminado": True}

    ocupado = propietario_service.crear_propietario(
        {"nombre_completo": "Ocupado"}, cuenta_id=cuenta.id
    )
    propiedad_service.crear_propiedad(
        {"provincia": "Formosa", "localidad": "Formosa",
         "direccion": "Calle 1", "precio_base": "100000",
         "propietario_id": ocupado.id},
        cuenta_id=cuenta.id,
    )
    with pytest.raises(ValueError, match="No se puede eliminar"):
        propietario_service.eliminar_propietario(ocupado.id, cuenta_id=cuenta.id)
    db.session.expunge_all()
