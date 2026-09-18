"""Middlewares de la aplicación (manejadores de errores, seguridad)."""
from app.middlewares.error_handlers import registrar_manejadores_errores

__all__ = ["registrar_manejadores_errores"]
