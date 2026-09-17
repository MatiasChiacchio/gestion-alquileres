"""Extensiones Flask compartidas (patrón Application Factory).

Centraliza el limitador de tasa y el logger de seguridad para evitar
importaciones circulares: los blueprints importan desde aquí, nunca desde
``app`` (el factory vive en ``app/__init__.py``).
"""
import logging

from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

limiter = Limiter(
    key_func=get_remote_address,
    default_limits=["200 per day", "50 per hour"],
    storage_uri="memory://",
)

security_logger = logging.getLogger("gestion_alquileres.security")
