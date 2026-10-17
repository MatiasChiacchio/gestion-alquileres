"""Rutas REST de alertas operativas (/api/alertas).

Delega toda la lógica a alerta_service; prohibido usar db/session aquí.
Fail-closed multi-tenant: sin cuenta de sesión resuelta no se expone nada.
"""
from flask import Blueprint, g, jsonify

from app.services import alerta_service
from app.utils.auth import jwt_required

alerta_bp = Blueprint("alertas", __name__, url_prefix="/api/alertas")


@alerta_bp.route("/", methods=["GET"])
@jwt_required
def listar_alertas():
    """Contratos por vencer/vencidos y saldos del mes de la cuenta."""
    try:
        alertas = alerta_service.obtener_alertas(
            cuenta_id=getattr(g, "cuenta_id", None)
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify({"data": alertas}), 200
