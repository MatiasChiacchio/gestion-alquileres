import os
import secrets
from dotenv import load_dotenv

load_dotenv()

LONGITUD_MINIMA_SECRET_KEY = 32


def _es_produccion() -> bool:
    """Detecta modo productivo (FLASK_ENV=production o debug apagado con FLASK_DEBUG=0)."""
    return os.getenv("FLASK_ENV", "development").lower() == "production" or os.getenv("FLASK_DEBUG", "") == "0"


def _resolver_clave_secreta() -> str:
    """Lee SECRET_KEY solo del entorno; fail-closed en producción, efímera en desarrollo."""
    clave = (os.getenv("SECRET_KEY") or "").strip()
    if clave:
        if len(clave) < LONGITUD_MINIMA_SECRET_KEY:
            raise RuntimeError("SECRET_KEY no configurada o insegura. Debe contener al menos 32 caracteres.")
        return clave
    if _es_produccion():
        raise RuntimeError("SECRET_KEY no configurada o insegura. Debe contener al menos 32 caracteres.")
    print("Advertencia: SECRET_KEY no configurada; se generó una clave efímera solo para desarrollo local.")
    return secrets.token_hex(32)


class Config:
    SECRET_KEY = _resolver_clave_secreta()
    SQLALCHEMY_DATABASE_URI = os.getenv(
        "DATABASE_URL", 
        "mysql+pymysql://root:@localhost:3306/gestion_alquileres_db"
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    # Correo SMTP para recuperación de contraseña (Gmail por defecto).
    MAIL_SERVER = os.getenv("MAIL_SERVER", "smtp.gmail.com")
    MAIL_PORT = int(os.getenv("MAIL_PORT", "587"))
    MAIL_USE_TLS = os.getenv("MAIL_USE_TLS", "true").lower() in ("1", "true", "sí", "si")
    MAIL_USERNAME = os.getenv("MAIL_USERNAME", "")
    MAIL_PASSWORD = os.getenv("MAIL_PASSWORD", "")
    MAIL_DEFAULT_SENDER = os.getenv("MAIL_DEFAULT_SENDER", os.getenv("MAIL_USERNAME", ""))
    # URL pública del frontend para armar el enlace de recuperación.
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    # Orígenes permitidos para CORS (lista blanca, sin comodines ni espacios).
    CORS_ORIGINS = [
        origen.strip()
        for origen in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
        if origen.strip()
    ]