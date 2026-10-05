"""Aislamiento multi-tenant de Propietarios (fail-closed) y propiedad.propietario_id."""
import pytest

from app.models.cuenta import Cuenta
from app.services import propietario_service, propiedad_service


def _dos_cuentas(db_session):
    cuenta_a = Cuenta(nombre="Cuenta A", activo=True)
    cuenta_b = Cuenta(nombre="Cuenta B", activo=True)
    db_session.add_all([cuenta_a, cuenta_b])
    db_session.commit()
    return cuenta_a, cuenta_b


def test_listar_obtener_crear_sin_cuenta_rechazan(db_session):
    """Sin cuenta_id todo se rechaza (no hay fallback global)."""
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propietario_service.listar_propietarios(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propietario_service.obtener_propietario_por_id(1, cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propietario_service.crear_propietario({"nombre_completo": "X"}, cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propietario_service.obtener_resumen_mensual_propietario(1, 9, 2026, cuenta_id=None)


def test_propietario_ajeno_invisible(db_session):
    """Un propietario de otra cuenta responde 404 (no encontrado)."""
    cuenta_a, cuenta_b = _dos_cuentas(db_session)
    creado = propietario_service.crear_propietario(
        {"nombre_completo": "Hijo A"}, cuenta_id=cuenta_a.id
    )
    with pytest.raises(ValueError, match="no encontrado"):
        propietario_service.obtener_propietario_por_id(creado.id, cuenta_id=cuenta_b.id)
    with pytest.raises(ValueError, match="no encontrado"):
        propietario_service.obtener_resumen_mensual_propietario(
            creado.id, 9, 2026, cuenta_id=cuenta_b.id
        )


def test_propiedad_con_propietario_otra_cuenta_rechaza(db_session):
    """No se puede vincular un propietario de otro tenant."""
    cuenta_a, cuenta_b = _dos_cuentas(db_session)
    ajeno = propietario_service.crear_propietario(
        {"nombre_completo": "Ajeno"}, cuenta_id=cuenta_b.id
    )
    with pytest.raises(ValueError, match="no encontrado en su cuenta"):
        propiedad_service.crear_propiedad(
            {"provincia": "F", "localidad": "F", "direccion": "Calle X",
             "precio_base": "50000", "propietario_id": ajeno.id},
            cuenta_id=cuenta_a.id,
        )


def test_propiedades_legacy_null_compatibles(db_session):
    """Las propiedades sin propietario (NULL) siguen operativas."""
    cuenta_a, _ = _dos_cuentas(db_session)
    propiedad = propiedad_service.crear_propiedad(
        {"provincia": "F", "localidad": "F", "direccion": "Calle Legacy",
         "precio_base": "50000"},
        cuenta_id=cuenta_a.id,
    )
    assert propiedad.propietario_id is None
    assert propiedad.to_dict()["propietario_id"] is None
    assert propiedad.to_dict()["propietario_nombre"] is None
    # Asignación posterior del mismo tenant: OK.
    propio = propietario_service.crear_propietario(
        {"nombre_completo": "Dueño"}, cuenta_id=cuenta_a.id
    )
    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"propietario_id": propio.id}, cuenta_id=cuenta_a.id
    )
    assert actualizada.propietario_id == propio.id
    # Desasignación: OK (vuelve a NULL).
    liberada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"propietario_id": None}, cuenta_id=cuenta_a.id
    )
    assert liberada.propietario_id is None
