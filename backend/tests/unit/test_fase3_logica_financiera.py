"""Tests de Fase 3: retroactividad IPC/expensas, depósitos mixtos/parciales, renovación, zonas y PDF."""
from datetime import date, datetime
from decimal import Decimal

import pytest
from werkzeug.security import generate_password_hash

from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.models.usuario import Usuario
from app.services import (
    ajuste_service,
    alerta_service,
    auth_service,
    contrato_service,
    pago_service,
    pdf_service,
    propiedad_service,
    propietario_service,
)
from app.utils import fechas


def _entorno_contrato(
    db_session,
    sufijo="f3",
    *,
    inicio=date(2026, 1, 1),
    fin=date(2027, 1, 1),
    canon="100000",
    expensas="20000",
    deposito="150000",
    mora="1.00",
):
    cuenta = Cuenta(nombre=f"Inmobiliaria {sufijo}", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    admin = Usuario(
        cuenta_id=cuenta.id,
        username=f"admin_{sufijo}",
        password_hash=generate_password_hash("clave-segura-1234"),
        nombre=f"Admin {sufijo}",
        email=f"admin_{sufijo}@example.com",
        rol="ADMIN",
        activo=True,
        token_version=1,
    )
    db_session.add(admin)
    propietario = Propietario(
        cuenta_id=cuenta.id,
        nombre_completo=f"Propietario {sufijo}",
        dni_cuit=f"20-300000{abs(hash(sufijo)) % 90 + 10}-9",
        email=f"prop_{sufijo}@example.com",
    )
    db_session.add(propietario)
    db_session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        propietario_id=propietario.id,
        provincia="Formosa",
        localidad="Formosa",
        direccion=f"Av. Libertad {sufijo}",
        tipo="Departamento",
        piso="2",
        numero_depto="A",
        precio_base=Decimal(canon),
        expensas=Decimal(expensas) if expensas is not None else None,
        estado="disponible",
    )
    db_session.add(propiedad)
    inquilino = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Lucía",
        apellido=f"Tester {sufijo}",
        dni=f"9100{abs(hash(sufijo)) % 9000 + 1000}",
        email=f"inq_{sufijo}@example.com",
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = contrato_service.crear_contrato(
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio,
        fecha_fin=fin,
        monto_mensual=canon,
        dia_pago=10,
        porcentaje_mora_diaria=mora,
        cuenta_id=cuenta.id,
        deposito_monto=deposito,
    )
    token = auth_service.generar_token(admin)
    return {
        "cuenta": cuenta,
        "admin": admin,
        "hdr": {"Authorization": f"Bearer {token}"},
        "propietario": propietario,
        "propiedad": propiedad,
        "inquilino": inquilino,
        "contrato": contrato,
    }


def test_historial_ipc_evita_retroactividad_y_preserva_snapshots(client, db_session):
    """Ajustar IPC y subir expensas no reabre meses pasados pagados ni distorsiona meses previos."""
    env = _entorno_contrato(db_session, "hist_ipc")
    contrato = env["contrato"]

    pago_ene = pago_service.registrar_pago(
        contrato.id, "120000", date(2026, 1, 5), "2026-01", "transferencia",
        cuenta_id=env["cuenta"].id, usuario_id=env["admin"].id,
    )
    assert pago_ene.canon_pactado_snapshot == Decimal("100000.00")
    assert pago_ene.expensas_snapshot == Decimal("20000.00")
    assert pago_ene.total_pactado_snapshot == Decimal("120000.00")
    assert pago_ene.es_proporcional_snapshot is False

    ajuste_service.registrar_indice(periodo=date(2026, 1, 1), valor_mensual="2.0")
    ajuste_service.registrar_indice(periodo=date(2026, 2, 1), valor_mensual="3.0")
    ajuste_service.registrar_indice(periodo=date(2026, 3, 1), valor_mensual="1.5")

    ajuste_service.aplicar_ajuste_contrato(
        contrato.id, cuenta_id=env["cuenta"].id, fecha_referencia=date(2026, 4, 15),
        usuario_id=env["admin"].id,
    )
    propiedad_service.actualizar_expensas(
        env["propiedad"].id, "35000", cuenta_id=env["cuenta"].id
    )

    resp_hist = client.get(f"/api/contratos/{contrato.id}/ajustes", headers=env["hdr"])
    assert resp_hist.status_code == 200
    items_ajuste = resp_hist.get_json()["data"]
    assert len(items_ajuste) == 1
    assert items_ajuste[0]["monto_anterior"] == 100000.00
    assert items_ajuste[0]["monto_nuevo"] == 106635.90
    assert items_ajuste[0]["fecha_vigencia"] == "2026-04-01"
    assert items_ajuste[0]["meses_evaluados"] == ["2026-01-01", "2026-02-01", "2026-03-01"]

    # Enero pagado permanece saldado con su snapshot original ($120.000).
    estado_ene = pago_service.obtener_estado_saldo(
        contrato.id, "2026-01", cuenta_id=env["cuenta"].id, fecha_liquidacion=date(2026, 4, 15)
    )
    assert estado_ene["canon_pactado"] == 120000.00
    assert estado_ene["saldo_capital_pendiente"] == 0.00
    assert estado_ene["estado_periodo"] == "completo"

    # Febrero impago anterior a vigencia del ajuste (2026-04-01) conserva canon $100.000 + expensas actuales.
    estado_feb = pago_service.obtener_estado_saldo(
        contrato.id, "2026-02", cuenta_id=env["cuenta"].id, fecha_liquidacion=date(2026, 2, 10)
    )
    assert estado_feb["monto_canon"] == 100000.00

    # Abril (>= 2026-04-01) ya aplica el canon ajustado ($106.635,90 + $35.000).
    estado_abr = pago_service.obtener_estado_saldo(
        contrato.id, "2026-04", cuenta_id=env["cuenta"].id, fecha_liquidacion=date(2026, 4, 10)
    )
    assert estado_abr["monto_canon"] == 106635.90
    assert estado_abr["monto_expensas"] == 35000.00
    assert estado_abr["canon_pactado"] == 141635.90


def test_sumar_meses_preserva_fin_de_mes_y_rechaza_nan_infinity(db_session):
    """sumar_meses maneja días 29/30/31 correctamente y los validadores rechazan NaN/Inf."""
    assert fechas.sumar_meses(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert fechas.sumar_meses(date(2026, 1, 31), 2) == date(2026, 3, 31)
    assert fechas.sumar_meses(date(2026, 1, 30), 2) == date(2026, 3, 30)
    assert fechas.sumar_meses(date(2024, 1, 29), 1) == date(2024, 2, 29)

    env = _entorno_contrato(db_session, "nan")
    for raro in ("NaN", "Infinity", "-Infinity"):
        with pytest.raises(ValueError):
            pago_service.registrar_pago(
                env["contrato"].id, raro, date(2026, 1, 5), "2026-01", "efectivo",
                cuenta_id=env["cuenta"].id,
            )
        with pytest.raises(ValueError):
            ajuste_service.registrar_indice(periodo=date(2026, 5, 1), valor_mensual=raro)
        with pytest.raises(ValueError):
            propiedad_service.crear_propiedad(
                {
                    "provincia": "Formosa",
                    "localidad": "Formosa",
                    "direccion": "Calle Inf",
                    "precio_base": raro,
                },
                cuenta_id=env["cuenta"].id,
            )


def test_cobro_periodo_anterior_bloqueado_y_deuda_en_contrato_finalizado(db_session):
    """No cobra meses previos al inicio; permite saldar meses en vigencia tras finalizar."""
    env = _entorno_contrato(
        db_session, "fin_deuda", inicio=date(2026, 3, 1), fin=date(2026, 9, 1)
    )
    contrato = env["contrato"]

    with pytest.raises(ValueError, match="anterior al inicio"):
        pago_service.registrar_pago(
            contrato.id, "50000", date(2026, 3, 5), "2026-02", "efectivo",
            cuenta_id=env["cuenta"].id,
        )

    contrato_service.finalizar_contrato(contrato.id, cuenta_id=env["cuenta"].id)

    cobro_deuda = pago_service.registrar_pago(
        contrato.id, "120000", date(2026, 9, 10), "2026-08", "transferencia",
        cuenta_id=env["cuenta"].id,
    )
    assert cobro_deuda.periodo == "2026-08"

    with pytest.raises(ValueError, match="vigencia del contrato"):
        pago_service.registrar_pago(
            contrato.id, "50000", date(2026, 10, 5), "2026-10", "efectivo",
            cuenta_id=env["cuenta"].id,
        )


def test_deposito_parcial_finalizado_se_liquida_mixto_y_avisa_cobrado_real(
    app, client, db_session, monkeypatch
):
    """Un depósito cobrado parcialmente en contrato finalizado puede liquidarse mixto."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    env = _entorno_contrato(db_session, "dep_mix", deposito="150000")
    contrato = env["contrato"]
    cobro = pago_service.registrar_cobro_deposito(
        contrato.id, "60000", date(2026, 1, 5), "efectivo", cuenta_id=env["cuenta"].id
    )
    db_session.refresh(contrato)
    assert contrato.deposito_estado == "PENDIENTE"

    correos = []
    monkeypatch.setattr(
        "app.services.email_service.enviar_correo",
        lambda dest, asunto, html, texto=None: correos.append({"dest": dest, "texto": texto, "html": html}) or True,
    )

    contrato_service.finalizar_contrato(contrato.id, cuenta_id=env["cuenta"].id)
    assert len(correos) == 1
    assert "60.000" in correos[0]["html"]
    assert "150.000" in correos[0]["html"]

    # Suma incorrecta -> 400
    mala = client.put(
        f"/api/contratos/{contrato.id}/deposito",
        json={
            "deposito_estado": "LIQUIDADO_PARCIAL",
            "monto_devuelto": "30000",
            "monto_retenido": "20000",
        },
        headers=env["hdr"],
    )
    assert mala.status_code == 400

    # Liquidación mixta exacta ($40.000 devuelto + $20.000 retenido = $60.000) -> 200
    ok = client.put(
        f"/api/contratos/{contrato.id}/deposito",
        json={
            "deposito_estado": "LIQUIDADO_PARCIAL",
            "monto_devuelto": "40000",
            "monto_retenido": "20000",
            "motivo": "Pintura parcial del living",
        },
        headers=env["hdr"],
    )
    assert ok.status_code == 200
    data = ok.get_json()["data"]
    assert data["deposito_estado"] == "LIQUIDADO_PARCIAL"
    assert data["deposito_monto_devuelto"] == 40000.00
    assert data["deposito_monto_retenido"] == 20000.00
    assert data["deposito_motivo_liquidacion"] == "Pintura parcial del living"

    # Re-liquidación -> 409; anulación de pago de depósito ya liquidado -> 409
    assert client.put(
        f"/api/contratos/{contrato.id}/deposito",
        json={"deposito_estado": "DEVUELTO"},
        headers=env["hdr"],
    ).status_code == 409
    assert client.delete(f"/api/pagos/{cobro.id}", headers=env["hdr"]).status_code == 409


def test_renovacion_con_transferencia_de_deposito(client, db_session, app, monkeypatch):
    """Renovar con transferir_deposito=True traslada la custodia sin requerir doble pago."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    env = _entorno_contrato(db_session, "renov", deposito="150000")
    contrato = env["contrato"]
    pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 1, 5), "transferencia", cuenta_id=env["cuenta"].id
    )
    avisos = []
    monkeypatch.setattr(
        "app.services.email_service.enviar_correo",
        lambda *a, **k: avisos.append(a) or True,
    )

    resp = client.post(
        f"/api/contratos/{contrato.id}/renovar",
        json={
            "fecha_inicio": "2027-01-01",
            "fecha_fin": "2028-01-01",
            "monto_mensual": "130000",
            "deposito_monto": "180000",
            "transferir_deposito": True,
        },
        headers=env["hdr"],
    )
    assert resp.status_code == 201
    datos = resp.get_json()["data"]
    assert datos["anterior"]["deposito_estado"] == "TRANSFERIDO"
    assert datos["nuevo"]["deposito_origen_monto"] == 150000.00
    assert datos["nuevo"]["deposito_monto"] == 180000.00
    assert datos["nuevo"]["deposito_estado"] == "PENDIENTE"
    assert datos["nuevo"]["contrato_anterior_id"] == contrato.id
    assert avisos == []

    estado_dep = pago_service.obtener_estado_deposito(
        datos["nuevo"]["id"], cuenta_id=env["cuenta"].id
    )
    assert estado_dep["total_cobrado"] == 150000.00
    assert estado_dep["saldo_pendiente"] == 30000.00


def test_rendicion_propietario_y_alertas_arrastre_y_futuros(db_session):
    """Rendición excluye futuros e incluye finalizados del mes; alertas arrastran deuda."""
    env = _entorno_contrato(
        db_session, "rend", inicio=date(2026, 8, 1), fin=date(2026, 8, 31), deposito="100000"
    )
    pago_service.registrar_cobro_deposito(
        env["contrato"].id, "100000", date(2026, 8, 2), "efectivo", cuenta_id=env["cuenta"].id
    )
    contrato_service.finalizar_contrato(env["contrato"].id, cuenta_id=env["cuenta"].id)

    prop_futura = Propiedad(
        cuenta_id=env["cuenta"].id,
        propietario_id=env["propietario"].id,
        direccion="Futura 999",
        precio_base=Decimal("200000.00"),
        estado="disponible",
    )
    inq2 = Inquilino(cuenta_id=env["cuenta"].id, nombre="Fut", apellido="Uro", dni="91919191")
    db_session.add_all([prop_futura, inq2])
    db_session.flush()
    contrato_futuro = contrato_service.crear_contrato(
        prop_futura.id, inq2.id, date(2026, 10, 1), date(2027, 10, 1), "200000",
        cuenta_id=env["cuenta"].id,
    )

    resumen = propietario_service.obtener_resumen_mensual_propietario(
        env["propietario"].id, 8, 2026, cuenta_id=env["cuenta"].id
    )
    assert resumen["totales"]["depositos_en_custodia"] == 100000.00
    assert resumen["totales"]["total_rendible"] == 0.00
    assert resumen["totales"]["total_recaudado"] == 100000.00
    ids_pendientes = [d["contrato_id"] for d in resumen["canon_pendiente"]["detalle"]]
    assert env["contrato"].id in ids_pendientes
    assert contrato_futuro.id not in ids_pendientes

    # Alertas: un contrato iniciado hace 2 meses con deuda previa alerta el mes vencido;
    # un contrato de inicio en mes futuro no genera alertas de cobro.
    hoy = fechas.hoy_local()
    hace_2m = fechas.sumar_meses(date(hoy.year, hoy.month, 1), -2)
    futuro_2m = fechas.sumar_meses(date(hoy.year, hoy.month, 1), 2)

    p_arr = Propiedad(cuenta_id=env["cuenta"].id, direccion="Arrastre 1", precio_base=Decimal("80000"))
    p_fut = Propiedad(cuenta_id=env["cuenta"].id, direccion="Futuro 2", precio_base=Decimal("80000"))
    i_arr = Inquilino(cuenta_id=env["cuenta"].id, nombre="A", apellido="B", dni="92000001")
    i_fut = Inquilino(cuenta_id=env["cuenta"].id, nombre="C", apellido="D", dni="92000002")
    db_session.add_all([p_arr, p_fut, i_arr, i_fut])
    db_session.flush()
    c_arr = Contrato(
        cuenta_id=env["cuenta"].id,
        propiedad_id=p_arr.id,
        inquilino_id=i_arr.id,
        fecha_inicio=hace_2m,
        fecha_fin=fechas.sumar_meses(hace_2m, 12),
        monto_mensual=Decimal("80000.00"),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("1.00"),
        estado="activo",
        fecha_creacion=datetime(hace_2m.year, hace_2m.month, 1, 9, 0),
    )
    c_fut = Contrato(
        cuenta_id=env["cuenta"].id,
        propiedad_id=p_fut.id,
        inquilino_id=i_fut.id,
        fecha_inicio=futuro_2m,
        fecha_fin=fechas.sumar_meses(futuro_2m, 12),
        monto_mensual=Decimal("80000.00"),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("1.00"),
        estado="activo",
        fecha_creacion=datetime(hoy.year, hoy.month, 1, 9, 0),
    )
    db_session.add_all([c_arr, c_fut])
    db_session.commit()

    alertas = alerta_service.obtener_alertas(cuenta_id=env["cuenta"].id)
    periodos_arr = [
        a["periodo"] for a in alertas["pagos"] if a["contrato_id"] == c_arr.id
    ]
    assert fechas.sumar_meses(date(hoy.year, hoy.month, 1), -1).strftime("%Y-%m") in periodos_arr
    assert all(a["contrato_id"] != c_fut.id for a in alertas["pagos"])


def test_pdf_recibo_usa_hmac_y_medio_mercadopago_y_zona_horaria(app, db_session):
    """El PDF usa HMAC-SHA256 ligado a SECRET_KEY, formato de dirección y Mercado Pago."""
    env = _entorno_contrato(db_session, "pdf_mp")
    pago = pago_service.registrar_pago(
        env["contrato"].id, "120000", date(2026, 1, 5), "2026-01", "mercadopago",
        cuenta_id=env["cuenta"].id,
    )
    buf = pdf_service.generar_recibo_pdf_bytes(pago)
    assert buf.getvalue().startswith(b"%PDF")
    assert pdf_service._MEDIOS_LEGIBLES["mercadopago"] == "Mercado Pago"

    # Código de validación HMAC cambia si cambia SECRET_KEY.
    original = app.config["SECRET_KEY"]
    app.config["SECRET_KEY"] = "secreto-a-123456789012345678901234"
    p1 = pdf_service.generar_recibo_pdf_bytes(pago).getvalue()
    app.config["SECRET_KEY"] = "secreto-b-123456789012345678901234"
    p2 = pdf_service.generar_recibo_pdf_bytes(pago).getvalue()
    app.config["SECRET_KEY"] = original
    assert p1 != p2

    # Zona horaria AR nunca falla aunque no haya tzdata y respeta APP_TIMEZONE=UTC.
    app.config["APP_TIMEZONE"] = "America/Argentina/Buenos_Aires"
    assert isinstance(fechas.hoy_local(), date)
    app.config["APP_TIMEZONE"] = "UTC"
    assert isinstance(fechas.hoy_local(), date)
