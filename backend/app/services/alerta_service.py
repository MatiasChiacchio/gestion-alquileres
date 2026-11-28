"""Servicio de alertas operativas (contratos por vencer, mora y depósitos)."""
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import func, or_
from sqlalchemy.orm import joinedload

from app import db
from app.models.contrato import Contrato
from app.models.pago import Pago
from app.services.pago_service import (
    ESTADOS_DEPOSITO_TERMINALES,
    _canon_pactado_periodo,
    _cargar_snapshots_por_contratos,
    _interes_mora,
    _sumas_deposito_por_contrato,
    calcular_mora,
)
from app.utils import cache_ttl
from app.utils.errores import ValidacionError
from app.utils.fechas import hoy_local, sumar_meses
from app.utils.formato import formatear_direccion_completa

DIAS_AVISO_CONTRATO = 60
DIAS_AVISO_PAGO = 5
DIAS_AMARILLO_CONTRATO = 30
# Tope de histórico para contratos ya finalizados (vencidos sin renovar):
# pasado ese tope dejan de poblar el Centro de Alertas para no generar ruido
# perpetuo. Dentro de la ventana siguen siendo "roja" (requieren gestión).
DIAS_HISTORICO_FINALIZADO = 30
MAX_MESES_ARRASTRE_ALERTA = 12


def _direccion_propiedad(contrato) -> str:
    """Dirección de la propiedad del contrato con su unidad (piso/dpto/torre)."""
    propiedad = getattr(contrato, "propiedad", None)
    if propiedad is None:
        return f"Propiedad {getattr(contrato, 'propiedad_id', '')}".strip()
    return formatear_direccion_completa(propiedad) or f"Propiedad {contrato.propiedad_id}"


def _nombre_inquilino(contrato) -> str:
    """Nombre completo del inquilino o etiqueta de respaldo por ID."""
    inquilino = getattr(contrato, "inquilino", None)
    if inquilino is None:
        return f"ID {getattr(contrato, 'inquilino_id', '')}".strip()
    completo = f"{inquilino.nombre} {inquilino.apellido}".strip()
    return completo or f"ID {contrato.inquilino_id}"


def _a_fecha(valor) -> date | None:
    """Normaliza date/datetime a date o retorna None."""
    if valor is None:
        return None
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    return None


def _meses_desde_hasta(desde: date, hasta: date) -> list[str]:
    """Lista de períodos YYYY-MM desde el mes de `desde` hasta `hasta` inclusive."""
    cursor = date(desde.year, desde.month, 1)
    limite = date(hasta.year, hasta.month, 1)
    periodos = []
    while cursor <= limite:
        periodos.append(cursor.strftime("%Y-%m"))
        cursor = sumar_meses(cursor, 1)
    return periodos


def obtener_alertas(cuenta_id: int | None = None) -> dict:
    """Contratos activos por vencer/vencidos, saldos del período/arrastre y depósitos.

    Multi-tenant fail-closed: exige cuenta de sesión resuelta. Sin
    ``cuenta_id`` lanza ValueError (nunca devuelve datos de todos los
    tenants).
    """
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    # Panel de solo lectura sobre toda la cartera: se cachea el resultado ya
    # serializado (TTL corto, invalidado en cada commit del tenant).
    clave_cache = ("alertas", int(cuenta_id))
    memo = cache_ttl.obtener(clave_cache)
    if memo is not None:
        return memo
    hoy = hoy_local()
    periodo_actual = hoy.strftime("%Y-%m")
    inicio_mes_actual = date(hoy.year, hoy.month, 1)
    piso_arrastre = sumar_meses(inicio_mes_actual, -MAX_MESES_ARRASTRE_ALERTA)
    limite_historico_finalizado = hoy - timedelta(days=DIAS_HISTORICO_FINALIZADO)

    activos = (
        Contrato.query.filter_by(estado="activo", cuenta_id=int(cuenta_id))
        .options(joinedload(Contrato.inquilino), joinedload(Contrato.propiedad))
        .all()
    )
    ids_activos = [contrato.id for contrato in activos]
    sumas_deposito = _sumas_deposito_por_contrato(ids_activos)

    contratos = []
    for contrato in sorted(activos, key=lambda c: c.fecha_fin):
        dias_restantes = (contrato.fecha_fin - hoy).days
        if dias_restantes < 0:
            if contrato.fecha_fin < limite_historico_finalizado:
                continue
            severidad = "roja"
            urgencia = "critica"
        elif dias_restantes <= DIAS_AVISO_CONTRATO:
            severidad = "amarilla"
            urgencia = "alta" if dias_restantes <= DIAS_AMARILLO_CONTRATO else "media"
        else:
            continue
        contratos.append({
            "contrato_id": contrato.id,
            "propiedad_id": contrato.propiedad_id,
            "propiedad_direccion": _direccion_propiedad(contrato),
            "inquilino_id": contrato.inquilino_id,
            "inquilino_nombre": _nombre_inquilino(contrato),
            "fecha_fin": contrato.fecha_fin.isoformat(),
            "dias_restantes": dias_restantes,
            "severidad": severidad,
            "urgencia": urgencia,
        })

    # Batch único de pagos vigentes de ALQUILER, snapshots y ajustes IPC en ventana.
    from app.services import ajuste_service

    sumas_por_contrato_periodo: dict[tuple[int, str], Decimal] = {}
    snapshots_mapa: dict[tuple[int, str], Pago] = {}
    ajustes_mapa: dict[int, list] = {}
    if ids_activos:
        periodos_ventana = _meses_desde_hasta(piso_arrastre, inicio_mes_actual)
        filas_pagos = (
            db.session.query(
                Pago.contrato_id,
                Pago.periodo,
                func.coalesce(
                    func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0
                ),
            )
            .filter(
                Pago.contrato_id.in_(ids_activos),
                Pago.periodo.in_(periodos_ventana),
                or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)),
                or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
            )
            .group_by(Pago.contrato_id, Pago.periodo)
            .all()
        )
        sumas_por_contrato_periodo = {
            (int(cid), str(per)): Decimal(str(total or 0))
            for cid, per, total in filas_pagos
        }
        snapshots_mapa = _cargar_snapshots_por_contratos(ids_activos, periodos_ventana)
        ajustes_mapa = ajuste_service.cargar_ajustes_por_contratos(ids_activos)

    pagos = []
    for contrato in activos:
        inicio = _a_fecha(getattr(contrato, "fecha_inicio", None))
        if inicio is not None and inicio.strftime("%Y-%m") > periodo_actual:
            # El contrato aún no comenzó su vigencia en el período actual.
            continue
        creado = _a_fecha(getattr(contrato, "fecha_creacion", None))
        candidatos_piso = [piso_arrastre]
        if inicio is not None:
            candidatos_piso.append(date(inicio.year, inicio.month, 1))
        if creado is not None:
            candidatos_piso.append(date(creado.year, creado.month, 1))
        desde_alerta = min(max(candidatos_piso), inicio_mes_actual)

        for periodo_eval in _meses_desde_hasta(desde_alerta, inicio_mes_actual):
            canon = _canon_pactado_periodo(
                contrato,
                periodo_eval,
                snapshots_mapa=snapshots_mapa,
                ajustes_mapa=ajustes_mapa,
            )
            abonado = sumas_por_contrato_periodo.get(
                (contrato.id, periodo_eval), Decimal("0.00")
            )
            saldo = canon - abonado
            if saldo <= Decimal("0.00"):
                continue
            mora = calcular_mora(contrato, periodo_eval, hoy)
            dias_proximos = (mora["fecha_vencimiento"] - hoy).days
            if mora["dias_retraso"] <= 0 and dias_proximos > DIAS_AVISO_PAGO:
                continue
            interes = _interes_mora(
                saldo, mora["tasa_mora_diaria"], mora["dias_retraso"]
            )
            pagos.append({
                "contrato_id": contrato.id,
                "propiedad_id": contrato.propiedad_id,
                "propiedad_direccion": _direccion_propiedad(contrato),
                "inquilino_id": contrato.inquilino_id,
                "inquilino_nombre": _nombre_inquilino(contrato),
                "periodo": periodo_eval,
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

    depositos_pendientes = []
    for contrato in sorted(activos, key=lambda c: c.fecha_inicio):
        if getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES:
            continue
        bruto = getattr(contrato, "deposito_monto", None)
        if bruto is None:
            continue
        exigible = Decimal(str(bruto))
        if exigible <= Decimal("0.00"):
            continue
        cobrado = sumas_deposito.get(contrato.id, Decimal("0.00"))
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

    resultado = {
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
    cache_ttl.guardar(clave_cache, resultado)
    return resultado
