"""Preferencias de Mercado Pago (Checkout Pro) por tenant.

V1: concepto ALQUILER exclusivamente. Montos en Decimal (sin float).
El external_reference canónico es `cuenta_{id}|contrato_{id}|periodo_{YYYY-MM}`.
`crear_orden_pago` legacy se conserva para recordatorios por email.
"""
import logging
import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import requests
from flask import current_app, has_app_context

_URL_PREFERENCIAS = "https://api.mercadopago.com/checkout/preferences"
_URL_PAGOS = "https://api.mercadopago.com/v1/payments"
_TIMEOUT_SEGUNDOS = 10
_PATRON_REFERENCIA = re.compile(r"^cuenta_(\d+)\|contrato_(\d+)\|periodo_(\d{4}-(?:0[1-9]|1[0-2]))$")

logger = logging.getLogger(__name__)


def _token_global() -> str:
    """Token legacy global (fallback); cadena vacía si falta o no hay contexto."""
    if not has_app_context():
        return ""
    return (current_app.config.get("MERCADOPAGO_ACCESS_TOKEN") or "").strip()


def _backend_url() -> str:
    """URL pública del backend para notification_url (respeta proxy en rutas)."""
    if not has_app_context():
        return ""
    return (current_app.config.get("BACKEND_URL") or "").rstrip("/")


def formatear_referencia(cuenta_id: int, contrato_id: int, periodo: str) -> str:
    """Arma el external_reference canónico del cobro."""
    return f"cuenta_{int(cuenta_id)}|contrato_{int(contrato_id)}|periodo_{periodo}"


def parsear_referencia(referencia: str | None) -> dict:
    """Valida y descompone el external_reference; ValueError si es ajeno/inválido."""
    texto = (referencia or "").strip() if isinstance(referencia, str) else ""
    coincidencia = _PATRON_REFERENCIA.match(texto)
    if coincidencia is None:
        raise ValueError("La referencia externa de Mercado Pago es inválida.")
    return {
        "cuenta_id": int(coincidencia.group(1)),
        "contrato_id": int(coincidencia.group(2)),
        "periodo": coincidencia.group(3),
    }


def _monto_decimal(valor) -> Decimal:
    """Convierte a Decimal(12, 2) sin pasar por float."""
    try:
        monto = Decimal(str(valor)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto debe ser un número válido con hasta 2 decimales.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto debe ser mayor a cero.")
    return monto


def _payload_preferencia(contrato, monto_total: Decimal, periodo: str, referencia: str) -> dict:
    """Arma el payload de la preferencia con payer y referencia canónica."""
    inquilino = getattr(contrato, "inquilino", None)
    propiedad = getattr(contrato, "propiedad", None)
    direccion = (getattr(propiedad, "direccion", "") or "").strip() or "Propiedad"
    email = (getattr(inquilino, "email", "") or "").strip()
    nombre = (
        f"{getattr(inquilino, 'nombre', '')} {getattr(inquilino, 'apellido', '')}".strip()
        if inquilino is not None
        else ""
    )
    payload: dict = {
        "items": [
            {
                "title": f"Alquiler {periodo} - {direccion}",
                "quantity": 1,
                "unit_price": float(monto_total),
                "currency_id": "ARS",
            }
        ],
        "payer": {"email": email, "name": nombre},
        "external_reference": referencia,
    }
    base = _backend_url()
    if base:
        payload["notification_url"] = f"{base}/api/webhooks/mercadopago?cuenta_id={contrato.cuenta_id}"
    return payload


def crear_preferencia_cuenta(
    contrato, monto_total, periodo: str, token_cuenta: str
) -> dict:
    """Crea la preferencia con el token del tenant; retorna {preference_id, init_point}.

    Lanza ValueError ante token faltante, monto inválido o HTTP no 2xx.
    """
    token = (token_cuenta or "").strip()
    if not token:
        raise ValueError("La cuenta no tiene Mercado Pago vinculado.")
    total = _monto_decimal(monto_total)
    referencia = formatear_referencia(contrato.cuenta_id, contrato.id, periodo)
    payload = _payload_preferencia(contrato, total, periodo, referencia)
    try:
        respuesta = requests.post(
            _URL_PREFERENCIAS,
            json=payload,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            timeout=_TIMEOUT_SEGUNDOS,
        )
    except requests.RequestException as exc:
        logger.warning("Mercado Pago no disponible (%s): %s", type(exc).__name__, exc)
        raise ValueError("No se pudo contactar a Mercado Pago. Intentá de nuevo.") from exc
    if respuesta.status_code not in (200, 201):
        logger.warning("Mercado Pago HTTP %s: %s", respuesta.status_code, respuesta.text[:300])
        raise ValueError("Mercado Pago rechazó la preferencia de pago.")
    datos = respuesta.json() or {}
    if not datos.get("id") or not datos.get("init_point"):
        raise ValueError("Mercado Pago no devolvió el enlace de pago.")
    return {"preference_id": str(datos.get("id")), "init_point": str(datos.get("init_point"))}


def obtener_pago_mp(mp_payment_id: str, token_cuenta: str) -> dict:
    """Consulta el detalle de un pago en Mercado Pago con el token del tenant."""
    identificador = (mp_payment_id or "").strip()
    if not identificador:
        raise ValueError("El id de pago es obligatorio.")
    if not re.fullmatch(r"\d+", identificador):
        raise ValueError("El id de pago de Mercado Pago es inválido.")
    if not (token_cuenta or "").strip():
        raise ValueError("La cuenta no tiene Mercado Pago vinculado.")
    try:
        respuesta = requests.get(
            f"{_URL_PAGOS}/{identificador}",
            headers={"Authorization": f"Bearer {token_cuenta.strip()}"},
            timeout=_TIMEOUT_SEGUNDOS,
        )
    except requests.RequestException as exc:
        logger.warning("Mercado Pago no disponible (%s): %s", type(exc).__name__, exc)
        raise ValueError("No se pudo consultar el pago en Mercado Pago.") from exc
    if respuesta.status_code != 200:
        logger.warning("MP pago HTTP %s: %s", respuesta.status_code, respuesta.text[:300])
        raise ValueError("El pago no existe en Mercado Pago.")
    return respuesta.json() or {}


def crear_orden_pago(contrato, saldo_pendiente, periodo: str, cuenta_id=None) -> str | None:
    """Compatibilidad legacy para recordatorios por email (resiliente, nunca lanza).

    Aislamiento multi-tenant estricto: con cuenta_id solo se usa el token
    de esa cuenta; si no tiene vinculación activa retorna None sin recurrir
    al token global (un cobro jamás debe dirigirse a otra cuenta). Sin
    cuenta_id conserva el comportamiento histórico con el token global.
    Retorna el init_point o None.
    """
    try:
        token = ""
        referencia = f"CONTRATO_{contrato.id}_{periodo}"
        if cuenta_id is not None:
            try:
                from app.services import mercadopago_config_service

                token = mercadopago_config_service.obtener_token_cuenta(int(cuenta_id))
                referencia = formatear_referencia(int(cuenta_id), contrato.id, periodo)
            except ValueError:
                logger.info(
                    "Mercado Pago sin vinculación en cuenta %s: recordatorio sin botón de pago.",
                    cuenta_id,
                )
                return None
        if not token:
            token = _token_global()
        if not token:
            logger.info("Mercado Pago sin token: recordatorio sin botón de pago.")
            return None
        try:
            monto = float(saldo_pendiente)
        except (TypeError, ValueError):
            logger.warning("Mercado Pago: saldo pendiente inválido: %r", saldo_pendiente)
            return None
        if monto <= 0:
            return None
        inquilino = getattr(contrato, "inquilino", None)
        propiedad = getattr(contrato, "propiedad", None)
        direccion = (getattr(propiedad, "direccion", "") or "").strip() or "Propiedad"
        email = (getattr(inquilino, "email", "") or "").strip()
        nombre = (
            f"{getattr(inquilino, 'nombre', '')} {getattr(inquilino, 'apellido', '')}".strip()
            if inquilino is not None
            else ""
        )
        payload = {
            "items": [
                {
                    "title": f"Alquiler {periodo} - {direccion}",
                    "quantity": 1,
                    "unit_price": monto,
                    "currency_id": "ARS",
                }
            ],
            "payer": {"email": email, "name": nombre},
            "external_reference": referencia,
        }
        # Webhook multi-tenant: con cuenta_id el aviso de MP llega con
        # ?cuenta_id= y la conciliación automática puede rutear el pago.
        # Sin esto el webhook responde 400 y el cobro no se concilia solo.
        base = _backend_url()
        if base and cuenta_id is not None:
            payload["notification_url"] = (
                f"{base}/api/webhooks/mercadopago?cuenta_id={int(cuenta_id)}"
            )
        respuesta = requests.post(
            _URL_PREFERENCIAS,
            json=payload,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            timeout=_TIMEOUT_SEGUNDOS,
        )
        if respuesta.status_code not in (200, 201):
            logger.warning("Mercado Pago HTTP %s: %s", respuesta.status_code, respuesta.text[:300])
            return None
        init_point = (respuesta.json() or {}).get("init_point")
        if not init_point:
            logger.warning("Mercado Pago sin init_point en la respuesta.")
            return None
        return init_point
    except requests.RequestException as exc:
        logger.warning("Mercado Pago no disponible (%s): %s", type(exc).__name__, exc)
        return None
    except (ValueError, TypeError, AttributeError, KeyError) as exc:
        logger.warning("Mercado Pago respuesta inesperada: %s", exc)
        return None
