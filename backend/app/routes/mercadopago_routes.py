"""Rutas REST para vinculación y enlaces de cobro con Mercado Pago.

Vincular/desvincular: solo ADMIN. Generar preferencia: ADMIN y OPERADOR.
Delega persistencia y llamadas a MP a services/; prohibido usar db/session.
"""
from decimal import Decimal

from flask import Blueprint, g, jsonify, request

from app.services import (
    conciliacion_service,
    enlace_cobro_service,
    mercadopago_config_service,
    mercadopago_service,
    pago_service,
)
from app.utils.auth import jwt_required, roles_required

mercadopago_bp = Blueprint("mercadopago", __name__, url_prefix="/api/mercadopago")


def _codigo_error(exc: ValueError) -> int:
    """404 si el recurso no existe, 400 para el resto de reglas de negocio."""
    return 404 if "no encontrad" in str(exc).lower() else 400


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
        url = mercadopago_config_service.url_autorizacion_oauth(getattr(g, "cuenta_id", None))
        return jsonify({"data": {"url": url}}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@mercadopago_bp.route("/oauth/callback", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def callback_oauth():
    """Intercambia el code OAuth y guarda los tokens cifrados."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        config = mercadopago_config_service.vincular_con_codigo(
            datos.get("code"), cuenta_id=getattr(g, "cuenta_id", None)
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
    """Genera el link de pago (init_point) para contrato+período (ALQUILER).

    Monto = saldo base + mora estimada a hoy (RF05). Persiste el enlace
    preference_id -> cuenta/contrato/periodo para rutear el webhook.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        contrato_id = datos.get("contrato_id")
        periodo = datos.get("periodo")
        cuenta_id = getattr(g, "cuenta_id", None)
        if cuenta_id is None:
            return jsonify({"error": "Cuenta de sesión no resuelta."}), 400
        try:
            contrato_id = int(contrato_id)
        except (TypeError, ValueError):
            return jsonify({"error": "El contrato es inválido."}), 400
        estado = pago_service.obtener_estado_saldo(contrato_id, periodo, cuenta_id=cuenta_id)
        if estado["saldo_restante"] is not None and float(estado["saldo_restante"]) <= 0:
            return jsonify({"error": f"El período {estado['periodo']} ya se encuentra totalmente saldado."}), 400
        from app.models.contrato import Contrato

        contrato = Contrato.query.filter_by(id=contrato_id, cuenta_id=int(cuenta_id)).first()
        if contrato is None:
            return jsonify({"error": f"Contrato con id {contrato_id} no encontrado."}), 404
        token = mercadopago_config_service.obtener_token_cuenta(int(cuenta_id))
        total = Decimal(str(estado["saldo_restante"])) + Decimal(str(estado["interes_estimado"]))
        base = Decimal(str(estado["saldo_restante"]))
        mora = Decimal(str(estado["interes_estimado"]))
        preferencia = mercadopago_service.crear_preferencia_cuenta(
            contrato, total, estado["periodo"], token
        )
        enlace = enlace_cobro_service.crear_enlace(
            int(cuenta_id),
            contrato.id,
            estado["periodo"],
            preferencia["preference_id"],
            preferencia["init_point"],
            total,
            base,
            mora,
        )
        return jsonify(
            {
                "data": {
                    "init_point": preferencia["init_point"],
                    "preference_id": preferencia["preference_id"],
                    "external_reference": mercadopago_service.formatear_referencia(
                        int(cuenta_id), contrato.id, estado["periodo"]
                    ),
                    "monto_total": float(total),
                    "monto_base": float(base),
                    "interes_estimado": float(mora),
                    "enlace_id": enlace.id,
                }
            }
        ), 201
    except ValueError as exc:
        # Sin vinculación: 409 operativo para que la UI ofrezca vincular.
        if "vinculado" in str(exc).lower():
            return jsonify({"error": str(exc)}), 409
        return jsonify({"error": str(exc)}), _codigo_error(exc)
