import os
import secrets
from datetime import timedelta
from pathlib import Path
from dotenv import load_dotenv

# Localiza explícitamente el .env en la raíz de backend/
basedir = Path(__file__).resolve().parent
env_file = basedir / ".env" if (basedir / ".env").exists() else basedir.parent / ".env"
load_dotenv(dotenv_path=env_file)

# Validación estricta de SECRET_KEY
_secret = os.getenv("SECRET_KEY", "").strip()
_is_prod = os.getenv("FLASK_ENV") == "production"

# Vigencia por defecto del JWT de sesión: 8 horas, para una jornada de
# trabajo continua sin expulsar al usuario activo. El cierre por
# inactividad lo aplica el frontend (hook useAutoLogout) y el logout
# revoca el token en el servidor. Sobreescribible vía JWT_EXPIRATION_MINUTES.
MINUTOS_VIGENCIA_SESION_DEFECTO = 480

if not _secret or len(_secret) < 32:
    if _is_prod:
        raise RuntimeError("SECRET_KEY no configurada o insegura. Debe contener al menos 32 caracteres.")
    _secret = secrets.token_hex(32)

class Config:
    SECRET_KEY = _secret
    
    SQLALCHEMY_DATABASE_URI = os.getenv(
        "DATABASE_URL", 
        "mysql+pymysql://root:@localhost:3306/gestion_alquileres_db"
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Evita el error WinError 10053 y reconecta sockets cerrados por Laragon/MariaDB
    SQLALCHEMY_ENGINE_OPTIONS = {
        "pool_pre_ping": True,
        "pool_recycle": 280,
    }

    # Orígenes CORS permitidos para el frontend: desarrollo local y
    # producción en Vercel por defecto, más los que aporte CORS_ORIGINS
    # (lista separada por comas, sin comodines). Sin duplicados,
    # preservando el orden.
    CORS_ORIGINS = list(
        dict.fromkeys(
            [
                origen.strip()
                for origen in (
                    os.getenv("CORS_ORIGINS", "").split(",")
                    + [
                        "http://localhost:5173",
                        "http://127.0.0.1:5173",
                        "https://rentasimple.vercel.app",
                    ]
                )
                if origen.strip()
            ]
        )
    )

    # Sesión JWT: vigencia de operativa continua (8 h por defecto), no un
    # cierre por reloj. El cierre por inactividad lo aplica el hook
    # useAutoLogout del frontend y el logout revoca el token en el servidor.
    # Sobreescribible vía JWT_EXPIRATION_MINUTES.
    try:
        _minutos_jwt = int(
            os.getenv("JWT_EXPIRATION_MINUTES", str(MINUTOS_VIGENCIA_SESION_DEFECTO))
            or MINUTOS_VIGENCIA_SESION_DEFECTO
        )
    except (TypeError, ValueError):
        _minutos_jwt = MINUTOS_VIGENCIA_SESION_DEFECTO
    if _minutos_jwt <= 0:
        _minutos_jwt = MINUTOS_VIGENCIA_SESION_DEFECTO
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(minutes=_minutos_jwt)

    # Tope global de cuerpo para adjuntos (defensa en profundidad junto
    # a la validación de 10 MB en contrato_service).
    MAX_CONTENT_LENGTH = 10 * 1024 * 1024

    # Correo vía API HTTP de Resend para recuperación de contraseña y
    # recordatorios (los puertos SMTP salientes están bloqueados en el
    # hosting; no se usa SMTP ni Flask-Mail).
    RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")
    MAIL_FROM = os.getenv("MAIL_FROM", os.getenv("MAIL_DEFAULT_SENDER", "")) or "RentaSimple <notificaciones@rentasimple.app>"
    MAIL_DEFAULT_SENDER = MAIL_FROM

    # URL pública del frontend para armar el enlace de recuperación
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")

    # Mercado Pago: link de pago dinámico en recordatorios (opcional).
    # Sin token, los correos salen igual con los datos de transferencia.
    MERCADOPAGO_ACCESS_TOKEN = os.getenv("MERCADOPAGO_ACCESS_TOKEN", "")

    # Cobros Automatizados por tenant (V1: concepto ALQUILER).
    # MP_APP_ID/SECRET para OAuth; MP_WEBHOOK_SECRET para x-signature;
    # MP_FERNET_KEY (clave Fernet urlsafe-base64) cifra tokens en BD.
    # BACKEND_URL arma la notification_url pública del webhook.
    MP_APP_ID = os.getenv("MP_APP_ID", "")
    MP_APP_SECRET = os.getenv("MP_APP_SECRET", "")
    MP_WEBHOOK_SECRET = os.getenv("MP_WEBHOOK_SECRET", "")
    # Modo permisivo del webhook: SOLO desarrollo/testing local (túneles y
    # Sandbox). Por defecto fail-closed: sin MP_WEBHOOK_SECRET o sin firma
    # válida la notificación se rechaza (403). Nunca habilitar en producción.
    MP_WEBHOOK_PERMISIVO = os.getenv("MP_WEBHOOK_PERMISIVO", "").strip().lower() in (
        "1",
        "true",
        "yes",
        "on",
    )
    MP_FERNET_KEY = os.getenv("MP_FERNET_KEY", "")
    BACKEND_URL = os.getenv("BACKEND_URL", "").rstrip("/")

    # Datos bancarios para transferencia como alternativa de pago.
    # Opcionales: si están vacíos, el correo indica coordinar con la administración.
    TRANSFER_BANCO = os.getenv("TRANSFER_BANCO", "")
    TRANSFER_CBU = os.getenv("TRANSFER_CBU", "")
    TRANSFER_ALIAS = os.getenv("TRANSFER_ALIAS", "")
    TRANSFER_TITULAR = os.getenv("TRANSFER_TITULAR", "")