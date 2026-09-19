"""Órdenes de pago de Mercado Pago (Checkout Pro) para recordatorios.

Crea preferencias de pago y retorna el link de checkout (init_point).
Diseño resiliente: cualquier fallo (sin token, timeout, HTTP no 2xx)
se loguea y retorna None para que el correo salga igual sin el botón.
Cero efectos en la BD local: no registra pagos ni altera saldos.
"""
import logging

import requests
from flask import current_app, has_app_context

_URL_PREFERENCIAS = "https://api.mercadopago.com/checkout/preferences"
_TIMEOUT_SEGUNDOS = 10

logger = logging.getLogger(__name__)


def _token_configurado() -> str:
    """Lee el token sin exponerlo; cadena vacía si falta o no hay contexto."""
    if not has_app_context():
        return ""
    return (current_app.config.get("MERCADOPAGO_ACCESS_TOKEN") or "").strip()


def crear_orden_pago(contrato, saldo_pendiente, periodo: str) -> str | None:
    """Crea la preferencia de pago y retorna el init_point, o None si falla.

    Monto = float(saldo_pendiente); concepto "Alquiler {periodo} -
    {propiedad_direccion}"; payer con email/nombre del inquilino;
    external_reference "CONTRATO_{id}_{periodo}". Nunca lanza excepciones.
    """
    try:
        token = _token_configurado()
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
            "external_reference": f"CONTRATO_{contrato.id}_{periodo}",
        }
        respuesta = requests.post(
            _URL_PREFERENCIAS,
            json=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            timeout=_TIMEOUT_SEGUNDOS,
        )
        if respuesta.status_code not in (200, 201):
            logger.warning(
                "Mercado Pago HTTP %s: %s",
                respuesta.status_code,
                respuesta.text[:300],
            )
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
