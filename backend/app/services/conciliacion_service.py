"""Conciliación automática de pagos de Mercado Pago (webhook).

Flujo: payment_id + cuenta candidata -> verifica firma oficial HMAC MP ->
consulta a MP con el token del tenant -> valida approved + external_reference ->
idempotencia por mp_payment_id -> registrar_pago(medio mercadopago,
incluir_mora=True, monto_total=base) + enlace en transacción atómica.
"""
import hashlib
import hmac
import logging
import time
from decimal import Decimal, InvalidOperation

from flask import current_app
from sqlalchemy.exc import IntegrityError

from app import db
from app.services import (
    auditoria_service,
    enlace_cobro_service,
    mercadopago_config_service,
    mercadopago_service,
    pago_service,
)
from app.utils.errores import ConflictoError
from app.utils.fechas import hoy_local

logger = logging.getLogger(__name__)


def verificar_firma_webhook(
    payload_raw: bytes,
    x_signature: str | None,
    x_request_id: str | None = None,
    data_id: str | None = None,
) -> bool:
    """Verifica la firma HMAC x-signature según especificación oficial de MP (fail-closed).

    Manifest oficial: `id:{data_id_lower};request-id:{x_request_id};ts:{ts};`
    incluyendo solo las claves presentes y validando vigencia temporal del `ts`.
    """
    secreto = ""
    permisivo = False
    max_age = 300
    try:
        secreto = (current_app.config.get("MP_WEBHOOK_SECRET") or "").strip()
        permisivo = bool(current_app.config.get("MP_WEBHOOK_PERMISIVO"))
        max_age = int(current_app.config.get("MP_WEBHOOK_MAX_AGE_SEGUNDOS", 300) or 0)
    except (RuntimeError, TypeError, ValueError):
        secreto = ""
        permisivo = False
        max_age = 300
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
        partes = dict(p.split("=", 1) for p in firma.split(",") if "=" in p)
        ts = (partes.get("ts") or "").strip()
        v1 = (partes.get("v1") or "").strip().lower()
        if not ts or not v1:
            return False
        try:
            ts_valor = int(ts)
        except ValueError:
            return False
        if max_age > 0:
            ts_segundos = ts_valor // 1000 if ts_valor > 10**12 else ts_valor
            if abs(time.time() - ts_segundos) > max_age:
                logger.warning("Webhook MP rechazado por timestamp expirado (ts=%s).", ts)
                return False

        segmentos = []
        id_limpio = str(data_id or "").strip().lower()
        if id_limpio:
            segmentos.append(f"id:{id_limpio};")
        req_limpio = str(x_request_id or "").strip()
        if req_limpio:
            segmentos.append(f"request-id:{req_limpio};")
        segmentos.append(f"ts:{ts};")
        manifest = "".join(segmentos)

        esperada = hmac.new(secreto.encode("utf-8"), manifest.encode("utf-8"), hashlib.sha256).hexdigest().lower()
        return hmac.compare_digest(esperada, v1)
    except (ValueError, AttributeError, TypeError):
        return False


def _monto_mp(valor) -> Decimal:
    """Monto del pago de MP a Decimal; ValueError si inválido o <= 0."""
    try:
        monto = Decimal(str(valor))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto del pago de Mercado Pago es inválido.")
    if not monto.is_finite() or monto <= Decimal("0.00"):
        raise ValueError("El monto del pago de Mercado Pago es inválido.")
    return monto


def conciliar_pago_mp(cuenta_id: int, mp_payment_id: str) -> dict:
    """Concilia un payment_id aprobado: registra el pago o retorna el existente.

    Usa `monto_total` + `incluir_mora=True` para descomponer automáticamente
    interés punitorio y capital cuando el enlace incluía mora, y confirma pago,
    enlace y auditoría en una única transacción atómica.
    """
    cuenta = int(cuenta_id)
    identificador = (mp_payment_id or "").strip()
    if not identificador:
        raise ValueError("El id de pago es obligatorio.")

    # 1) Idempotencia dura (cubre pagos vigentes y anulados para no re-insertar).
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

    # 4) Monto bruto acreditado -> pago_service descuenta mora si corresponde.
    bruto = detalle.get("transaction_amount")
    if bruto is None:
        bruto = (detalle.get("transaction_details") or {}).get("total_paid_amount")
    total_cobrado = _monto_mp(bruto)

    enlace = enlace_cobro_service.obtener_por_preferencia(detalle.get("preference_id"))
    try:
        pago = pago_service.registrar_pago(
            contrato_id,
            None,
            hoy_local(),
            periodo,
            "mercadopago",
            incluir_mora=True,
            monto_total=total_cobrado,
            cuenta_id=cuenta,
            concepto="ALQUILER",
            mp_payment_id=identificador,
            confirmar=False,
        )
        if enlace is not None and int(enlace.cuenta_id) == cuenta:
            enlace_cobro_service.marcar_conciliado(
                enlace, identificador, pago.id, confirmar=False
            )
        auditoria_service.registrar_evento(
            cuenta_id=cuenta,
            entidad="pago",
            entidad_id=pago.id,
            accion="CONCILIAR_MP",
            detalle={
                "mp_payment_id": identificador,
                "contrato_id": contrato_id,
                "periodo": periodo,
                "monto": str(pago.monto),
            },
            confirmar=False,
        )
        db.session.commit()
    except (IntegrityError, ConflictoError):
        db.session.rollback()
        # Race condition entre dos webhooks simultáneos para el mismo mp_payment_id:
        # si el pago ya fue persistido por el request ganador, devolver duplicado.
        concurrente = pago_service.obtener_pago_por_mp_payment_id(identificador)
        if concurrente is not None:
            if int(concurrente.cuenta_id) != cuenta:
                raise ValueError("El pago pertenece a otra cuenta.")
            enlace_existente = enlace_cobro_service.obtener_por_payment(identificador)
            return {"pago": concurrente, "duplicado": True, "enlace": enlace_existente}
        raise
    except Exception:
        db.session.rollback()
        raise
    return {"pago": pago, "duplicado": False, "enlace": enlace}
