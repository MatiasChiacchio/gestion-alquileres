"""Vinculación de cuentas de Mercado Pago por tenant (OAuth + manual).

Una fila de configuraciones_mercadopago por cuenta con tokens cifrados Fernet.
Solo ADMIN vincula/desvincula (el control de rol vive en routes/). Única
capa con commit()/rollback() para estas tablas.
"""
import logging
import secrets
from datetime import timedelta
from urllib.parse import urlencode

import jwt
import requests
from sqlalchemy.exc import IntegrityError

from app import db
from app.models.configuracion_mercadopago import ConfiguracionMercadoPago
from app.utils.cifrado import cifrar, descifrar
from app.utils.errores import ConflictoError
from app.utils.fechas import ahora_utc, ahora_utc_naive

logger = logging.getLogger(__name__)

_URL_OAUTH_TOKEN = "https://api.mercadopago.com/oauth/token"
_URL_USUARIO_MP = "https://api.mercadopago.com/users/me"
_TIMEOUT_SEGUNDOS = 10
_MARGEN_REFRESH_MINUTOS = 15
PROPOSITO_OAUTH_MP = "mp-oauth"
MINUTOS_VIGENCIA_OAUTH_MP = 10


def _credenciales_aplicacion() -> tuple[str, str]:
    """Retorna (app_id, app_secret) desde la config; ValueError si faltan."""
    from flask import current_app

    app_id = (current_app.config.get("MP_APP_ID") or "").strip()
    secreto = (current_app.config.get("MP_APP_SECRET") or "").strip()
    if not app_id or not secreto:
        raise ValueError("Falta configurar MP_APP_ID y MP_APP_SECRET en el entorno.")
    return app_id, secreto


def _redirect_uri() -> str:
    """URL de retorno OAuth hacia el frontend (/mp/callback)."""
    from flask import current_app

    base = (current_app.config.get("FRONTEND_URL") or "").rstrip("/") or "http://localhost:5173"
    return f"{base}/mp/callback"


def obtener_configuracion(cuenta_id: int) -> ConfiguracionMercadoPago | None:
    """Retorna la configuración activa de la cuenta o None."""
    return ConfiguracionMercadoPago.query.filter_by(
        cuenta_id=int(cuenta_id), activa=True
    ).first()


def estado_vinculacion(cuenta_id: int) -> dict:
    """Estado público de vinculación (sin tokens) para la UI."""
    config = obtener_configuracion(cuenta_id)
    if config is None:
        return {
            "vinculada": False,
            "mp_user_id": None,
            "activa": False,
            "expira_en": None,
            "fecha_vinculacion": None,
        }
    return {
        "vinculada": True,
        "mp_user_id": config.mp_user_id,
        "activa": bool(config.activa),
        "expira_en": config.expira_en.isoformat() if config.expira_en else None,
        "fecha_vinculacion": config.fecha_actualizacion.isoformat()
        if config.fecha_actualizacion
        else None,
    }


def generar_state_oauth(cuenta_id: int, usuario_id: int | None = None) -> str:
    """Genera un parámetro `state` firmado anti-CSRF (vigencia 10 minutos)."""
    from flask import current_app

    datos = {
        "proposito": PROPOSITO_OAUTH_MP,
        "cuenta_id": int(cuenta_id),
        "usuario_id": int(usuario_id) if usuario_id is not None else None,
        "nonce": secrets.token_hex(16),
        "exp": ahora_utc() + timedelta(minutes=MINUTOS_VIGENCIA_OAUTH_MP),
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def verificar_state_oauth(state: str | None, cuenta_id_esperada: int) -> dict:
    """Verifica firma, propósito, expiración y pertenencia al tenant del `state`."""
    from flask import current_app

    token = (state or "").strip() if isinstance(state, str) else ""
    if not token:
        raise ValueError("Estado de autorización OAuth inválido o ausente.")
    try:
        datos = jwt.decode(token, current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise ValueError("Estado de autorización OAuth inválido o expirado.") from exc
    if datos.get("proposito") != PROPOSITO_OAUTH_MP:
        raise ValueError("Estado de autorización OAuth inválido.")
    try:
        if int(datos.get("cuenta_id")) != int(cuenta_id_esperada):
            raise ValueError("El estado OAuth no corresponde a esta cuenta.")
    except (TypeError, ValueError) as exc:
        raise ValueError("Estado de autorización OAuth inválido.") from exc
    return datos


def url_autorizacion_oauth(cuenta_id: int, usuario_id: int | None = None) -> str:
    """Arma la URL de autorización OAuth de Mercado Pago con state anti-CSRF."""
    app_id, _ = _credenciales_aplicacion()
    redireccion = _redirect_uri()
    state = generar_state_oauth(cuenta_id, usuario_id=usuario_id)
    consulta = urlencode(
        {
            "client_id": app_id,
            "response_type": "code",
            "platform_id": "mp",
            "redirect_uri": redireccion,
            "state": state,
        }
    )
    return f"https://auth.mercadopago.com.ar/authorization?{consulta}"


def _guardar_configuracion(
    cuenta_id: int,
    access_token: str,
    refresh_token: str | None,
    mp_user_id: str | None,
    expira_en_segundos: int | None,
    public_key: str | None = None,
) -> ConfiguracionMercadoPago:
    """Upsert cifrado de la configuración de la cuenta."""
    if not access_token or not access_token.strip():
        raise ValueError("El access_token de Mercado Pago es obligatorio.")
    expira_en = None
    if isinstance(expira_en_segundos, (int, float)) and expira_en_segundos > 0:
        expira_en = ahora_utc_naive() + timedelta(seconds=int(expira_en_segundos))
    config = ConfiguracionMercadoPago.query.filter_by(cuenta_id=int(cuenta_id)).first()
    if config is None:
        config = ConfiguracionMercadoPago(
            cuenta_id=int(cuenta_id),
            access_token_cifrado=cifrar(access_token.strip()),
            activa=True,
        )
        db.session.add(config)
    else:
        config.access_token_cifrado = cifrar(access_token.strip())
        config.activa = True
    if refresh_token:
        config.refresh_token_cifrado = cifrar(refresh_token.strip())
    if mp_user_id is not None:
        config.mp_user_id = str(mp_user_id).strip() or None
    if expira_en is not None:
        config.expira_en = expira_en
    if public_key is not None:
        config.public_key = public_key.strip() or None
    try:
        db.session.flush()
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(cuenta_id),
            entidad="mercadopago",
            entidad_id=config.id,
            accion="VINCULAR",
            detalle={"mp_user_id": config.mp_user_id},
            confirmar=False,
        )
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al guardar vinculación MP (cuenta=%s): %s", cuenta_id, exc.orig)
        raise ConflictoError("No se pudo guardar la vinculación por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return config


def vincular_con_codigo(
    code: str, cuenta_id: int, state: str | None = None
) -> ConfiguracionMercadoPago:
    """Valida state anti-CSRF, intercambia el code OAuth y guarda tokens cifrados."""
    verificar_state_oauth(state, int(cuenta_id))
    codigo = (code or "").strip() if isinstance(code, str) else ""
    if not codigo:
        raise ValueError("El código de autorización es obligatorio.")
    app_id, secreto = _credenciales_aplicacion()
    try:
        respuesta = requests.post(
            _URL_OAUTH_TOKEN,
            json={
                "client_id": app_id,
                "client_secret": secreto,
                "grant_type": "authorization_code",
                "code": codigo,
                "redirect_uri": _redirect_uri(),
            },
            timeout=_TIMEOUT_SEGUNDOS,
        )
    except requests.RequestException as exc:
        logger.warning("MP OAuth no disponible: %s", exc)
        raise ValueError("No se pudo contactar a Mercado Pago. Intentá de nuevo.")
    if respuesta.status_code not in (200, 201):
        logger.warning("MP OAuth HTTP %s: %s", respuesta.status_code, respuesta.text[:300])
        raise ValueError("Código de autorización inválido o expirado.")
    datos = respuesta.json() or {}
    return _guardar_configuracion(
        int(cuenta_id),
        datos.get("access_token", ""),
        datos.get("refresh_token"),
        datos.get("user_id"),
        datos.get("expires_in"),
    )


def vincular_manual(access_token: str, cuenta_id: int, public_key: str | None = None) -> ConfiguracionMercadoPago:
    """Vincula con un access_token provisto por el operador (fallback sin OAuth).

    Valida el token contra GET /users/me antes de persistir.
    """
    token = (access_token or "").strip() if isinstance(access_token, str) else ""
    if not token:
        raise ValueError("El access_token es obligatorio.")
    try:
        respuesta = requests.get(
            _URL_USUARIO_MP,
            headers={"Authorization": f"Bearer {token}"},
            timeout=_TIMEOUT_SEGUNDOS,
        )
    except requests.RequestException as exc:
        logger.warning("MP validación no disponible: %s", exc)
        raise ValueError("No se pudo validar el token en Mercado Pago.")
    if respuesta.status_code != 200:
        raise ValueError("El access_token es inválido (Mercado Pago lo rechazó).")
    mp_user_id = (respuesta.json() or {}).get("id")
    return _guardar_configuracion(int(cuenta_id), token, None, mp_user_id, None, public_key)


def desvincular(cuenta_id: int) -> None:
    """Borrado lógico con purga de tokens: desactiva y elimina cifrados."""
    config = ConfiguracionMercadoPago.query.filter_by(cuenta_id=int(cuenta_id)).first()
    if config is None:
        raise ValueError("La cuenta no tiene vinculación con Mercado Pago.")
    config.activa = False
    config.access_token_cifrado = ""
    config.refresh_token_cifrado = None
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(cuenta_id),
            entidad="mercadopago",
            entidad_id=config.id,
            accion="DESVINCULAR",
            detalle={"mp_user_id": config.mp_user_id},
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise


def _refrescar_token(config: ConfiguracionMercadoPago) -> str:
    """Renueva el access_token con el refresh_token (bajo demanda)."""
    if not config.refresh_token_cifrado:
        raise ValueError("La vinculación expiró y no tiene refresh_token; vinculá de nuevo.")
    app_id, secreto = _credenciales_aplicacion()
    refresco = descifrar(config.refresh_token_cifrado)
    respuesta = requests.post(
        _URL_OAUTH_TOKEN,
        json={
            "client_id": app_id,
            "client_secret": secreto,
            "grant_type": "refresh_token",
            "refresh_token": refresco,
        },
        timeout=_TIMEOUT_SEGUNDOS,
    )
    if respuesta.status_code not in (200, 201):
        raise ValueError("No se pudo renovar la credencial; vinculá de nuevo.")
    datos = respuesta.json() or {}
    nuevo = (datos.get("access_token") or "").strip()
    if not nuevo:
        raise ValueError("No se pudo renovar la credencial; vinculá de nuevo.")
    config.access_token_cifrado = cifrar(nuevo)
    if datos.get("refresh_token"):
        config.refresh_token_cifrado = cifrar(str(datos.get("refresh_token")))
    if datos.get("expires_in"):
        config.expira_en = ahora_utc_naive() + timedelta(seconds=int(datos.get("expires_in")))
    db.session.commit()
    return nuevo


def obtener_token_cuenta(cuenta_id: int) -> str:
    """Retorna el access_token plano de la cuenta (uso interno, nunca a JSON).

    Renueva bajo demanda si expira_en está dentro del margen de 15 minutos.
    """
    config = obtener_configuracion(cuenta_id)
    if config is None or not config.access_token_cifrado:
        raise ValueError("La cuenta no tiene Mercado Pago vinculado.")
    if config.expira_en is not None and config.expira_en - ahora_utc_naive() < timedelta(
        minutes=_MARGEN_REFRESH_MINUTOS
    ):
        try:
            return _refrescar_token(config)
        except requests.RequestException as exc:
            logger.warning("MP refresh no disponible: %s", exc)
            raise ValueError("No se pudo renovar la credencial de Mercado Pago.")
    return descifrar(config.access_token_cifrado)


def asegurar_esquema_mercadopago() -> None:
    """Migración defensiva: crea columnas/tablas MP si faltan (SQLite y MySQL)."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    tablas = set(inspector.get_table_names())
    if "configuraciones_mercadopago" not in tablas or "enlaces_cobro_mercadopago" not in tablas:
        db.create_all()
        tablas = set(inspect(db.engine).get_table_names())
    if "pagos" in tablas:
        existentes = [c["name"] for c in inspector.get_columns("pagos")]
        if "mp_payment_id" not in existentes:
            es_sqlite = db.engine.dialect.name == "sqlite"
            clausula = (
                "ADD COLUMN mp_payment_id VARCHAR(64)"
                if es_sqlite
                else "ADD COLUMN mp_payment_id VARCHAR(64) NULL"
            )
            db.session.execute(text(f"ALTER TABLE pagos {clausula}"))
            db.session.commit()
