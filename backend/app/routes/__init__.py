"""Centraliza los Blueprints de la API REST para su registro en el factory."""
from app.routes.contrato_routes import contrato_bp
from app.routes.inquilino_routes import inquilino_bp
from app.routes.pago_routes import pago_bp
from app.routes.propiedad_routes import propiedad_bp

__all__ = ["contrato_bp", "inquilino_bp", "pago_bp", "propiedad_bp"]


def registrar_rutas(app) -> None:
    """Registra los 4 Blueprints de la API en la aplicación Flask."""
    app.register_blueprint(propiedad_bp)
    app.register_blueprint(inquilino_bp)
    app.register_blueprint(contrato_bp)
    app.register_blueprint(pago_bp)
