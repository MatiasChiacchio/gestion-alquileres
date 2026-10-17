"""Servicio de alertas operativas (contratos por vencer, mora y depósitos)."""
from datetime import date, timedelta
from decimal import Decimal

from app.models.contrato import Contrato
from app.services.pago_service import (
    _canon_pactado_periodo,
    _interes_mora,
    _total_abonado_periodo,
    _total_deposito_cobrado,
    calcular_mora,
)

DIAS_AVISO_CONTRATO = 60
DIAS_AVISO_PAGO = 5
DIAS_AMARILLO_CONTRATO = 30
# Tope de histórico para contratos ya finalizados (vencidos sin renovar):
# pasado ese tope dejan de poblar el Centro de Alertas para no generar ruido
# perpetuo. Dentro de la ventana siguen siendo "roja" (requieren gestión).
DIAS_HISTORICO_FINALIZADO = 30


def _direccion_propiedad(contrato) -> str:
    """Dirección de la propiedad del contrato con su unidad (piso/dpto/torre)."""
    propiedad = getattr(contrato, "propiedad", None)
    if propiedad is None:
        return f"Propiedad {getattr(contrato, 'propiedad_id', '')}".strip()
    try:
        from app.services import propiedad_service

        return propiedad_service.direccion_completa(propiedad) or (
            getattr(propiedad, "direccion", None) or f"Propiedad {contrato.propiedad_id}"
        )
    except Exception:
        return getattr(propiedad, "direccion", None) or f"Propiedad {contrato.propiedad_id}"


def obtener_alertas(cuenta_id: int | None = None) -> dict:
    """Contratos activos por vencer/vencidos, saldos del período y depósitos.

    Multi-tenant fail-closed: exige cuenta de sesión resuelta. Sin
    ``cuenta_id`` lanza ValueError (nunca devuelve datos de todos los
    tenants).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    hoy = date.today()
    periodo_actual = hoy.strftime("%Y-%m")
    # Piso de la ventana de histórico: los contratos finalizados con fecha de
    # fin anterior a este límite ya no alertan (terminaron hace demasiado).
    limite_historico_finalizado = hoy - timedelta(days=DIAS_HISTORICO_FINALIZADO)

    consulta_base = Contrato.query.filter_by(estado="activo", cuenta_id=int(cuenta_id))

    contratos = []
    for contrato in (
        consulta_base.order_by(Contrato.fecha_fin.asc()).all()
    ):
        dias_restantes = (contrato.fecha_fin - hoy).days
        if dias_restantes < 0:
            # Finalizado sin renovar: solo alerta si su fecha de fin cae
            # dentro de la ventana reciente (hoy - DIAS_HISTORICO_FINALIZADO
            # .. hoy). Más atrás es histórico y no requiere gestión.
            if contrato.fecha_fin < limite_historico_finalizado:
                continue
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
    consulta_pagos = Contrato.query.filter_by(estado="activo", cuenta_id=int(cuenta_id))
    for contrato in consulta_pagos.all():
        canon = _canon_pactado_periodo(contrato, periodo_actual)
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
            "propiedad_direccion": _direccion_propiedad(contrato),
            "inquilino_id": contrato.inquilino_id,
            "periodo": periodo_actual,
            "fecha_vencimiento": mora["fecha_vencimiento"].isoformat(),
            "mora_desde": mora["mora_desde"].isoformat(),
            "exento_mora_retroactiva": bool(mora["exento_mora_retroactiva"]),
            "saldo_pendiente": float(saldo),
            "dias_atraso": mora["dias_retraso"],
            "interes_estimado": float(interes),
            "total_estimado": float(saldo + interes),
            "severidad": "roja" if mora["dias_retraso"] > 0 else "amarilla",
        })

    pagos.sort(key=lambda item: (item["severidad"] != "roja", item["fecha_vencimiento"]))

    # Depósitos en garantía pendientes de cobro: contratos activos con
    # monto pactado mayor a cero y saldo remanente (cobrado parcial o nulo).
    # Los estados terminales (DEVUELTO/RETENIDO) ya salieron de custodia.
    depositos_pendientes = []
    consulta_depositos = Contrato.query.filter_by(estado="activo", cuenta_id=int(cuenta_id))
    for contrato in consulta_depositos.order_by(Contrato.fecha_inicio.asc()).all():
        if getattr(contrato, "deposito_estado", None) in ("DEVUELTO", "RETENIDO"):
            continue
        bruto = getattr(contrato, "deposito_monto", None)
        if bruto is None:
            continue
        exigible = Decimal(str(bruto))
        if exigible <= Decimal("0.00"):
            continue
        cobrado = _total_deposito_cobrado(contrato.id)
        saldo = exigible - cobrado
        if saldo <= Decimal("0.00"):
            continue
        inquilino = contrato.inquilino
        propiedad = contrato.propiedad
        depositos_pendientes.append({
            "contrato_id": contrato.id,
            "propiedad_id": contrato.propiedad_id,
            "inquilino_id": contrato.inquilino_id,
            "inquilino_nombre": (
                f"{inquilino.nombre} {inquilino.apellido}".strip()
                if inquilino is not None
                else f"ID {contrato.inquilino_id}"
            ),
            "propiedad_direccion": (
                _direccion_propiedad(contrato)
                if propiedad is not None
                else f"ID {contrato.propiedad_id}"
            ),
            "monto_deposito": float(exigible),
            "total_cobrado": float(cobrado),
            "saldo_pendiente": float(saldo),
            "deposito_estado": contrato.deposito_estado,
            "fecha_inicio_contrato": contrato.fecha_inicio.isoformat() if contrato.fecha_inicio else None,
            "severidad": "amarilla",
        })

    # Ajustes trimestrales por IPC: contratos activos que ya cumplieron el
    # ciclo, listos para aplicar o aguardando índices oficiales. Solo lectura.
    try:
        from app.services import ajuste_service

        ajustes_ipc = ajuste_service.contratos_con_ajuste_pendiente(
            cuenta_id=cuenta_id, fecha_referencia=hoy
        )
    except Exception:
        ajustes_ipc = []

    return {
        "periodo": periodo_actual,
        "contratos": contratos,
        "pagos": pagos,
        "depositos_pendientes": depositos_pendientes,
        "ajustes_ipc": ajustes_ipc,
        "resumen": {
            "contratos_alerta": len(contratos),
            "pagos_alerta": len(pagos),
            "depositos_alerta": len(depositos_pendientes),
            "ajustes_alerta": len(ajustes_ipc),
            "rojas": sum(
                1 for i in contratos + pagos + ajustes_ipc if i["severidad"] == "roja"
            ),
        },
    }
