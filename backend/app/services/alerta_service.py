"""Servicio de alertas operativas (contratos por vencer y mora del mes)."""
from datetime import date
from decimal import Decimal

from app.models.contrato import Contrato
from app.services.pago_service import (
    _interes_mora,
    _total_abonado_periodo,
    calcular_mora,
)

DIAS_AVISO_CONTRATO = 60
DIAS_AVISO_PAGO = 5
DIAS_AMARILLO_CONTRATO = 30


def obtener_alertas(cuenta_id: int | None = None) -> dict:
    """Contratos activos por vencer/vencidos y saldos del período actual.

    Con cuenta_id solo considera contratos de esa cuenta (multi-tenant).
    """
    hoy = date.today()
    periodo_actual = hoy.strftime("%Y-%m")

    consulta_base = Contrato.query.filter_by(estado="activo")
    if cuenta_id is not None:
        consulta_base = consulta_base.filter_by(cuenta_id=int(cuenta_id))

    contratos = []
    for contrato in (
        consulta_base.order_by(Contrato.fecha_fin.asc()).all()
    ):
        dias_restantes = (contrato.fecha_fin - hoy).days
        if dias_restantes < 0:
            severidad = "roja"
        elif dias_restantes <= DIAS_AMARILLO_CONTRATO:
            severidad = "amarilla"
        elif dias_restantes <= DIAS_AVISO_CONTRATO:
            severidad = "amarilla"
        else:
            continue
        contratos.append({
            "contrato_id": contrato.id,
            "propiedad_id": contrato.propiedad_id,
            "inquilino_id": contrato.inquilino_id,
            "fecha_fin": contrato.fecha_fin.isoformat(),
            "dias_restantes": dias_restantes,
            "severidad": severidad,
        })

    pagos = []
    consulta_pagos = Contrato.query.filter_by(estado="activo")
    if cuenta_id is not None:
        consulta_pagos = consulta_pagos.filter_by(cuenta_id=int(cuenta_id))
    for contrato in consulta_pagos.all():
        canon = Decimal(str(contrato.monto_mensual))
        abonado = _total_abonado_periodo(contrato.id, periodo_actual)
        saldo = canon - abonado
        if saldo <= Decimal("0.00"):
            continue
        mora = calcular_mora(contrato, periodo_actual, hoy)
        dias_proximos = (mora["fecha_vencimiento"] - hoy).days
        if mora["dias_retraso"] <= 0 and dias_proximos > DIAS_AVISO_PAGO:
            continue
        interes = _interes_mora(saldo, mora["tasa_mora_diaria"], mora["dias_retraso"])
        pagos.append({
            "contrato_id": contrato.id,
            "propiedad_id": contrato.propiedad_id,
            "inquilino_id": contrato.inquilino_id,
            "periodo": periodo_actual,
            "fecha_vencimiento": mora["fecha_vencimiento"].isoformat(),
            "saldo_pendiente": float(saldo),
            "dias_atraso": mora["dias_retraso"],
            "interes_estimado": float(interes),
            "total_estimado": float(saldo + interes),
            "severidad": "roja" if mora["dias_retraso"] > 0 else "amarilla",
        })

    pagos.sort(key=lambda item: (item["severidad"] != "roja", item["fecha_vencimiento"]))
    return {
        "periodo": periodo_actual,
        "contratos": contratos,
        "pagos": pagos,
        "resumen": {
            "contratos_alerta": len(contratos),
            "pagos_alerta": len(pagos),
            "rojas": sum(1 for i in contratos + pagos if i["severidad"] == "roja"),
        },
    }
