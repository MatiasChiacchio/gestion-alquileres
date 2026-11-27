"""Manejadores centralizados de errores HTTP y excepciones.

Respuestas siempre sanitizadas (Fase 3): cuerpo JSON genérico sin trazas
internas ni detalles del sistema; el detalle va solo a los logs del servidor.

Este módulo solo depende de Flask/Werkzeug: no importa nada de `app.*`,
por lo que no puede generar importaciones circulares.
"""
from flask import jsonify
from werkzeug.exceptions import HTTPException

from app.utils.errores import ErrorDominio


def jsonify_error(mensaje):
    """Cuerpo de error estándar del proyecto: {"error": mensaje}."""
    return jsonify({"error": mensaje})


def registrar_manejadores_errores(app):
    """Registra en `app` los manejadores 400/404/429/500, ErrorDominio y Exception."""

    @app.errorhandler(ErrorDominio)
    def error_dominio(error):
        return jsonify_error(str(error)), error.codigo_http

    @app.errorhandler(400)
    def solicitud_invalida(error):
        return jsonify_error("Solicitud inválida."), 400

    @app.errorhandler(404)
    def recurso_no_encontrado(error):
        return jsonify_error("Recurso no encontrado."), 404

    @app.errorhandler(429)
    def limite_tasa_excedido(error):
        # Captura RateLimitExceeded de Flask-Limiter: cuerpo genérico, sin detalles.
        return jsonify_error("Demasiadas solicitudes. Por favor, intenta de nuevo más tarde."), 429

    @app.errorhandler(413)
    def entidad_demasiado_grande(error):
        # MAX_CONTENT_LENGTH (10 MB) aborta antes del servicio: se responde
        # 400 con el mismo mensaje de validación para no romper el contrato.
        return jsonify_error("El archivo supera el tamaño máximo de 10 MB."), 400

    @app.errorhandler(500)
    def error_interno(error):
        # Traza completa solo en logs del servidor; al cliente, mensaje genérico.
        app.logger.exception("Error interno del servidor: %s", error)
        return jsonify_error("Ocurrió un error interno en el servidor"), 500

    @app.errorhandler(Exception)
    def excepcion_no_controlada(error):
        # Las HTTPException con código propio conservan su estado, sin fugas internas.
        if isinstance(error, HTTPException):
            codigo = error.code or 500
            if codigo >= 500:
                app.logger.exception("Excepción HTTP %s no controlada: %s", codigo, error)
                return jsonify_error("Ocurrió un error interno en el servidor"), codigo
            return jsonify_error(error.name), codigo
        app.logger.exception("Excepción no controlada: %s", error)
        return jsonify_error("Ocurrió un error interno en el servidor"), 500
