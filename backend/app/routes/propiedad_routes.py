"""Rutas REST para Propiedades.

Delega toda la persistencia a propiedad_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, g, jsonify, request

from app.services import propiedad_service
from app.utils.auth import jwt_required, roles_required
from app.utils.errores import codigo_http_para_error
from app.utils.validaciones import leer_paginacion_query

propiedad_bp = Blueprint("propiedades", __name__, url_prefix="/api/propiedades")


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


@propiedad_bp.route("/", methods=["GET"])
@jwt_required
def listar_propiedades():
    """Lista propiedades de la cuenta con filtros SQL y paginación opcional."""
    estado = request.args.get("estado") or None
    tipo = request.args.get("tipo")
    tipo = tipo.strip() if isinstance(tipo, str) and tipo.strip() else None
    try:
        pag = leer_paginacion_query(request.args)
        resultado = propiedad_service.listar_propiedades(
            estado=estado,
            cuenta_id=getattr(g, "cuenta_id", None),
            incluir_inactivos=_es_verdadero_query(request.args.get("incluir_inactivos")),
            tipo=tipo,
            pagina=pag[0] if pag else None,
            por_pagina=pag[1] if pag else None,
        )
        if pag:
            return jsonify(
                {
                    "data": [p.to_dict() for p in resultado["items"]],
                    "meta": resultado["meta"],
                }
            ), 200
        return jsonify({"data": [p.to_dict() for p in resultado]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>", methods=["GET"])
@jwt_required
def obtener_propiedad(propiedad_id: int):
    """Retorna el detalle de una propiedad de la cuenta (404 si es ajena)."""
    try:
        propiedad = propiedad_service.obtener_propiedad_por_id(
            propiedad_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propiedad.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/", methods=["POST"])
@jwt_required
def crear_propiedad():
    """Crea una propiedad de la cuenta (cuenta_id lo impone la sesión)."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        propiedad = propiedad_service.crear_propiedad(
            datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propiedad.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>", methods=["PUT"])
@jwt_required
def actualizar_propiedad(propiedad_id: int):
    """Actualiza parcialmente una propiedad de la cuenta."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        propiedad = propiedad_service.actualizar_propiedad(
            propiedad_id, datos, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propiedad.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>", methods=["PATCH"])
@jwt_required
def actualizar_propiedad_parcial(propiedad_id: int):
    """Actualización parcial (PATCH) de una propiedad de la cuenta.

    Alias del PUT histórico: ambos aceptan un subconjunto de campos. Se
    mantiene PUT por retrocompatibilidad con el frontend existente.
    """
    return actualizar_propiedad(propiedad_id)


@propiedad_bp.route("/<int:propiedad_id>/expensas", methods=["PATCH"])
@jwt_required
def actualizar_expensas_propiedad(propiedad_id: int):
    """Actualiza el monto habitual de expensas de la propiedad.

    El cuerpo debe ser ``{"expensas": <número >= 0>}`` (vacío/null se
    interpreta como 0 = sin expensas). Impacta en los cobros futuros o
    pendientes; los pagos ya registrados no se modifican retroactivamente.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    if "expensas" not in datos:
        return jsonify({"error": "El monto de expensas es obligatorio."}), 400
    monto = datos.get("expensas")
    if monto is None or (isinstance(monto, str) and not monto.strip()):
        monto = 0
    try:
        propiedad = propiedad_service.actualizar_expensas(
            propiedad_id, monto, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": propiedad.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>", methods=["DELETE"])
@jwt_required
@roles_required("ADMIN")
def eliminar_propiedad(propiedad_id: int):
    """Elimina físicamente si no tiene contratos; 409 si tiene historial/activo."""
    try:
        propiedad_service.eliminar_propiedad(
            propiedad_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": {"id": propiedad_id, "eliminado": True}}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if "no se puede eliminar" in mensaje.lower():
            return jsonify({"error": mensaje}), 409
        return jsonify({"error": mensaje}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>/archivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def archivar_propiedad(propiedad_id: int):
    """Archiva (baja lógica) una propiedad sin contrato activo."""
    try:
        propiedad = propiedad_service.archivar_propiedad(
            propiedad_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": propiedad.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@propiedad_bp.route("/<int:propiedad_id>/reactivar", methods=["PATCH"])
@jwt_required
@roles_required("ADMIN")
def reactivar_propiedad(propiedad_id: int):
    """Reactiva una propiedad archivada."""
    try:
        propiedad = propiedad_service.reactivar_propiedad(
            propiedad_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": propiedad.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)
