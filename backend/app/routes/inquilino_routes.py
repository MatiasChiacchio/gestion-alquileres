"""Rutas REST para Inquilinos.

Delega toda la persistencia a inquilino_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, g, jsonify, request

from app.services import inquilino_service
from app.utils.auth import jwt_required, roles_required
from app.utils.errores import codigo_http_para_error
from app.utils.validaciones import leer_paginacion_query

inquilino_bp = Blueprint("inquilinos", __name__, url_prefix="/api/inquilinos")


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


@inquilino_bp.route("/", methods=["GET"])
@jwt_required
def listar_inquilinos():
    """Lista los inquilinos de la cuenta (?incluir_inactivos=, ?page=&per_page=)."""
    try:
        pag = leer_paginacion_query(request.args)
        resultado = inquilino_service.listar_inquilinos(
            cuenta_id=getattr(g, "cuenta_id", None),
            incluir_inactivos=_es_verdadero_query(request.args.get("incluir_inactivos")),
            pagina=pag[0] if pag else None,
            por_pagina=pag[1] if pag else None,
        )
        if pag:
            return jsonify(
                {
                    "data": [i.to_dict() for i in resultado["items"]],
                    "meta": resultado["meta"],
                }
            ), 200
        return jsonify({"data": [i.to_dict() for i in resultado]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@inquilino_bp.route("/<int:inquilino_id>", methods=["GET"])
@jwt_required
def obtener_inquilino(inquilino_id: int):
    """Retorna el detalle de un inquilino de la cuenta (404 si es ajeno)."""
    try:
        inquilino = inquilino_service.obtener_inquilino_por_id(
            inquilino_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": inquilino.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@inquilino_bp.route("/", methods=["POST"])
@jwt_required
def crear_inquilino():
    """Crea un inquilino de la cuenta (cuenta_id lo impone la sesión)."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        inquilino = inquilino_service.crear_inquilino(
            datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": inquilino.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@inquilino_bp.route("/<int:inquilino_id>", methods=["PUT"])
@jwt_required
def actualizar_inquilino(inquilino_id: int):
    """Actualiza parcialmente un inquilino de la cuenta."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        inquilino = inquilino_service.actualizar_inquilino(
            inquilino_id, datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": inquilino.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@inquilino_bp.route("/<int:inquilino_id>", methods=["DELETE"])
@jwt_required
@roles_required("ADMIN")
def eliminar_inquilino(inquilino_id: int):
    """Da de baja física con cascada de contratos vacíos (sin pagos).

    409 si tiene contrato activo o contratos con pagos registrados.
    """
    try:
        resultado = inquilino_service.eliminar_inquilino(
            inquilino_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": {"id": inquilino_id, **resultado}}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if "no se puede eliminar" in mensaje.lower() or "no se puede dar de baja" in mensaje.lower():
            return jsonify({"error": mensaje}), 409
        return jsonify({"error": mensaje}), _codigo_error(exc)


@inquilino_bp.route("/<int:inquilino_id>/archivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def archivar_inquilino(inquilino_id: int):
    """Archiva (baja lógica) un inquilino sin contrato activo."""
    try:
        inquilino = inquilino_service.archivar_inquilino(
            inquilino_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": inquilino.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@inquilino_bp.route("/<int:inquilino_id>/reactivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def reactivar_inquilino(inquilino_id: int):
    """Reactiva un inquilino archivado."""
    try:
        inquilino = inquilino_service.reactivar_inquilino(
            inquilino_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": inquilino.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)
