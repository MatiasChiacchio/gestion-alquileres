"""Rutas REST para Índices Económicos (IPC mensual del INDEC).

La serie es global (compartida por todos los tenants) y alimenta el ajuste
del canon de cada contrato: la lectura queda abierta a cualquier usuario
autenticado, pero la carga y la sincronización exigen rol ADMIN.
Delega toda la persistencia a ajuste_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
import logging

from flask import Blueprint, jsonify, request

from app.services import ajuste_service
from app.utils.auth import jwt_required, plataforma_admin_required
from app.utils.http_cache import json_cacheable

logger = logging.getLogger(__name__)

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
        # Serie global y de baja mutación: ETag + caché privada (por sesión)
        # para evitar reenviar el listado completo en cada carga del panel.
        return json_cacheable(
            {"data": [i.to_dict() for i in indices]}, max_age=300
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@indice_bp.route("/", methods=["POST"])
@jwt_required
@plataforma_admin_required
def registrar_indice():
    """Carga manual del IPC mensual: {"periodo": "YYYY-MM-DD", "valor_mensual", "tipo"?, "fecha_publicacion"?}.

    Solo ADMIN de plataforma: la serie es global y afecta a todos los tenants.
    Idempotente por (tipo, período): re-cargar un mes pisa el valor
    (corrección de dato provisorio).
    """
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
@plataforma_admin_required
def sincronizar_indices():
    """Sincroniza el IPC desde la API pública de datos argentinos (solo ADMIN de plataforma).

    Deriva la variación mensual desde los niveles de la serie oficial.
    Cuerpo opcional: {"serie_id"?, "limite_meses"?} con `limite_meses`
    entero 1..120 (defecto 12) o null para la serie completa. Sin
    `serie_id` se usa `SERIE_IPC_ID` del entorno o el ID oficial vigente.
    200 ok · 400 parámetro inválido · 403 sin rol ADMIN · 502 fuente
    caída/formato · 504 timeout de la fuente · 500 inesperado. Siempre JSON.
    """
    datos = _cuerpo_json() or {}
    try:
        limite_meses = _parsear_limite_meses(datos.get("limite_meses", 12))
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    try:
        resultado = ajuste_service.sincronizar_ipc_datos_argentina(
            serie_id=datos.get("serie_id") or ajuste_service.serie_ipc_configurada(),
            limite_meses=limite_meses,
        )
        return jsonify({"data": resultado}), 200
    except ajuste_service.ErrorSincronizacion as exc:
        return jsonify({"error": str(exc), "detalle": exc.detalle}), exc.codigo_http
    except ValueError as exc:
        logger.warning("Sincronización IPC rechazada por formato: %s", exc)
        return jsonify({"error": str(exc)}), 502
    except Exception:
        logger.exception("Fallo no controlado al sincronizar IPC.")
        return jsonify({"error": "Error interno al sincronizar los índices."}), 500


def _parsear_limite_meses(valor):
    """Normaliza `limite_meses` del cuerpo: ausente → 12, null → serie completa."""
    if valor is None:
        return None
    if isinstance(valor, bool) or not isinstance(valor, int):
        raise ValueError("El límite de meses debe ser un entero entre 1 y 120 (o null para la serie completa).")
    if valor < 1 or valor > ajuste_service.LIMITE_MESES_MAXIMO:
        raise ValueError(
            f"El límite de meses debe estar entre 1 y {ajuste_service.LIMITE_MESES_MAXIMO} "
            "(o null para la serie completa)."
        )
    return valor
