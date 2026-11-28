"""Extensiones Flask compartidas (patrón Application Factory).

Centraliza el limitador de tasa, las migraciones versionadas y el logger
de seguridad para evitar importaciones circulares: los blueprints importan
desde aquí, nunca desde ``app`` (el factory vive en ``app/__init__.py``).
"""
import logging

from flask import request
from flask_compress import Compress
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_migrate import Migrate

limiter = Limiter(
    key_func=get_remote_address,
    # Cuotas holgadas para desarrollo local (StrictMode + pre-flights paralelos).
    # Los endpoints sensibles conservan sus límites estrictos por ruta.
    # El backend de almacenamiento se configura vía RATELIMIT_STORAGE_URI en Config.
    default_limits=["2000 per day", "500 per hour", "120 per minute"],
)

# Compresión de payloads (brotli/gzip) para respuestas JSON grandes.
# MIME types y umbral se definen en Config: PDF e imágenes quedan fuera
# porque ya vienen comprimidos.
compress = Compress()

# Migraciones versionadas (Alembic). Se inicializa en el factory con
# migrate.init_app(app, db); expone los comandos `flask db ...`.
migrate = Migrate()


@limiter.request_filter
def _ignorar_preflight_cors() -> bool:
    """Los pre-flight CORS nunca consumen cuota ni son bloqueados."""
    return request.method == "OPTIONS"

security_logger = logging.getLogger("gestion_alquileres.security")
