"""Rutas REST para Índices Económicos (IPC mensual del INDEC).

Delega toda la persistencia a ajuste_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, g, jsonify, request

from app.services import ajuste_service
from app.utils.auth import jwt_required

indice_bp = Blueprint("indices", __name__, url_prefix="/api/indices")


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@indice_bp.route("/", methods=["GET"])
@jwt_required
def listar_indices():
    """Lista los índices IPC ordenados por período (?tipo=IPC por defecto)."""
    try:
        indices = ajuste_service.listar_indices(
            tipo=request.args.get("tipo") or "IPC"
        )
        return jsonify({"data": [i.to_dict() for i in indices]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@indice_bp.route("/", methods=["POST"])
@jwt_required
def registrar_indice():
    """Carga manual del IPC mensual: {"periodo": "YYYY-MM-DD", "valor_mensual", "tipo"?, "fecha_publicacion"?}.

    Idempotente por (tipo, período): re-cargar un mes pisa el valor
    (corrección de dato provisorio).
    """
    _ = g  # La serie IPC es global; el JWT solo autentica la operación.
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        indice = ajuste_service.registrar_indice(
            tipo=datos.get("tipo", "IPC"),
            periodo=datos.get("periodo"),
            valor_mensual=datos.get("valor_mensual"),
            fecha_publicacion=datos.get("fecha_publicacion"),
        )
        return jsonify({"data": indice.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@indice_bp.route("/sincronizar", methods=["POST"])
@jwt_required
def sincronizar_indices():
    """Sincroniza el IPC desde la API pública de datos argentinos.

    Deriva la variación mensual desde los niveles de la serie oficial.
    502 si la fuente externa no responde o cambia su formato.
    """
    _ = g  # La serie IPC es global; el JWT solo autentica la operación.
    datos = _cuerpo_json() or {}
    try:
        resultado = ajuste_service.sincronizar_ipc_datos_argentina(
            serie_id=datos.get("serie_id") or ajuste_service.SERIE_IPC_DATOS_ARGENTINA
        )
        return jsonify({"data": resultado}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 502
