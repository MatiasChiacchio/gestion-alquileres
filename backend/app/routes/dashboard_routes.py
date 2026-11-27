"""Rutas REST para resumen consolidado del Dashboard (/api/dashboard)."""
from flask import Blueprint, g, jsonify

from app.services import dashboard_service
from app.utils.auth import jwt_required
from app.utils.errores import codigo_http_para_error

dashboard_bp = Blueprint("dashboard", __name__, url_prefix="/api/dashboard")


@dashboard_bp.route("/resumen", methods=["GET"])
@jwt_required
def resumen_dashboard():
    """Retorna el resumen operativo y financiero (si es ADMIN) en un payload único."""
    try:
        usuario = getattr(g, "usuario_actual", None)
        rol = (
            getattr(usuario, "rol", None)
            or getattr(g, "usuario_rol", None)
            or getattr(g, "rol", None)
        )
        resumen = dashboard_service.obtener_resumen_dashboard(
            cuenta_id=getattr(g, "cuenta_id", None),
            rol=rol,
        )
        return jsonify({"data": resumen}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), codigo_http_para_error(exc)
