"""Conciliación automática de pagos de Mercado Pago (webhook).

Flujo: payment_id + cuenta candidata -> consulta a MP con el token del
tenant -> valida approved + external_reference de la misma cuenta ->
idempotencia por mp_payment_id -> registrar_pago(medio mercadopago,
concepto ALQUILER, pago a cuenta si es parcial). Única capa con commit().
"""
import hashlib
import hmac
import logging
from datetime import date
from decimal import Decimal, InvalidOperation

from flask import current_app

from app import db
from app.services import enlace_cobro_service, mercadopago_config_service, mercadopago_service, pago_service

logger = logging.getLogger(__name__)


def verificar_firma_webhook(payload_raw: bytes, x_signature: str | None, x_request_id: str | None = None) -> bool:
    """Verifica la firma HMAC x-signature del webhook (fail-closed).

    Retorna True solo con firma válida. Sin ``MP_WEBHOOK_SECRET`` o sin el
    header ``x-signature`` se rechaza (False). La única excepción es el modo
    permisivo explícito (``MP_WEBHOOK_PERMISIVO``), reservado para desarrollo
    local/túneles: nunca debe activarse en producción.
    """
    secreto = ""
    permisivo = False
    try:
        secreto = (current_app.config.get("MP_WEBHOOK_SECRET") or "").strip()
        permisivo = bool(current_app.config.get("MP_WEBHOOK_PERMISIVO"))
    except RuntimeError:
        secreto = ""
        permisivo = False
    firma = (x_signature or "").strip()
    if not secreto:
        if permisivo:
            logger.warning(
                "Webhook MP sin MP_WEBHOOK_SECRET (modo permisivo explícito de desarrollo)."
            )
            return True
        logger.error(
            "Webhook MP rechazado: MP_WEBHOOK_SECRET no configurado (fail-closed)."
        )
        return False
    if not firma:
        logger.warning(
            "Webhook MP rechazado: falta el header x-signature (fail-closed)."
        )
        return False
    try:
        # Formato MP: "ts=...,v1=..." — se firma "id:ts:raw".
        partes = dict(p.split("=", 1) for p in firma.split(",") if "=" in p)
        ts = (partes.get("ts") or "").strip()
        v1 = (partes.get("v1") or "").strip().lower()
        if not ts or not v1:
            return False
        base = f"{(x_request_id or '').strip()}:{ts}:".encode() + (payload_raw or b"")
        esperada = hmac.new(secreto.encode(), base, hashlib.sha256).hexdigest().lower()
        return hmac.compare_digest(esperada, v1)
    except (ValueError, AttributeError, TypeError):
        return False


def _monto_mp(valor) -> Decimal:
    """Monto del pago de MP a Decimal; ValueError si inválido o <= 0."""
    try:
        monto = Decimal(str(valor))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto del pago de Mercado Pago es inválido.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto del pago de Mercado Pago es inválido.")
    return monto


def conciliar_pago_mp(cuenta_id: int, mp_payment_id: str) -> dict:
    """Concilia un payment_id aprobado: registra el pago o retorna el existente.

    Retorna {"pago": Pago, "duplicado": bool}. Lanza ValueError ante cuenta
    inexistente/ajena, pago no aprobado o referencia de otra cuenta.
    """
    cuenta = int(cuenta_id)
    identificador = (mp_payment_id or "").strip()
    if not identificador:
        raise ValueError("El id de pago es obligatorio.")

    # 1) Idempotencia dura: reintento del webhook.
    existente = pago_service.obtener_pago_por_mp_payment_id(identificador)
    if existente is not None:
        if int(existente.cuenta_id) != cuenta:
            raise ValueError("El pago pertenece a otra cuenta.")
        enlace = enlace_cobro_service.obtener_por_payment(identificador)
        return {"pago": existente, "duplicado": True, "enlace": enlace}

    # 2) Detalle en MP con el token del tenant candidato.
    token = mercadopago_config_service.obtener_token_cuenta(cuenta)
    detalle = mercadopago_service.obtener_pago_mp(identificador, token)
    if str(detalle.get("status") or "").lower() != "approved":
        raise ValueError("El pago aún no está aprobado.")

    # 3) Referencia canónica y aislamiento estricto.
    referencia = mercadopago_service.parsear_referencia(detalle.get("external_reference"))
    if int(referencia["cuenta_id"]) != cuenta:
        raise ValueError("El cobro pertenece a otra cuenta.")
    contrato_id = int(referencia["contrato_id"])
    periodo = referencia["periodo"]

    # 4) Monto: base del pago (pago a cuenta si es parcial; V1 solo ALQUILER).
    bruto = detalle.get("transaction_amount")
    if bruto is None:
        bruto = (detalle.get("transaction_details") or {}).get("total_paid_amount")
    base = _monto_mp(bruto)

    pago = pago_service.registrar_pago(
        contrato_id,
        base,
        date.today(),
        periodo,
        "mercadopago",
        incluir_mora=False,
        cuenta_id=cuenta,
        concepto="ALQUILER",
        mp_payment_id=identificador,
    )

    # 5) Enlaza la preferencia si existe (trazabilidad, no bloqueante).
    enlace = enlace_cobro_service.obtener_por_preferencia(detalle.get("preference_id"))
    if enlace is not None and int(enlace.cuenta_id) == cuenta:
        try:
            enlace_cobro_service.marcar_conciliado(enlace, identificador, pago.id)
        except ValueError:
            logger.warning("No se pudo marcar el enlace %s como conciliado.", enlace.preference_id)
    return {"pago": pago, "duplicado": False, "enlace": enlace}
