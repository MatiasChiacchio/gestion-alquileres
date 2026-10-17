"""Aislamiento multi-tenant fail-closed: sin cuenta_id se rechaza.

Reglas: todo listado/obtención JWT-protegido y toda alta exigen cuenta
de sesión resuelta; `obtener_pago_por_id` conserva la excepción del
recibo público por token y `procesar_vencimientos` la del cron. Las
alertas y los ajustes pendientes también son fail-closed, y un JWT cuyo
`cuenta_id` no coincide con la cuenta persistida del usuario se rechaza.
"""
from datetime import datetime, timedelta

import jwt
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


def test_alertas_y_ajustes_sin_cuenta_rechazan(db_session):
    """Alertas y ajustes pendientes sin tenant lanzan ValueError (fail-closed)."""
    from app.services import ajuste_service, alerta_service

    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        alerta_service.obtener_alertas(cuenta_id=None)
    with pytest.raises(ValueError, match="Cuenta de sesión no resuelta"):
        ajuste_service.contratos_con_ajuste_pendiente(cuenta_id=None)


def test_token_con_cuenta_distinta_se_rechaza(app, client, db_session):
    """Un JWT con cuenta_id distinto a la persistida no accede a datos (401/400).

    Simula un usuario reasignado de tenant: el token viejo no debe seguir
    habilitando el acceso cross-tenant.
    """
    from werkzeug.security import generate_password_hash

    from app.models.cuenta import Cuenta
    from app.models.usuario import Usuario

    cuenta_real = Cuenta(nombre="Cuenta Token Real", activo=True)
    cuenta_ajena = Cuenta(nombre="Cuenta Token Ajena", activo=True)
    db_session.add_all([cuenta_real, cuenta_ajena])
    db_session.flush()
    usuario = Usuario(
        cuenta_id=cuenta_real.id,
        username="token_mismatch",
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Mismatch",
        rol="ADMIN",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.commit()
    token = jwt.encode(
        {
            "sub": str(usuario.id),
            "username": usuario.username,
            "cuenta_id": cuenta_ajena.id,
            "token_version": usuario.token_version or 1,
            "exp": datetime.utcnow() + timedelta(minutes=15),
        },
        app.config["SECRET_KEY"],
        algorithm="HS256",
    )
    cabecera = {"Authorization": f"Bearer {token}"}
    propiedades = client.get("/api/propiedades/", headers=cabecera)
    alertas = client.get("/api/alertas/", headers=cabecera)
    assert propiedades.status_code == 400
    assert alertas.status_code == 400
    assert "data" not in propiedades.get_json()
