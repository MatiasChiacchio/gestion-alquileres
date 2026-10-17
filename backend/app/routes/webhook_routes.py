"""Webhook público de Mercado Pago para conciliación automática.

Sin JWT (MP no tiene sesión): la cuenta se resuelve por ?cuenta_id= con
fallback al enlace por preference_id. Idempotente por mp_payment_id.
Exento de rate limiting estricto para no perder notificaciones.
"""
import logging

from flask import Blueprint, jsonify, request

from app.extensions import limiter
from app.services import conciliacion_service, enlace_cobro_service

logger = logging.getLogger(__name__)

webhook_bp = Blueprint("webhooks", __name__, url_prefix="/api/webhooks")


def _extraer_payment_id(datos: dict) -> str | None:
    """Extrae el payment_id de los formatos vivos de notificación MP."""
    if not isinstance(datos, dict):
        return None
    anidado = datos.get("data")
    if isinstance(anidado, dict) and anidado.get("id") is not None:
        return str(anidado.get("id"))
    for clave in ("id", "data.id", "resource"):
        if clave == "data.id":
            continue
        valor = datos.get(clave)
        if clave == "resource" and isinstance(valor, str) and "/payments/" in valor:
            return valor.rstrip("/").rsplit("/", 1)[-1] or None
        if clave == "id" and valor is not None and str(datos.get("type") or datos.get("topic")) in (
            "payment",
            "payments",
        ):
            return str(valor)
    return None


@webhook_bp.route("/mercadopago", methods=["POST"])
@limiter.exempt
def notificacion_mercadopago():
    """Recibe notificaciones de pago y concilia las aprobadas (ALQUILER)."""
    crudo = request.get_data() or b""
    datos = request.get_json(silent=True) or {}
    tipo = str(datos.get("type") or datos.get("topic") or "").lower()

    # Pings de validación de MP (sin data.id): ACK 200 sin procesar.
    payment_id = _extraer_payment_id(datos)
    preference_id = None
    if isinstance(datos.get("data"), dict):
        preference_id = datos["data"].get("preference_id")
    if payment_id is None:
        if datos.get("id") is not None and "merchant_order" in tipo:
            return jsonify({"ok": True, "ignorado": "merchant_order"}), 200
        return jsonify({"ok": True, "ignorado": "sin payment_id"}), 200
    if tipo and tipo not in ("payment", "payments", "payment.created", "payment.updated"):
        return jsonify({"ok": True, "ignorado": tipo}), 200

    # Resolución de cuenta: query explícita (notification_url) o enlace.
    cuenta_id = request.args.get("cuenta_id")
    try:
        cuenta = int(cuenta_id) if cuenta_id is not None else None
    except (TypeError, ValueError):
        return jsonify({"error": "La cuenta es inválida."}), 400
    if cuenta is None and preference_id:
        enlace = enlace_cobro_service.obtener_por_preferencia(preference_id)
        if enlace is not None:
            cuenta = int(enlace.cuenta_id)
    if cuenta is None:
        return jsonify({"error": "Falta la cuenta del cobro (?cuenta_id=)."}), 400

    # Firma HMAC fail-closed: sin secreto configurado o sin firma válida se
    # rechaza (403). El modo permisivo solo se habilita de forma explícita
    # para desarrollo local (MP_WEBHOOK_PERMISIVO).
    valida = conciliacion_service.verificar_firma_webhook(
        crudo,
        request.headers.get("x-signature"),
        request.headers.get("x-request-id"),
    )
    if not valida:
        logger.warning("Webhook MP con firma inválida | cuenta=%s pago=%s", cuenta, payment_id)
        return jsonify({"error": "Firma del webhook inválida."}), 403

    try:
        resultado = conciliacion_service.conciliar_pago_mp(cuenta, payment_id)
    except ValueError as exc:
        mensaje = str(exc).lower()
        if "otra cuenta" in mensaje:
            return jsonify({"error": str(exc)}), 403
        if "no encontrado" in mensaje or "no tiene" in mensaje and "vincul" in mensaje:
            return jsonify({"error": str(exc)}), 404
        if "aprobado" in mensaje:
            return jsonify({"ok": True, "ignorado": "no aprobado"}), 200
        codigo = 404 if "no encontrad" in mensaje else 400
        return jsonify({"error": str(exc)}), codigo
    pago = resultado["pago"]
    if resultado.get("duplicado"):
        return jsonify({"ok": True, "duplicado": True, "data": pago.to_dict()}), 200
    return jsonify({"ok": True, "data": pago.to_dict()}), 201
