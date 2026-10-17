"""Rutas REST para Cobranzas del período.

Bandeja operativa proactiva: expone los saldos pendientes del mes sin
persistir nada. Delega todo el cálculo a pago_service; prohibido usar
db/session en esta capa.
"""
from flask import Blueprint, g, jsonify, request

from app.services import pago_service
from app.utils.auth import jwt_required

cobro_bp = Blueprint("cobros", __name__, url_prefix="/api/cobros")


@cobro_bp.route("/pendientes", methods=["GET"])
@jwt_required
def listar_pendientes():
    """GET /api/cobros/pendientes?periodo=YYYY-MM o ?mes= & ?anio=.

    Sin parámetros retorna el mes corriente. Cada fila trae contrato_id,
    concepto ("ALQUILER" o "DEPOSITO"), inquilino (nombre/teléfono),
    propiedad (dirección con unidad: piso/dpto/torre) y sus campos
    `propiedad_piso`/`propiedad_numero_depto`/`propiedad_torre`, dia_pago,
    canon_base (total pactado: canon + expensas, proporcional si es alta),
    saldo_pendiente, dias_retraso e interes_mora_estimado. Las filas
    ALQUILER agregan el desglose `monto_canon`, `monto_expensas` y
    `monto_total_sugerido` (saldo + mora) más `es_proporcional`/
    `dias_ocupados` y `mora_desde`/`exento_mora_retroactiva` (onboarding:
    contratos cargados después del vencimiento no devengan mora previa al
    alta). Las filas DEPOSITO no traen período ni vencimiento.
    """
    periodo = request.args.get("periodo") or None
    if periodo is None:
        mes = request.args.get("mes")
        anio = request.args.get("anio")
        if mes is not None or anio is not None:
            try:
                mes_entero = int(mes)
                anio_entero = int(anio)
            except (TypeError, ValueError):
                return jsonify({"error": "Los parámetros 'mes' (1-12) y 'anio' (YYYY) deben ser enteros."}), 400
            if not 1 <= mes_entero <= 12 or not 2000 <= anio_entero <= 2100:
                return jsonify({"error": "Los parámetros 'mes' (1-12) y 'anio' (2000-2100) están fuera de rango."}), 400
            periodo = f"{anio_entero:04d}-{mes_entero:02d}"
    try:
        resultado = pago_service.listar_cobros_pendientes(
            periodo, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": resultado}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
