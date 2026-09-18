import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path

from flask import Flask, jsonify, request
from flask_sqlalchemy import SQLAlchemy
from flask_cors import CORS
from sqlalchemy import text
from werkzeug.exceptions import HTTPException
from app.config import Config
from app.extensions import limiter, security_logger
from app.utils.sanitizacion import texto_seguro_log

db = SQLAlchemy()


def _configurar_logs_seguridad():
    """RotatingFileHandler hacia backend/logs/security.log (5 MB, 5 respaldos)."""
    raiz_backend = Path(__file__).resolve().parent.parent
    directorio_logs = raiz_backend / "logs"
    directorio_logs.mkdir(parents=True, exist_ok=True)
    if security_logger.handlers:
        return
    manejador = RotatingFileHandler(
        directorio_logs / "security.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    manejador.setLevel(logging.WARNING)
    manejador.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    security_logger.setLevel(logging.WARNING)
    security_logger.addHandler(manejador)
    security_logger.propagate = False

def create_app(config_class=Config):
    app = Flask(__name__)
    app.config.from_object(config_class)

    db.init_app(app)
    limiter.init_app(app)
    _configurar_logs_seguridad()
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": app.config["CORS_ORIGINS"],
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": ["Content-Type", "Authorization"],
            }
        },
    )

    from app.routes import registrar_rutas

    registrar_rutas(app)

    with app.app_context():
        try:
            db.create_all()
            from app.services import auth_service

            auth_service.asegurar_esquema_usuarios()
            auth_service.asegurar_usuario_inicial()
            from app.services import contrato_service, pago_service

            contrato_service.asegurar_esquema_contratos()
            pago_service.asegurar_esquema_pagos()
        except Exception as exc:
            print(f"Aviso: no se pudo inicializar la base de datos: {exc}")

    @app.route("/api/health", methods=["GET"])
    def health_check():
        try:
            db.session.execute(text("SELECT 1"))
        except Exception as exc:
            # Detalle del driver solo en logs internos; al cliente, JSON estático.
            app.logger.error("Healthcheck: base de datos no disponible: %s", exc)
            return jsonify({"status": "down", "database": "disconnected"}), 503

        return jsonify({
            "status": "ok",
            "backend": "activo",
            "database": "conectada",
            "message": "Servidor Flask y MariaDB conectados exitosamente"
        }), 200

    @app.errorhandler(404)
    def recurso_no_encontrado(error):
        return jsonify({"error": "Recurso no encontrado."}), 404

    @app.errorhandler(429)
    def limite_tasa_excedido(error):
        # Captura RateLimitExceeded de Flask-Limiter: cuerpo genérico, sin detalles.
        return jsonify({"error": "Demasiadas solicitudes. Por favor, intenta de nuevo más tarde."}), 429

    @app.errorhandler(500)
    def error_interno(error):
        # Traza completa solo en logs del servidor; al cliente, mensaje genérico.
        app.logger.exception("Error interno del servidor: %s", error)
        return jsonify({"error": "Ocurrió un error interno en el servidor"}), 500

    @app.errorhandler(Exception)
    def excepcion_no_controlada(error):
        # Las HTTPException con código propio conservan su estado, sin fugas internas.
        if isinstance(error, HTTPException):
            codigo = error.code or 500
            if codigo >= 500:
                app.logger.exception("Excepción HTTP %s no controlada: %s", codigo, error)
                return jsonify({"error": "Ocurrió un error interno en el servidor"}), codigo
            return jsonify({"error": error.name}), codigo
        app.logger.exception("Excepción no controlada: %s", error)
        return jsonify({"error": "Ocurrió un error interno en el servidor"}), 500

    @app.after_request
    def registrar_eventos_seguridad(respuesta):
        # 429 (tasa excedida) y 403 (rol/permiso insuficiente) con IP y ruta.
        if respuesta.status_code in (403, 429):
            security_logger.warning(
                "Respuesta %s | ip=%s | %s %s",
                respuesta.status_code,
                texto_seguro_log(request.remote_addr),
                texto_seguro_log(request.method),
                texto_seguro_log(request.path),
            )
        return respuesta

    return app