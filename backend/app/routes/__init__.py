"""Centraliza los Blueprints de la API REST para su registro en el factory."""
from app.routes.alerta_routes import alerta_bp
from app.routes.auditoria_routes import auditoria_bp
from app.routes.auth_routes import auth_bp
from app.routes.cobro_routes import cobro_bp
from app.routes.contrato_routes import contrato_bp
from app.routes.dashboard_routes import dashboard_bp
from app.routes.indice_routes import indice_bp
from app.routes.inquilino_routes import inquilino_bp
from app.routes.mercadopago_routes import mercadopago_bp
from app.routes.pago_routes import pago_bp
from app.routes.propiedad_routes import propiedad_bp
from app.routes.propietario_routes import propietario_bp
from app.routes.usuario_routes import usuario_bp
from app.routes.webhook_routes import webhook_bp

__all__ = [
    "alerta_bp",
    "auditoria_bp",
    "auth_bp",
    "cobro_bp",
    "contrato_bp",
    "dashboard_bp",
    "indice_bp",
    "inquilino_bp",
    "mercadopago_bp",
    "pago_bp",
    "propiedad_bp",
    "propietario_bp",
    "usuario_bp",
    "webhook_bp",
]


def registrar_rutas(app) -> None:
    """Registra los Blueprints de la API en la aplicación Flask."""
    app.register_blueprint(alerta_bp)
    app.register_blueprint(auditoria_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(propiedad_bp)
    app.register_blueprint(propietario_bp)
    app.register_blueprint(inquilino_bp)
    app.register_blueprint(contrato_bp)
    app.register_blueprint(indice_bp)
    app.register_blueprint(pago_bp)
    app.register_blueprint(cobro_bp)
    app.register_blueprint(dashboard_bp)
    app.register_blueprint(mercadopago_bp)
    app.register_blueprint(webhook_bp)
    app.register_blueprint(usuario_bp)
