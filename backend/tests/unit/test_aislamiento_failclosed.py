"""Aislamiento multi-tenant fail-closed: sin cuenta_id se rechaza.

Reglas: todo listado/obtención JWT-protegido y toda alta exigen cuenta
de sesión resuelta; `obtener_pago_por_id` conserva la excepción del
recibo público por token y `procesar_vencimientos` la del cron.
"""
import pytest

from app.services import (
    auth_service,
    contrato_service,
    inquilino_service,
    pago_service,
    propiedad_service,
)


def test_listados_sin_cuenta_rechazan(db_session):
    """Listar sin tenant lanza ValueError (no devuelve datos globales)."""
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propiedad_service.listar_propiedades(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        inquilino_service.listar_inquilinos(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        contrato_service.listar_contratos(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        pago_service.listar_pagos(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        pago_service.listar_cobros_pendientes("2026-09", cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        auth_service.listar_usuarios(cuenta_id=None)


def test_obtenciones_sin_cuenta_rechazan(db_session):
    """GET por id sin tenant lanza ValueError (no 200 cross-tenant)."""
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propiedad_service.obtener_propiedad_por_id(1, cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        inquilino_service.obtener_inquilino_por_id(1, cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        contrato_service.obtener_contrato_por_id(1, cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        pago_service.obtener_estado_saldo(1, "2026-09", cuenta_id=None)


def test_resolver_sin_cuenta_rechaza_sin_fallback(db_session):
    """Las altas sin tenant no caen a cuenta 1: lanzan ValueError."""
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propiedad_service._resolver_cuenta_creacion(None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        inquilino_service._resolver_cuenta_creacion(None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        contrato_service._resolver_cuenta_creacion(None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        pago_service._resolver_cuenta_creacion(None)


def test_crear_sin_cuenta_rechaza(db_session):
    """Crear sin tenant se bloquea antes de persistir."""
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        propiedad_service.crear_propiedad(
            {"provincia": "X", "localidad": "Y", "direccion": "Z", "precio_base": "100"},
            cuenta_id=None,
        )
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        inquilino_service.crear_inquilino(
            {"nombre": "A", "apellido": "B", "dni": "123"},
            cuenta_id=None,
        )
