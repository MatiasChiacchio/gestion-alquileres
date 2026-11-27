"""Rutas REST de auditoría operativa (/api/auditoria, solo ADMIN).

Delega toda la consulta a auditoria_service; prohibido usar db/session aquí.
"""
from flask import Blueprint, g, jsonify, request

from app.services import auditoria_service
from app.utils.auth import jwt_required, roles_required

auditoria_bp = Blueprint("auditoria", __name__, url_prefix="/api/auditoria")


@auditoria_bp.route("/", methods=["GET"])
@jwt_required
@roles_required("ADMIN")
def listar_auditoria():
    """Lista eventos de auditoría de la cuenta con paginación y filtros."""
    try:
        pagina = request.args.get("page", 1)
        por_pagina = request.args.get("per_page", auditoria_service.LIMITE_POR_PAGINA_DEFECTO)
        resultado = auditoria_service.listar_eventos(
            cuenta_id=getattr(g, "cuenta_id", None),
            entidad=request.args.get("entidad"),
            accion=request.args.get("accion"),
            pagina=pagina,
            por_pagina=por_pagina,
        )
        return jsonify(
            {
                "data": [e.to_dict() for e in resultado["items"]],
                "meta": resultado["meta"],
            }
        ), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
