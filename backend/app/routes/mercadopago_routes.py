"""Rutas REST para vinculación y enlaces de cobro con Mercado Pago.

Vincular/desvincular: solo ADMIN. Generar preferencia: ADMIN y OPERADOR.
Delega persistencia y llamadas a MP a services/; prohibido usar db/session.
"""
from flask import Blueprint, g, jsonify, request

from app.services import (
    enlace_cobro_service,
    mercadopago_config_service,
)
from app.utils.auth import jwt_required, roles_required
from app.utils.errores import codigo_http_para_error

mercadopago_bp = Blueprint("mercadopago", __name__, url_prefix="/api/mercadopago")


def _codigo_error(exc: ValueError) -> int:
    """404/409 según ErrorDominio o reglas legacy, 400 el resto."""
    return codigo_http_para_error(exc)


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@mercadopago_bp.route("/estado", methods=["GET"])
@jwt_required
def estado_vinculacion():
    """Estado de vinculación de la cuenta (sin tokens)."""
    try:
        estado = mercadopago_config_service.estado_vinculacion(getattr(g, "cuenta_id", None))
        return jsonify({"data": estado}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/oauth-url", methods=["GET"])
@jwt_required
@roles_required("ADMIN")
def url_oauth():
    """URL de autorización OAuth para vincular la cuenta."""
    try:
        url = mercadopago_config_service.url_autorizacion_oauth(
            getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": {"url": url}}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/oauth/callback", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def callback_oauth():
    """Valida state anti-CSRF, intercambia el code OAuth y guarda tokens cifrados."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        config = mercadopago_config_service.vincular_con_codigo(
            datos.get("code"),
            cuenta_id=getattr(g, "cuenta_id", None),
            state=datos.get("state"),
        )
        return jsonify({"data": config.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/vinculacion-manual", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def vinculacion_manual():
    """Fallback sin OAuth: valida y guarda un access_token provisto."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        config = mercadopago_config_service.vincular_manual(
            datos.get("access_token"),
            cuenta_id=getattr(g, "cuenta_id", None),
            public_key=datos.get("public_key"),
        )
        return jsonify({"data": config.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/vinculacion", methods=["DELETE"])
@jwt_required
@roles_required("ADMIN")
def desvincular():
    """Desvincula la cuenta (borrado lógico con purga de tokens)."""
    try:
        mercadopago_config_service.desvincular(cuenta_id=getattr(g, "cuenta_id", None))
        return jsonify({"data": {"desvinculada": True}}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/preferencias", methods=["POST"])
@jwt_required
def crear_preferencia():
    """Genera el link de pago (init_point) para contrato+período (ALQUILER)."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        resultado = enlace_cobro_service.generar_preferencia_cobro(
            datos.get("contrato_id"),
            datos.get("periodo"),
            getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": resultado}), 201
    except ValueError as exc:
        if "vinculado" in str(exc).lower():
            return jsonify({"error": str(exc)}), 409
        return jsonify({"error": str(exc)}), _codigo_error(exc)
