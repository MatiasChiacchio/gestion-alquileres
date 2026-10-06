"""Cifrado simétrico Fernet para tokens de Mercado Pago por tenant.

La clave vive en MP_FERNET_KEY (env, 32 bytes urlsafe-base64). Sin clave
válida el servicio falla cerrado: no se vincula ni se descifra.
"""
from cryptography.fernet import Fernet, InvalidToken
from flask import current_app, has_app_context


def _obtener_fernet() -> Fernet:
    """Construye Fernet desde la configuración; ValueError si falta/inválida."""
    clave = ""
    if has_app_context():
        clave = (current_app.config.get("MP_FERNET_KEY") or "").strip()
    if not clave:
        raise ValueError("Falta configurar MP_FERNET_KEY en el entorno.")
    try:
        return Fernet(clave.encode("utf-8"))
    except (ValueError, TypeError) as exc:
        raise ValueError("MP_FERNET_KEY inválida (debe ser clave Fernet urlsafe-base64).") from exc


def cifrar(valor: str) -> str:
    """Cifra un texto y retorna el token urlsafe como str."""
    if not isinstance(valor, str) or not valor:
        raise ValueError("El valor a cifrar es obligatorio.")
    return _obtener_fernet().encrypt(valor.encode("utf-8")).decode("utf-8")


def descifrar(token_cifrado: str) -> str:
    """Descifra un token Fernet; ValueError si está corrupto o sin clave."""
    if not isinstance(token_cifrado, str) or not token_cifrado.strip():
        raise ValueError("El token cifrado es obligatorio.")
    try:
        return _obtener_fernet().decrypt(token_cifrado.strip().encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("No se pudo descifrar la credencial de Mercado Pago.") from exc
