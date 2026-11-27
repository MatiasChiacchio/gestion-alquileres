"""Rutas REST para Propietarios (beneficiarios de inmuebles).

Delega toda la persistencia a propietario_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, g, jsonify, request, send_file

from app.services import pdf_service, propietario_service
from app.utils.auth import jwt_required, roles_required
from app.utils.errores import codigo_http_para_error
from app.utils.validaciones import leer_paginacion_query

propietario_bp = Blueprint("propietarios", __name__, url_prefix="/api/propietarios")


def _codigo_error(exc: ValueError) -> int:
    """404 si el recurso no existe, 409 si conflicto/archivado, 400 el resto."""
    codigo = codigo_http_para_error(exc, default=0)
    if codigo:
        return codigo
    if "no se puede" in str(exc).lower():
        return 409
    return 400


def _es_verdadero_query(valor: str | None) -> bool:
    return str(valor or "").strip().lower() in ("1", "true", "si", "sí", "yes")


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@propietario_bp.route("/", methods=["GET"])
@jwt_required
def listar_propietarios():
    """Lista los propietarios de la cuenta (?incluir_inactivos=, ?page=&per_page=)."""
    try:
        pag = leer_paginacion_query(request.args)
        resultado = propietario_service.listar_propietarios(
            cuenta_id=getattr(g, "cuenta_id", None),
            incluir_inactivos=_es_verdadero_query(request.args.get("incluir_inactivos")),
            pagina=pag[0] if pag else None,
            por_pagina=pag[1] if pag else None,
        )
        if pag:
            return jsonify(
                {
                    "data": [p.to_dict(incluir_cantidad=True) for p in resultado["items"]],
                    "meta": resultado["meta"],
                }
            ), 200
        return jsonify(
            {"data": [p.to_dict(incluir_cantidad=True) for p in resultado]}
        ), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>", methods=["GET"])
@jwt_required
def obtener_propietario(propietario_id: int):
    """Retorna el detalle de un propietario de la cuenta (404 si es ajeno)."""
    try:
        propietario = propietario_service.obtener_propietario_por_id(
            propietario_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propietario.to_dict(incluir_cantidad=True)}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/", methods=["POST"])
@jwt_required
def crear_propietario():
    """Crea un propietario de la cuenta (cuenta_id lo impone la sesión)."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        propietario = propietario_service.crear_propietario(
            datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propietario.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>", methods=["PUT"])
@jwt_required
def actualizar_propietario(propietario_id: int):
    """Actualiza parcialmente un propietario de la cuenta."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        propietario = propietario_service.actualizar_propietario(
            propietario_id, datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propietario.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>", methods=["DELETE"])
@jwt_required
@roles_required("ADMIN")
def eliminar_propietario(propietario_id: int):
    """Elimina un propietario sin propiedades asignadas.

    409 si aún tiene inmuebles vinculados (deben desasignarse primero).
    """
    try:
        resultado = propietario_service.eliminar_propietario(
            propietario_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": {"id": propietario_id, **resultado}}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if "no se puede eliminar" in mensaje.lower():
            return jsonify({"error": mensaje}), 409
        return jsonify({"error": mensaje}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>/archivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def archivar_propietario(propietario_id: int):
    """Archiva (baja lógica) un propietario sin propiedades activas."""
    try:
        propietario = propietario_service.archivar_propietario(
            propietario_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": propietario.to_dict(incluir_cantidad=True)}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>/reactivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def reactivar_propietario(propietario_id: int):
    """Reactiva un propietario archivado."""
    try:
        propietario = propietario_service.reactivar_propietario(
            propietario_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": propietario.to_dict(incluir_cantidad=True)}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>/resumen", methods=["GET"])
@jwt_required
def resumen_mensual(propietario_id: int):
    """Rendición mensual de recaudación: ?mes=1-12&anio=2020-2100 (obligatorios)."""
    mes = request.args.get("mes")
    anio = request.args.get("anio")
    if mes is None or anio is None:
        return jsonify(
            {"error": "Los parámetros 'mes' (1-12) y 'anio' (2020-2100) son obligatorios."}
        ), 400
    try:
        resumen = propietario_service.obtener_resumen_mensual_propietario(
            propietario_id, mes, anio, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": resumen}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propietario_bp.route("/<int:propietario_id>/resumen/pdf", methods=["GET"])
@jwt_required
def resumen_mensual_pdf(propietario_id: int):
    """Descarga la liquidación mensual en PDF: ?mes=1-12&anio=2020-2100."""
    mes = request.args.get("mes")
    anio = request.args.get("anio")
    if mes is None or anio is None:
        return jsonify(
            {"error": "Los parámetros 'mes' (1-12) y 'anio' (2020-2100) son obligatorios."}
        ), 400
    try:
        resumen = propietario_service.obtener_resumen_mensual_propietario(
            propietario_id, mes, anio, cuenta_id=getattr(g, "cuenta_id", None)
        )
        buffer = pdf_service.generar_pdf_rendicion_propietario(resumen)
        return send_file(
            buffer,
            mimetype="application/pdf",
            as_attachment=True,
            download_name=f"rendicion_{propietario_id}_{resumen['anio']}_{resumen['mes']:02d}.pdf",
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)
