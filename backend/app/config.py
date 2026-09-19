import os
import secrets
from pathlib import Path
from dotenv import load_dotenv

# Localiza explícitamente el .env en la raíz de backend/
basedir = Path(__file__).resolve().parent
env_file = basedir / ".env" if (basedir / ".env").exists() else basedir.parent / ".env"
load_dotenv(dotenv_path=env_file)

# Validación estricta de SECRET_KEY
_secret = os.getenv("SECRET_KEY", "").strip()
_is_prod = os.getenv("FLASK_ENV") == "production" or os.getenv("FLASK_DEBUG") in ("0", "false", "False")

if not _secret or len(_secret) < 32:
    if _is_prod:
        raise RuntimeError("SECRET_KEY no configurada o insegura. Debe contener al menos 32 caracteres.")
    _secret = _secret or secrets.token_hex(32)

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

    # Orígenes CORS permitidos para el frontend
    CORS_ORIGINS = [
        origin.strip() 
        for origin in os.getenv(
            "CORS_ORIGINS", 
            "http://localhost:5173,http://127.0.0.1:5173"
        ).split(",") 
        if origin.strip()
    ]

    # Correo SMTP para recuperación de contraseña
    MAIL_SERVER = os.getenv("MAIL_SERVER", "smtp.gmail.com")
    MAIL_PORT = int(os.getenv("MAIL_PORT", "587"))
    MAIL_USE_TLS = os.getenv("MAIL_USE_TLS", "true").lower() in ("1", "true", "sí", "si")
    MAIL_USERNAME = os.getenv("MAIL_USERNAME", "")
    MAIL_PASSWORD = os.getenv("MAIL_PASSWORD", "")
    MAIL_DEFAULT_SENDER = os.getenv("MAIL_DEFAULT_SENDER", os.getenv("MAIL_USERNAME", ""))

    # URL pública del frontend para armar el enlace de recuperación
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")

    # Mercado Pago: link de pago dinámico en recordatorios (opcional).
    # Sin token, los correos salen igual con los datos de transferencia.
    MERCADOPAGO_ACCESS_TOKEN = os.getenv("MERCADOPAGO_ACCESS_TOKEN", "")

    # Datos bancarios para transferencia como alternativa de pago.
    # Opcionales: si están vacíos, el correo indica coordinar con la administración.
    TRANSFER_BANCO = os.getenv("TRANSFER_BANCO", "")
    TRANSFER_CBU = os.getenv("TRANSFER_CBU", "")
    TRANSFER_ALIAS = os.getenv("TRANSFER_ALIAS", "")
    TRANSFER_TITULAR = os.getenv("TRANSFER_TITULAR", "")