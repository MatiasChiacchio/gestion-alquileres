"""Pruebas de Fase 2: borrado lógico, inmutabilidad contable y auditoría."""
from datetime import date
from decimal import Decimal

import pytest

from app.models.cuenta import Cuenta
from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import (
    auth_service,
    contrato_service,
    inquilino_service,
    pago_service,
    propiedad_service,
    propietario_service,
)


def _entorno_completo(db_session, sufijo="1", deposito=None):
    cuenta = Cuenta(nombre=f"Cuenta F2 {sufijo}", activo=True)
    db_session.add(cuenta)
    db_session.commit()
    admin = auth_service.registrar_usuario(
        username=f"f2_admin_{sufijo}",
        password="clave-admin-123456",
        nombre="Admin F2",
        email=f"f2.admin.{sufijo}@example.com",
        rol="ADMIN",
        cuenta_id=cuenta.id,
    )
    operador = auth_service.registrar_usuario(
        username=f"f2_op_{sufijo}",
        password="clave-operador-123",
        nombre="Operador F2",
        email=f"f2.op.{sufijo}@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta.id,
    )
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": f"Prop {sufijo}", "dni_cuit": f"203000000{sufijo}"},
        cuenta_id=cuenta.id,
    )
    propiedad = propiedad_service.crear_propiedad(
        {
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": f"Av Auditoria {sufijo}",
            "tipo": "Casa",
            "precio_base": Decimal("100000.00"),
            "propietario_id": propietario.id,
        },
        cuenta_id=cuenta.id,
    )
    inquilino = inquilino_service.crear_inquilino(
        {"nombre": "Inq", "apellido": f"F2_{sufijo}", "dni": f"4400000{sufijo}"},
        cuenta_id=cuenta.id,
    )
    contrato = contrato_service.crear_contrato(
        propiedad.id,
        inquilino.id,
        date(2026, 9, 1),
        date(2027, 9, 1),
        Decimal("100000.00"),
        dia_pago=10,
        porcentaje_mora_diaria="1.00",
        cuenta_id=cuenta.id,
        deposito_monto=deposito,
    )
    return {
        "cuenta": cuenta,
        "admin": admin,
        "operador": operador,
        "propietario": propietario,
        "propiedad": propiedad,
        "inquilino": inquilino,
        "contrato": contrato,
        "hdr_admin": {"Authorization": f"Bearer {auth_service.generar_token(admin)}"},
        "hdr_op": {"Authorization": f"Bearer {auth_service.generar_token(operador)}"},
    }


def test_anulacion_logica_pago_conserva_fila_revoca_recibo_y_audita(app, client, db_session):
    """DELETE / POST anular deja estado=ANULADO, revoca enlace 404 y libera el saldo."""
    env = _entorno_completo(db_session, "anula")
    pago = pago_service.registrar_pago(
        env["contrato"].id, "100000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=env["cuenta"].id, usuario_id=env["admin"].id,
    )
    tok_resp = client.get(f"/api/pagos/{pago.id}/recibo-token", headers=env["hdr_admin"])
    assert tok_resp.status_code == 200
    token_recibo = tok_resp.get_json()["data"]["token"]

    # Anular con motivo
    resp_del = client.delete(
        f"/api/pagos/{pago.id}",
        headers=env["hdr_admin"],
        json={"motivo": "Error en importe cargado"},
    )
    assert resp_del.status_code == 200
    cuerpo = resp_del.get_json()["data"]
    assert cuerpo["eliminado"] is True
    assert cuerpo["anulado"] is True
    assert cuerpo["pago"]["estado"] == "ANULADO"
    assert cuerpo["pago"]["motivo_anulacion"] == "Error en importe cargado"
    assert cuerpo["pago"]["anulado_por_id"] == env["admin"].id

    # Fila sigue en BD pero excluida de listados y saldos; visible con incluir_anulados=true
    db_session.expire_all()
    assert db_session.get(Pago, pago.id) is not None
    assert client.get("/api/pagos/", headers=env["hdr_admin"]).get_json()["data"] == []
    con_anulados = client.get("/api/pagos/?incluir_anulados=true", headers=env["hdr_admin"]).get_json()["data"]
    assert len(con_anulados) == 1
    assert con_anulados[0]["estado"] == "ANULADO"

    # Recibo público revocado -> 404
    assert client.get(f"/api/pagos/{pago.id}/recibo?token={token_recibo}").status_code == 404

    # Saldo volvió a estar pendiente y la rendición de propietario ya no lo suma
    saldo = pago_service.obtener_estado_saldo(
        env["contrato"].id, "2026-09", cuenta_id=env["cuenta"].id, fecha_liquidacion=date(2026, 9, 6)
    )
    assert saldo["saldo_capital_pendiente"] == 100000.00
    resumen = propietario_service.obtener_resumen_mensual_propietario(
        env["propietario"].id, 9, 2026, cuenta_id=env["cuenta"].id
    )
    assert resumen["totales"]["total_recaudado"] == 0.0

    # Doble anulación -> 409
    assert client.post(f"/api/pagos/{pago.id}/anular", headers=env["hdr_admin"], json={}).status_code == 409

    # Evento en auditoría
    resp_aud = client.get("/api/auditoria/?entidad=pago&accion=ANULAR", headers=env["hdr_admin"])
    assert resp_aud.status_code == 200
    eventos = resp_aud.get_json()["data"]
    assert len(eventos) == 1
    assert eventos[0]["detalle"]["motivo"] == "Error en importe cargado"


def test_anulacion_deposito_liquidado_bloqueada_409(app, client, db_session):
    """Un cobro de depósito ya DEVUELTO/RETENIDO no puede anularse (409)."""
    env = _entorno_completo(db_session, "dep", deposito="100000.00")
    pago = pago_service.registrar_cobro_deposito(
        env["contrato"].id, "100000", date(2026, 9, 2), "transferencia", cuenta_id=env["cuenta"].id
    )
    pago_service.actualizar_estado_deposito(env["contrato"].id, "DEVUELTO", cuenta_id=env["cuenta"].id)

    resp = client.delete(f"/api/pagos/{pago.id}", headers=env["hdr_admin"])
    assert resp.status_code == 409


def test_inmutabilidad_put_pago_reglas_y_roles(app, client, db_session):
    """PUT /api/pagos/<id>: solo ADMIN, solo medio_pago, rechaza monto/fecha/periodo (409)."""
    env = _entorno_completo(db_session, "put")
    pago = pago_service.registrar_pago(
        env["contrato"].id, "50000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=env["cuenta"].id,
    )

    # OPERADOR rechazado (403)
    assert client.put(
        f"/api/pagos/{pago.id}", headers=env["hdr_op"], json={"medio_pago": "transferencia"}
    ).status_code == 403

    # Intentar alterar monto, fecha o período como ADMIN -> 409
    for payload in (
        {"monto": "60000", "medio_pago": "efectivo"},
        {"fecha_pago": "2026-09-06", "medio_pago": "efectivo"},
        {"periodo": "2026-10", "medio_pago": "efectivo"},
    ):
        resp = client.put(f"/api/pagos/{pago.id}", headers=env["hdr_admin"], json=payload)
        assert resp.status_code == 409

    # Editar solo medio_pago sí funciona y audita
    ok = client.put(
        f"/api/pagos/{pago.id}", headers=env["hdr_admin"], json={"medio_pago": "transferencia"}
    )
    assert ok.status_code == 200
    assert ok.get_json()["data"]["medio_pago"] == "transferencia"

    # Pago MP conciliado no puede editarse ni como ADMIN (409)
    pago_mp = pago_service.registrar_pago(
        env["contrato"].id, "50000", date(2026, 9, 6), "2026-09", "mercadopago",
        cuenta_id=env["cuenta"].id, mp_payment_id="mp-inmutable-1",
    )
    assert client.put(
        f"/api/pagos/{pago_mp.id}", headers=env["hdr_admin"], json={"medio_pago": "efectivo"}
    ).status_code == 409


def test_archivado_logico_y_reactivacion_entidades_maestras(app, client, db_session):
    """Propiedad, Inquilino y Propietario con historial se pueden archivar y reactivar."""
    env = _entorno_completo(db_session, "arch")
    pago_service.registrar_pago(
        env["contrato"].id, "100000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=env["cuenta"].id,
    )

    # Con contrato activo: archivar propiedad/inquilino -> 409
    assert client.patch(f"/api/propiedades/{env['propiedad'].id}/archivar", headers=env["hdr_admin"]).status_code == 409
    assert client.patch(f"/api/inquilinos/{env['inquilino'].id}/archivar", headers=env["hdr_admin"]).status_code == 409

    # Finalizar contrato (ahora tiene historial con pagos: DELETE físico falla 409, pero archivar funciona!)
    contrato_service.finalizar_contrato(env["contrato"].id, cuenta_id=env["cuenta"].id)
    assert client.delete(f"/api/propiedades/{env['propiedad'].id}", headers=env["hdr_admin"]).status_code == 409
    assert client.delete(f"/api/inquilinos/{env['inquilino'].id}", headers=env["hdr_admin"]).status_code == 409

    # OPERADOR no puede archivar (403)
    assert client.patch(f"/api/propiedades/{env['propiedad'].id}/archivar", headers=env["hdr_op"]).status_code == 403

    # Propietario con propiedad activa no puede archivarse todavía (409)
    assert client.patch(f"/api/propietarios/{env['propietario'].id}/archivar", headers=env["hdr_admin"]).status_code == 409

    # Archivar propiedad e inquilino -> 200 y salen de listados por defecto
    assert client.patch(f"/api/propiedades/{env['propiedad'].id}/archivar", headers=env["hdr_admin"]).status_code == 200
    assert client.patch(f"/api/inquilinos/{env['inquilino'].id}/archivar", headers=env["hdr_admin"]).status_code == 200
    assert client.get("/api/propiedades/", headers=env["hdr_admin"]).get_json()["data"] == []
    assert client.get("/api/inquilinos/", headers=env["hdr_admin"]).get_json()["data"] == []
    assert len(client.get("/api/propiedades/?incluir_inactivos=true", headers=env["hdr_admin"]).get_json()["data"]) == 1

    # Ahora propietario no tiene propiedades activas -> puede archivarse aunque la propiedad archivada apunte a él
    assert client.patch(f"/api/propietarios/{env['propietario'].id}/archivar", headers=env["hdr_admin"]).status_code == 200
    assert client.get("/api/propietarios/", headers=env["hdr_admin"]).get_json()["data"] == []

    # No se puede crear contrato nuevo con propiedad o inquilino archivado
    with pytest.raises(ValueError, match="archivada"):
        contrato_service.crear_contrato(
            env["propiedad"].id, env["inquilino"].id,
            date(2026, 10, 1), date(2027, 10, 1), Decimal("100000.00"),
            cuenta_id=env["cuenta"].id,
        )

    # Reactivar todos -> vuelven a listados operativos
    assert client.patch(f"/api/propietarios/{env['propietario'].id}/reactivar", headers=env["hdr_admin"]).status_code == 200
    assert client.patch(f"/api/propiedades/{env['propiedad'].id}/reactivar", headers=env["hdr_admin"]).status_code == 200
    assert client.patch(f"/api/inquilinos/{env['inquilino'].id}/reactivar", headers=env["hdr_admin"]).status_code == 200
    assert len(client.get("/api/propiedades/", headers=env["hdr_admin"]).get_json()["data"]) == 1


def test_eliminar_contrato_respeta_mantenimiento_y_limpia_enlaces_mp(db_session):
    """Borrar un contrato sin pagos no pisa estado 'mantenimiento' ni falla por EnlaceCobroMP."""
    env = _entorno_completo(db_session, "mant")
    contrato_id = env["contrato"].id
    prop_id = env["propiedad"].id
    contrato_service.finalizar_contrato(contrato_id, cuenta_id=env["cuenta"].id)
    propiedad_service.actualizar_propiedad(
        prop_id,
        {"estado": "mantenimiento", "motivo_mantenimiento": "Pintura general"},
        cuenta_id=env["cuenta"].id,
    )
    enlace = EnlaceCobroMercadoPago(
        cuenta_id=env["cuenta"].id,
        contrato_id=contrato_id,
        periodo="2026-09",
        preference_id="pref-huerfano-1",
        init_point="https://mp/init",
        monto_total=Decimal("100000.00"),
        monto_base=Decimal("100000.00"),
        interes_estimado=Decimal("0.00"),
    )
    db_session.add(enlace)
    db_session.commit()

    contrato_service.eliminar_contrato(contrato_id, cuenta_id=env["cuenta"].id)
    db_session.expire_all()
    prop_final = db_session.get(Propiedad, prop_id)
    assert prop_final.estado == "mantenimiento"
    assert prop_final.motivo_mantenimiento == "Pintura general"
    assert EnlaceCobroMercadoPago.query.filter_by(contrato_id=contrato_id).count() == 0


def test_auditoria_aislamiento_multitenant_y_rol(app, client, db_session):
    """GET /api/auditoria/ exige ADMIN y solo expone eventos de su cuenta."""
    env1 = _entorno_completo(db_session, "aud1")
    env2 = _entorno_completo(db_session, "aud2")
    contrato_service.finalizar_contrato(env1["contrato"].id, cuenta_id=env1["cuenta"].id)
    contrato_service.finalizar_contrato(env2["contrato"].id, cuenta_id=env2["cuenta"].id)

    assert client.get("/api/auditoria/", headers=env1["hdr_op"]).status_code == 403
    resp1 = client.get("/api/auditoria/", headers=env1["hdr_admin"])
    assert resp1.status_code == 200
    datos1 = resp1.get_json()
    assert len(datos1["data"]) >= 1
    assert all(ev["cuenta_id"] == env1["cuenta"].id for ev in datos1["data"])
    assert datos1["meta"]["total"] == len(datos1["data"])
