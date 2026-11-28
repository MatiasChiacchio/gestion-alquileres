import logging
import os
from logging.handlers import RotatingFileHandler
from pathlib import Path

from flask import Flask, jsonify, request
from flask_sqlalchemy import SQLAlchemy
from flask_cors import CORS
from sqlalchemy import text
from werkzeug.middleware.proxy_fix import ProxyFix
from app.config import Config
from app.extensions import compress, limiter, migrate, security_logger
from app.middlewares import registrar_manejadores_errores
from app.utils.observabilidad import (
    FORMATO_OBSERVABILIDAD,
    FormatoObservabilidad,
    registrar_observabilidad,
)
from app.utils import cache_ttl, db_compat
from app.utils.sanitizacion import texto_seguro_log

db_compat.activar_compatibilidad_ddl()

db = SQLAlchemy()


def _commit_desplegado() -> str:
    """SHA corto del commit en ejecución.

    Render inyecta ``RENDER_GIT_COMMIT`` en cada deploy; fuera de Render se
    reporta ``dev``. Sirve para saber qué versión está viva sin abrir el panel
    ni reconstruir la historia desde los logs de build.
    """
    return (os.getenv("RENDER_GIT_COMMIT") or "dev")[:7]


def _configurar_logs_seguridad():
    """RotatingFileHandler hacia backend/logs/security.log (5 MB, 5 respaldos).

    En producción (Render / FLASK_ENV=production), también emite a stderr para
    que los eventos de seguridad queden en los logs centralizados y no se
    pierdan en el disco efímero del contenedor.
    """
    raiz_backend = Path(__file__).resolve().parent.parent
    directorio_logs = raiz_backend / "logs"
    directorio_logs.mkdir(parents=True, exist_ok=True)
    if security_logger.handlers:
        return
    formato = FormatoObservabilidad(FORMATO_OBSERVABILIDAD)
    manejador = RotatingFileHandler(
        directorio_logs / "security.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    manejador.setLevel(logging.WARNING)
    manejador.setFormatter(formato)
    security_logger.setLevel(logging.WARNING)
    security_logger.addHandler(manejador)
    if os.getenv("FLASK_ENV") == "production" or os.getenv("RENDER"):
        consola = logging.StreamHandler()
        consola.setLevel(logging.WARNING)
        consola.setFormatter(formato)
        security_logger.addHandler(consola)
    security_logger.propagate = False

def _configurar_almacen_adjuntos(app):
    """Fija CARPETA_ADJUNTOS (backend/uploads/contratos/) y la crea.

    Los tests la sobreescriben con un directorio temporal; el servicio
    la crea bajo demanda en cada acceso como segunda garantía.
    """
    raiz_backend = Path(__file__).resolve().parent.parent
    carpeta = app.config.get("CARPETA_ADJUNTOS") or str(raiz_backend / "uploads" / "contratos")
    app.config["CARPETA_ADJUNTOS"] = carpeta
    Path(carpeta).mkdir(parents=True, exist_ok=True)


def _ejecutar_bootstrap_esquema(app):
    """Bootstrap histórico: create_all + saneamientos idempotentes + seeder."""
    with app.app_context():
        try:
            db.create_all()
            from app.services import auth_service

            auth_service.asegurar_esquema_usuarios()
            auth_service.asegurar_esquema_cuentas()
            auth_service.asegurar_usuario_inicial()
            from app.services import (
                contrato_service,
                inquilino_service,
                mercadopago_config_service,
                pago_service,
                propiedad_service,
                propietario_service,
            )

            contrato_service.asegurar_esquema_contratos()
            pago_service.asegurar_esquema_pagos()
            propiedad_service.asegurar_esquema_propiedades()
            propietario_service.asegurar_esquema_propietarios()
            inquilino_service.asegurar_esquema_inquilinos()
            mercadopago_config_service.asegurar_esquema_mercadopago()
            # Backfill final por si alguna tabla histórica aún tiene NULL.
            auth_service.asegurar_esquema_cuentas()
        except Exception as exc:
            app.logger.warning("Aviso: no se pudo inicializar la base de datos: %s", exc)


def create_app(config_class=Config):
    app = Flask(__name__)
    app.config.from_object(config_class)

    hops = int(app.config.get("TRUST_PROXY_HOPS", 0) or 0)
    if hops > 0:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=hops, x_proto=hops, x_host=hops)

    db.init_app(app)
    limiter.init_app(app)
    # Compresión brotli/gzip de respuestas JSON (ver COMPRESS_* en Config).
    compress.init_app(app)
    # Invalida la caché TTL ante cualquier commit (una vez por proceso).
    cache_ttl.registrar_invalidacion_por_sesion()
    # compare_type detecta futuros cambios de tipo de columna en autogenerate.
    migrate.init_app(app, db, compare_type=True)
    _configurar_logs_seguridad()
    registrar_observabilidad(app)
    _configurar_almacen_adjuntos(app)
    CORS(
        app,
        resources={
            r"/api/*": {
                "origins": app.config["CORS_ORIGINS"],
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": ["Content-Type", "Authorization", "X-Request-ID"],
                "expose_headers": ["X-Request-ID"],
                "supports_credentials": True,
            }
        },
    )

    from app.routes import registrar_rutas

    registrar_rutas(app)
    registrar_manejadores_errores(app)
    from app.commands import registrar_comandos

    registrar_comandos(app)

    # Bootstrap de esquema histórico (create_all + saneamientos idempotentes).
    # Se omite con RENTASIMPLE_SKIP_BOOTSTRAP=1 para tooling de migraciones
    # (`flask db migrate` necesita comparar metadata contra una base vacía).
    if os.getenv("RENTASIMPLE_SKIP_BOOTSTRAP") != "1":
        _ejecutar_bootstrap_esquema(app)
    else:
        app.logger.info("Bootstrap de esquema omitido (RENTASIMPLE_SKIP_BOOTSTRAP=1).")

    @app.route("/api/health", methods=["GET"])
    @limiter.exempt
    def health_check():
        try:
            db.session.execute(text("SELECT 1"))
        except Exception as exc:
            # Detalle del driver solo en logs internos; al cliente, JSON estático.
            app.logger.error("Healthcheck: base de datos no disponible: %s", exc)
            return jsonify({"status": "down", "database": "disconnected"}), 503

        return jsonify({"status": "ok", "commit": _commit_desplegado()}), 200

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

    @app.after_request
    def inyectar_cabeceras_seguridad(respuesta):
        """Cabeceras defensivas mínimas (sin alterar caché ni CORS)."""
        respuesta.headers.setdefault("X-Content-Type-Options", "nosniff")
        respuesta.headers.setdefault("X-Frame-Options", "DENY")
        respuesta.headers.setdefault("Referrer-Policy", "no-referrer")
        respuesta.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
        return respuesta

    return app
