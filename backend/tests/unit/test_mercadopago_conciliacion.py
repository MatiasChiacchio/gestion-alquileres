"""Cobros Automatizados con Mercado Pago: vinculación, preferencia y webhook.

V1: concepto ALQUILER exclusivamente, SQLite :memory:, SDK/API mockeada.
Reglas: external_reference canónico, idempotencia por mp_payment_id,
aislamiento estricto por cuenta y montos Decimal (sin float).
"""
from datetime import date
from decimal import Decimal
import time
from unittest.mock import patch

import hashlib
import hmac
import json

import pytest
from cryptography.fernet import Fernet
from werkzeug.security import generate_password_hash

from app import db
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import (
    auth_service,
    conciliacion_service,
    contrato_service,
    mercadopago_config_service,
    mercadopago_service,
    pago_service,
)

CANON = Decimal("150000.00")
CLAVE_FERNET = Fernet.generate_key().decode("utf-8")


@pytest.fixture()
def clave_fernet(app):
    """Fija MP_FERNET_KEY válida para cifrado/descifrado en tests."""
    app.config["MP_FERNET_KEY"] = CLAVE_FERNET
    return CLAVE_FERNET


def _cuenta(db_session, nombre="Cuenta MP"):
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username, rol="ADMIN"):
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123456"),
        nombre="Usuario MP",
        rol=rol,
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def _contrato(db_session, cuenta, dni="60000001"):
    propiedad = Propiedad(cuenta_id=cuenta.id, direccion="Calle MP 100", precio_base=CANON)
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(cuenta_id=cuenta.id, nombre="Pago", apellido="MP", dni=dni)
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, date(2026, 9, 1), date(2027, 9, 1), CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00", cuenta_id=cuenta.id,
    )


def _vinculacion_directa(db_session, cuenta, clave_fernet):
    """Upsert de tokens cifrados sin red (para tests de preferencia/webhook)."""
    from app.models.configuracion_mercadopago import ConfiguracionMercadoPago
    from app.utils.cifrado import cifrar

    config = ConfiguracionMercadoPago(
        cuenta_id=cuenta.id,
        mp_user_id="123456",
        access_token_cifrado=cifrar("token-cuenta-mp"),
        activa=True,
    )
    db_session.add(config)
    db_session.commit()
    return config


# --- Referencia canónica ---

def test_formatear_y_parsear_referencia(db_session):
    """El external_reference respeta cuenta_{id}|contrato_{id}|periodo_{YYYY-MM}."""
    texto = mercadopago_service.formatear_referencia(3, 12, "2026-10")
    assert texto == "cuenta_3|contrato_12|periodo_2026-10"
    partes = mercadopago_service.parsear_referencia(texto)
    assert partes == {"cuenta_id": 3, "contrato_id": 12, "periodo": "2026-10"}


def test_parsear_referencia_legacy_rechaza(db_session):
    """El formato histórico CONTRATO_* ya no es válido para conciliar."""
    with pytest.raises(ValueError, match="inválida"):
        mercadopago_service.parsear_referencia("CONTRATO_5_2026-10")


# --- Vinculación ---

def test_vincular_manual_cifra_tokens(app, db_session, clave_fernet):
    """El access_token se guarda cifrado (nunca en plano) y validado en MP."""
    cuenta = _cuenta(db_session)
    with patch("app.services.mercadopago_config_service.requests.get") as mock_get:
        mock_get.return_value.status_code = 200
        mock_get.return_value.json.return_value = {"id": 999}
        config = mercadopago_config_service.vincular_manual("token-plano-mp", cuenta.id)
    assert config.access_token_cifrado != "token-plano-mp"
    assert mercadopago_config_service.obtener_token_cuenta(cuenta.id) == "token-plano-mp"
    estado = mercadopago_config_service.estado_vinculacion(cuenta.id)
    assert estado["vinculada"] is True
    assert "token" not in str(estado).lower() or "token-plano" not in str(estado)


def test_vincular_manual_rechaza_token_invalido(app, db_session, clave_fernet):
    """Un token rechazado por MP no se persiste."""
    cuenta = _cuenta(db_session)
    with patch("app.services.mercadopago_config_service.requests.get") as mock_get:
        mock_get.return_value.status_code = 401
        with pytest.raises(ValueError, match="inválido"):
            mercadopago_config_service.vincular_manual("mal-token", cuenta.id)
    assert mercadopago_config_service.obtener_configuracion(cuenta.id) is None


# --- Preferencia ---

def test_crear_preferencia_usa_formato_canonico(app, db_session, clave_fernet):
    """La preferencia lleva referencia canónica y monto Decimal exacto."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta)
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    with patch("app.services.mercadopago_service.requests.post") as mock_post:
        mock_post.return_value.status_code = 201
        mock_post.return_value.json.return_value = {"id": "pref-1", "init_point": "https://mp/init/1"}
        resultado = mercadopago_service.crear_preferencia_cuenta(
            contrato, Decimal("155000.00"), "2026-10", "token-cuenta-mp"
        )
    assert resultado == {"preference_id": "pref-1", "init_point": "https://mp/init/1"}
    payload = mock_post.call_args.kwargs["json"]
    assert payload["external_reference"] == f"cuenta_{cuenta.id}|contrato_{contrato.id}|periodo_2026-10"


# --- Webhook / conciliación ---

def _detalle_aprobado(cuenta, contrato, monto="150000.00"):
    return {
        "id": "pay-1",
        "status": "approved",
        "transaction_amount": monto,
        "external_reference": f"cuenta_{cuenta.id}|contrato_{contrato.id}|periodo_2026-10",
        "preference_id": "pref-1",
    }


def test_webhook_concilia_y_es_idempotente(app, db_session, clave_fernet):
    """Primer webhook crea el pago; el reintento retorna el mismo sin duplicar."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta)
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    with patch("app.services.mercadopago_service.obtener_pago_mp", return_value=_detalle_aprobado(cuenta, contrato)):
        primero = conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-1")
        segundo = conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-1")
    assert primero["duplicado"] is False
    assert segundo["duplicado"] is True
    assert primero["pago"].id == segundo["pago"].id
    assert primero["pago"].medio_pago == "mercadopago"
    assert primero["pago"].concepto == "ALQUILER"
    assert primero["pago"].mp_payment_id == "pay-1"
    assert pago_service.obtener_pago_por_mp_payment_id("pay-1").id == primero["pago"].id
    assert len(pago_service.listar_pagos(contrato_id=contrato.id, cuenta_id=cuenta.id)) == 1


def test_webhook_rechaza_cuenta_ajena(app, db_session, clave_fernet):
    """Un cobro de la cuenta A no puede conciliarse en la cuenta B (403 en ruta)."""
    cuenta_a = _cuenta(db_session, "Cuenta A")
    cuenta_b = _cuenta(db_session, "Cuenta B")
    contrato_a = _contrato(db_session, cuenta_a, dni="60000011")
    _vinculacion_directa(db_session, cuenta_b, clave_fernet)
    with patch(
        "app.services.mercadopago_service.obtener_pago_mp",
        return_value=_detalle_aprobado(cuenta_a, contrato_a),
    ):
        with pytest.raises(ValueError, match="otra cuenta"):
            conciliacion_service.conciliar_pago_mp(cuenta_b.id, "pay-ajeno")
    assert pago_service.obtener_pago_por_mp_payment_id("pay-ajeno") is None


def test_webhook_ignora_no_aprobado(app, db_session, clave_fernet):
    """Pagos pending/rejected no generan recibos."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta, dni="60000021")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    detalle = _detalle_aprobado(cuenta, contrato)
    detalle["status"] = "pending"
    with patch("app.services.mercadopago_service.obtener_pago_mp", return_value=detalle):
        with pytest.raises(ValueError, match="aprobado"):
            conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-pendiente")
    assert pago_service.listar_pagos(cuenta_id=cuenta.id) == []


def test_ruta_webhook_idempotente_http(app, client, db_session, clave_fernet):
    """POST /api/webhooks/mercadopago dos veces: 201 y luego 200 duplicado."""
    cuenta = _cuenta(db_session, "Cuenta HTTP")
    contrato = _contrato(db_session, cuenta, dni="60000031")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    secreto = "secreto-webhook-http"
    app.config["MP_WEBHOOK_SECRET"] = secreto
    cuerpo = {"type": "payment", "data": {"id": "pay-http-1"}}
    crudo, cabeceras = _peticion_firmada(cuerpo, secreto)
    with patch(
        "app.services.mercadopago_service.obtener_pago_mp",
        return_value={**_detalle_aprobado(cuenta, contrato), "id": "pay-http-1"},
    ):
        primera = client.post(
            f"/api/webhooks/mercadopago?cuenta_id={cuenta.id}",
            data=crudo,
            content_type="application/json",
            headers=cabeceras,
        )
        segunda = client.post(
            f"/api/webhooks/mercadopago?cuenta_id={cuenta.id}",
            data=crudo,
            content_type="application/json",
            headers=cabeceras,
        )
    assert primera.status_code == 201
    assert segunda.status_code == 200
    assert segunda.get_json().get("duplicado") is True


# --- Firma HMAC del webhook (fail-closed) ---

def _peticion_firmada(
    cuerpo: dict,
    secreto: str,
    request_id: str = "req-1",
    ts: str | None = None,
    data_id: str | None = None,
):
    """Arma (cuerpo_bytes, headers) con x-signature válida manifest oficial MP."""
    ts_final = ts or str(int(time.time()))
    crudo = json.dumps(cuerpo, separators=(",", ":")).encode()
    if data_id is None and isinstance(cuerpo.get("data"), dict) and cuerpo["data"].get("id") is not None:
        data_id = str(cuerpo["data"]["id"])
    partes = []
    if data_id:
        partes.append(f"id:{str(data_id).strip().lower()};")
    if request_id:
        partes.append(f"request-id:{request_id};")
    partes.append(f"ts:{ts_final};")
    manifest = "".join(partes)
    v1 = hmac.new(secreto.encode("utf-8"), manifest.encode("utf-8"), hashlib.sha256).hexdigest()
    return crudo, {"x-signature": f"ts={ts_final},v1={v1}", "x-request-id": request_id}


def test_verificar_firma_valida(app):
    """Con secreto configurado, una firma oficial válida se acepta."""
    app.config["MP_WEBHOOK_SECRET"] = "secreto-firma"
    app.config["MP_WEBHOOK_PERMISIVO"] = False
    crudo, cabeceras = _peticion_firmada({"data": {"id": "PAY-99"}}, "secreto-firma")
    assert conciliacion_service.verificar_firma_webhook(
        crudo, cabeceras["x-signature"], cabeceras["x-request-id"], data_id="PAY-99"
    ) is True


def test_verificar_firma_rechaza_ts_expirado(app):
    """Un timestamp fuera de la ventana anti-replay se rechaza (False)."""
    app.config["MP_WEBHOOK_SECRET"] = "secreto-firma"
    app.config["MP_WEBHOOK_PERMISIVO"] = False
    app.config["MP_WEBHOOK_MAX_AGE_SEGUNDOS"] = 300
    ts_viejo = str(int(time.time()) - 3600)
    crudo, cabeceras = _peticion_firmada(
        {"data": {"id": "123"}}, "secreto-firma", ts=ts_viejo, data_id="123"
    )
    assert conciliacion_service.verificar_firma_webhook(
        crudo, cabeceras["x-signature"], cabeceras["x-request-id"], data_id="123"
    ) is False


def test_webhook_concilia_con_mora_desglosada(app, db_session, clave_fernet):
    """Un cobro MP cuyo monto incluye mora (canon + punitorio) se concilia separando capital y mora."""
    cuenta = _cuenta(db_session, "Cuenta MP Mora")
    contrato = _contrato(db_session, cuenta, dni="60000099")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    with patch("app.services.conciliacion_service.hoy_local", return_value=date(2026, 10, 15)):
        # 5 días de mora (1% diario sobre 150k x 5 = 7500)
        detalle = {
            "id": "pay-mora-1",
            "status": "approved",
            "transaction_amount": "157500.00",
            "external_reference": f"cuenta_{cuenta.id}|contrato_{contrato.id}|periodo_2026-10",
            "preference_id": "pref-mora",
        }
        with patch("app.services.mercadopago_service.obtener_pago_mp", return_value=detalle):
            res = conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-mora-1")
    pago = res["pago"]
    assert Decimal(str(pago.monto)) == Decimal("157500.00")
    assert Decimal(str(pago.interes_mora)) == Decimal("7500.00")
    assert pago.dias_retraso == 5


def test_oauth_state_anti_csrf(app, client, db_session, clave_fernet):
    """OAuth callback exige state firmado perteneciente a la cuenta (anti-CSRF)."""
    cuenta_a = _cuenta(db_session, "Cuenta OAuth A")
    cuenta_b = _cuenta(db_session, "Cuenta OAuth B")
    admin_a = _usuario(db_session, cuenta_a, "oauth_a", rol="ADMIN")
    admin_b = _usuario(db_session, cuenta_b, "oauth_b", rol="ADMIN")
    app.config["MP_APP_ID"] = "app-id-test"
    app.config["MP_APP_SECRET"] = "app-secret-test"
    hdr_a = {"Authorization": f"Bearer {auth_service.generar_token(admin_a)}"}
    hdr_b = {"Authorization": f"Bearer {auth_service.generar_token(admin_b)}"}

    resp_url = client.get("/api/mercadopago/oauth-url", headers=hdr_a)
    assert resp_url.status_code == 200
    url = resp_url.get_json()["data"]["url"]
    from urllib.parse import parse_qs, urlparse
    state_a = parse_qs(urlparse(url).query)["state"][0]

    # Sin state o con state de otra cuenta -> 400 sin llamar a MP
    assert client.post(
        "/api/mercadopago/oauth/callback", json={"code": "cod-1"}, headers=hdr_a
    ).status_code == 400
    assert client.post(
        "/api/mercadopago/oauth/callback", json={"code": "cod-1", "state": state_a}, headers=hdr_b
    ).status_code == 400

    with patch("app.services.mercadopago_config_service.requests.post") as mock_post:
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {
            "access_token": "tok-oauth-1",
            "refresh_token": "ref-oauth-1",
            "user_id": 777,
            "expires_in": 3600,
        }
        ok = client.post(
            "/api/mercadopago/oauth/callback",
            json={"code": "cod-valido", "state": state_a},
            headers=hdr_a,
        )
    assert ok.status_code == 201


def test_webhook_no_duplica_pago_mp_anulado(app, db_session, clave_fernet):
    """Un webhook reintentado sobre un mp_payment_id ya anulado retorna duplicado sin re-insertar."""
    cuenta = _cuenta(db_session, "Cuenta MP Anulado")
    contrato = _contrato(db_session, cuenta, dni="60000101")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    with patch("app.services.mercadopago_service.obtener_pago_mp", return_value=_detalle_aprobado(cuenta, contrato)):
        primero = conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-1")
    pago_service.eliminar_pago(primero["pago"].id, cuenta_id=cuenta.id, motivo="Reverso")

    reintento = conciliacion_service.conciliar_pago_mp(cuenta.id, "pay-1")
    assert reintento["duplicado"] is True
    assert reintento["pago"].id == primero["pago"].id
    assert reintento["pago"].estado == "ANULADO"


def test_verificar_firma_invalida_rechaza(app):
    """Una firma que no coincide con el secreto se rechaza (False)."""
    app.config["MP_WEBHOOK_SECRET"] = "secreto-firma"
    assert conciliacion_service.verificar_firma_webhook(
        b'{"a":1}', "ts=1,v1=deadbeef", "req-x"
    ) is False


def test_verificar_sin_secreto_es_fail_closed(app):
    """Sin MP_WEBHOOK_SECRET la verificación rechaza aunque venga firma."""
    app.config["MP_WEBHOOK_SECRET"] = ""
    app.config["MP_WEBHOOK_PERMISIVO"] = False
    assert conciliacion_service.verificar_firma_webhook(b"{}", "ts=1,v1=abc") is False


def test_verificar_sin_header_es_fail_closed(app):
    """Con secreto configurado pero sin header de firma se rechaza."""
    app.config["MP_WEBHOOK_SECRET"] = "secreto-firma"
    assert conciliacion_service.verificar_firma_webhook(b"{}", None) is False


def test_verificar_modo_permisivo_explicito_acepta(app):
    """El modo permisivo explícito (solo desarrollo) acepta sin secreto."""
    app.config["MP_WEBHOOK_SECRET"] = ""
    app.config["MP_WEBHOOK_PERMISIVO"] = True
    assert conciliacion_service.verificar_firma_webhook(b"{}", None) is True


def test_ruta_webhook_sin_secreto_rechaza_403(app, client, db_session, clave_fernet):
    """Fail-closed HTTP: sin secreto configurado el webhook responde 403."""
    cuenta = _cuenta(db_session, "Cuenta Webhook Sin Firma")
    app.config["MP_WEBHOOK_SECRET"] = ""
    app.config["MP_WEBHOOK_PERMISIVO"] = False
    respuesta = client.post(
        f"/api/webhooks/mercadopago?cuenta_id={cuenta.id}",
        json={"type": "payment", "data": {"id": "pay-sin-firma"}},
    )
    assert respuesta.status_code == 403


def test_ruta_webhook_firma_invalida_rechaza_403(app, client, db_session, clave_fernet):
    """Con secreto configurado, una firma incorrecta responde 403."""
    cuenta = _cuenta(db_session, "Cuenta Webhook Firma Mala")
    app.config["MP_WEBHOOK_SECRET"] = "secreto-webhook-http"
    respuesta = client.post(
        f"/api/webhooks/mercadopago?cuenta_id={cuenta.id}",
        json={"type": "payment", "data": {"id": "pay-firma-mala"}},
        headers={"x-signature": "ts=1,v1=deadbeef", "x-request-id": "req-x"},
    )
    assert respuesta.status_code == 403


def test_ruta_preferencia_exige_jwt_y_saldo(app, client, db_session, clave_fernet):
    """Sin JWT 401; período saldado 400; sin vinculación 409."""
    cuenta = _cuenta(db_session, "Cuenta Pref")
    contrato = _contrato(db_session, cuenta, dni="60000041")
    operador = _usuario(db_session, cuenta, "pref_op")
    sin_token = client.post(
        "/api/mercadopago/preferencias",
        json={"contrato_id": contrato.id, "periodo": "2026-10"},
    )
    assert sin_token.status_code == 401
    cabecera = {"Authorization": f"Bearer {auth_service.generar_token(operador)}"}
    sin_vinculo = client.post(
        "/api/mercadopago/preferencias",
        json={"contrato_id": contrato.id, "periodo": "2026-10"},
        headers=cabecera,
    )
    assert sin_vinculo.status_code == 409
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    contrato_id = contrato.id
    cuenta_id = cuenta.id
    pago_service.registrar_pago(
        contrato_id, CANON, date(2026, 10, 5), "2026-10", "efectivo", cuenta_id=cuenta_id
    )
    db.session.expunge_all()
    saldado = client.post(
        "/api/mercadopago/preferencias",
        json={"contrato_id": contrato_id, "periodo": "2026-10"},
        headers=cabecera,
    )
    assert saldado.status_code == 400


# --- Estado para la UI simple ---

def test_estado_incluye_fecha_vinculacion_sin_tokens(app, db_session, clave_fernet):
    """La UI muestra ID de cuenta y fecha sin exponer credenciales."""
    from datetime import datetime

    cuenta = _cuenta(db_session)
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    estado = mercadopago_config_service.estado_vinculacion(cuenta.id)
    assert estado["vinculada"] is True
    assert estado["mp_user_id"] == "123456"
    datetime.fromisoformat(estado["fecha_vinculacion"])
    assert "token-cuenta-mp" not in str(estado)
    sin_vinculo = mercadopago_config_service.estado_vinculacion(999999)
    assert sin_vinculo == {
        "vinculada": False,
        "mp_user_id": None,
        "activa": False,
        "expira_en": None,
        "fecha_vinculacion": None,
    }


# --- Orden de pago multi-tenant (recordatorio por email) ---

def test_crear_orden_pago_usa_token_del_tenant(app, db_session, clave_fernet):
    """El enlace del mail sale con el token de la cuenta y notification_url."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta, dni="60000051")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    app.config["BACKEND_URL"] = "https://api.ejemplo.com"
    with patch("app.services.mercadopago_service.requests.post") as mock_post:
        mock_post.return_value.status_code = 201
        mock_post.return_value.json.return_value = {"id": "pref-2", "init_point": "https://mp/init/2"}
        enlace = mercadopago_service.crear_orden_pago(
            contrato, Decimal("150000.00"), "2026-10", cuenta.id
        )
    assert enlace == "https://mp/init/2"
    llamada = mock_post.call_args
    assert llamada.kwargs["headers"]["Authorization"] == "Bearer token-cuenta-mp"
    payload = llamada.kwargs["json"]
    assert payload["external_reference"] == f"cuenta_{cuenta.id}|contrato_{contrato.id}|periodo_2026-10"
    assert payload["notification_url"] == (
        f"https://api.ejemplo.com/api/webhooks/mercadopago?cuenta_id={cuenta.id}"
    )


def test_crear_orden_pago_sin_vinculacion_omite_boton(app, db_session, clave_fernet):
    """Sin vinculación no hay enlace aunque exista token global: el mail sale
    solo con transferencia (sin fallback a otra cuenta)."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta, dni="60000061")
    app.config["MERCADOPAGO_ACCESS_TOKEN"] = "token-global-ajeno"
    with patch("app.services.mercadopago_service.requests.post") as mock_post:
        enlace = mercadopago_service.crear_orden_pago(
            contrato, Decimal("150000.00"), "2026-10", cuenta.id
        )
    assert enlace is None
    mock_post.assert_not_called()


def test_recordatorio_sin_vinculacion_sale_sin_boton_mp(app, db_session, clave_fernet):
    """El correo llega igual pero sin 'Pagar con Mercado Pago' (solo transferencia)."""
    from app.services import email_service

    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta, dni="60000071")
    contrato.inquilino.email = "inquilino@ejemplo.com"
    db_session.commit()
    app.config["RESEND_API_KEY"] = "clave-prueba"
    app.config["MERCADOPAGO_ACCESS_TOKEN"] = "token-global-ajeno"
    with patch("app.services.email_service.enviar_correo", return_value=True) as mock_envio:
        with patch("app.services.mercadopago_service.requests.post") as mock_post:
            destino = email_service.enviar_recordatorio_vencimiento(
                contrato.id, "2026-10", cuenta.id
            )
    assert destino == "inquilino@ejemplo.com"
    mock_post.assert_not_called()
    html = mock_envio.call_args.args[2]
    assert "Pagar con Mercado Pago" not in html
    assert "transferencia" in html.lower()


def test_ruta_preferencia_usa_token_del_tenant(app, client, db_session, clave_fernet):
    """El init_point se genera pura y exclusivamente con el token del tenant."""
    cuenta = _cuenta(db_session, "Cuenta Token")
    contrato = _contrato(db_session, cuenta, dni="60000081")
    admin = _usuario(db_session, cuenta, "mp_admin")
    _vinculacion_directa(db_session, cuenta, clave_fernet)
    app.config["MERCADOPAGO_ACCESS_TOKEN"] = "token-global-ajeno"
    cabecera = {"Authorization": f"Bearer {auth_service.generar_token(admin)}"}
    with patch("app.services.mercadopago_service.requests.post") as mock_post:
        mock_post.return_value.status_code = 201
        mock_post.return_value.json.return_value = {"id": "pref-3", "init_point": "https://mp/init/3"}
        respuesta = client.post(
            "/api/mercadopago/preferencias",
            json={"contrato_id": contrato.id, "periodo": "2026-10"},
            headers=cabecera,
        )
    assert respuesta.status_code == 201
    assert respuesta.get_json()["data"]["init_point"] == "https://mp/init/3"
    autorizacion = mock_post.call_args.kwargs["headers"]["Authorization"]
    assert autorizacion == "Bearer token-cuenta-mp"
