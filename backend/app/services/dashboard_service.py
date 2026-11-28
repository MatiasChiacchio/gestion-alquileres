"""Servicio de agregación consolidada para el Dashboard operativo."""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, or_, tuple_
from sqlalchemy.orm import joinedload

from app import db
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import alerta_service, pago_service
from app.utils import cache_ttl
from app.utils.errores import ValidacionError
from app.utils.fechas import hoy_local, periodo_corriente_local
from app.utils.formato import formatear_direccion_completa


def _conteo_propiedades_activas(cuenta_id: int) -> dict:
    """Cuenta propiedades activas por estado en una única consulta GROUP BY."""
    filas = (
        db.session.query(Propiedad.estado, func.count(Propiedad.id))
        .filter(
            Propiedad.cuenta_id == cuenta_id,
            or_(Propiedad.activo.is_(True), Propiedad.activo.is_(None)),
        )
        .group_by(Propiedad.estado)
        .all()
    )
    por_estado = {str(estado or ""): int(cant or 0) for estado, cant in filas}
    disponibles = por_estado.get("disponible", 0)
    alquiladas = por_estado.get("alquilada", 0)
    mantenimiento = por_estado.get("mantenimiento", 0)
    total = sum(por_estado.values())
    return {
        "total": total,
        "disponibles": disponibles,
        "alquiladas": alquiladas,
        "mantenimiento": mantenimiento,
    }


def _ultimos_pagos_resumen(cuenta_id: int, limite: int = 5) -> list[dict]:
    """Retorna los últimos pagos vigentes enriquecidos con inmueble, inquilino y estado."""
    filas = (
        Pago.query.filter(
            Pago.cuenta_id == cuenta_id,
            or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
        )
        .options(
            joinedload(Pago.contrato).joinedload(Contrato.propiedad),
            joinedload(Pago.contrato).joinedload(Contrato.inquilino),
        )
        .order_by(Pago.fecha_pago.desc(), Pago.id.desc())
        .limit(limite)
        .all()
    )
    claves_alquiler = {
        (pago.contrato_id, pago.periodo)
        for pago in filas
        if str(getattr(pago, "concepto", None) or "ALQUILER").upper() != "DEPOSITO"
        and pago.periodo
    }
    acumulados_alquiler: dict[tuple[int, str], Decimal] = {}
    if claves_alquiler:
        filas_acum = (
            db.session.query(
                Pago.contrato_id,
                Pago.periodo,
                func.coalesce(
                    func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0
                ),
            )
            .filter(
                Pago.cuenta_id == cuenta_id,
                or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)),
                or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
                tuple_(Pago.contrato_id, Pago.periodo).in_(list(claves_alquiler)),
            )
            .group_by(Pago.contrato_id, Pago.periodo)
            .all()
        )
        acumulados_alquiler = {
            (int(cid), str(per)): Decimal(str(total or 0))
            for cid, per, total in filas_acum
        }

    from app.services import ajuste_service

    ids_contratos_ultimos = list({int(p.contrato_id) for p in filas if p.contrato_id is not None})
    periodos_ultimos = list({str(p.periodo) for p in filas if p.periodo})
    snapshots_mapa = pago_service._cargar_snapshots_por_contratos(
        ids_contratos_ultimos, periodos_ultimos
    )
    ajustes_mapa = ajuste_service.cargar_ajustes_por_contratos(ids_contratos_ultimos)

    resultado = []
    for pago in filas:
        item = pago.to_dict()
        contrato = getattr(pago, "contrato", None)
        item["contrato_numero"] = getattr(contrato, "numero", None) if contrato else None
        propiedad = getattr(contrato, "propiedad", None) if contrato else None
        inquilino = getattr(contrato, "inquilino", None) if contrato else None
        item["propiedad_direccion"] = (
            formatear_direccion_completa(propiedad) if propiedad is not None else None
        )
        item["inquilino_nombre"] = (
            f"{inquilino.nombre} {inquilino.apellido}".strip()
            if inquilino is not None
            else None
        )
        es_deposito = (
            str(getattr(pago, "concepto", None) or "ALQUILER").upper() == "DEPOSITO"
        )
        if es_deposito or contrato is None or not pago.periodo:
            item["periodo_saldado"] = None
        else:
            canon = pago_service._canon_pactado_periodo(
                contrato,
                pago.periodo,
                snapshots_mapa=snapshots_mapa,
                ajustes_mapa=ajustes_mapa,
            )
            acumulado = acumulados_alquiler.get(
                (pago.contrato_id, pago.periodo), Decimal("0.00")
            )
            item["periodo_saldado"] = (
                canon > Decimal("0.00")
                and acumulado >= canon - Decimal("0.01")
            )
        resultado.append(item)
    return resultado


def _resumen_financiero_mes(
    cuenta_id: int,
    periodo: str,
    pendientes_bandeja: dict | None = None,
) -> dict:
    """Calcula KPIs financieros del período en Decimal para usuarios ADMIN."""
    agregados = (
        db.session.query(
            Pago.concepto,
            func.count(Pago.id),
            func.coalesce(func.sum(Pago.monto), 0),
            func.coalesce(
                func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0
            ),
            func.coalesce(func.sum(func.coalesce(Pago.interes_mora, 0)), 0),
        )
        .filter(
            Pago.cuenta_id == cuenta_id,
            Pago.periodo == periodo,
            or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
        )
        .group_by(Pago.concepto)
        .all()
    )
    rec_alq = Decimal("0.00")
    base_alq = Decimal("0.00")
    mora_alq = Decimal("0.00")
    rec_dep = Decimal("0.00")
    cantidad_cobros = 0
    for concepto, cantidad, total, base, mora in agregados:
        cantidad_cobros += int(cantidad or 0)
        conc = str(concepto or "ALQUILER").upper()
        if conc == "DEPOSITO":
            rec_dep += Decimal(str(total or 0))
        else:
            rec_alq += Decimal(str(total or 0))
            base_alq += Decimal(str(base or 0))
            mora_alq += Decimal(str(mora or 0))

    if pendientes_bandeja is None:
        pendientes_bandeja = pago_service.listar_cobros_pendientes(
            periodo, cuenta_id=cuenta_id
        )
    filas_pend_alq = [
        fila
        for fila in pendientes_bandeja.get("pendientes", [])
        if str(fila.get("concepto") or "").upper() == "ALQUILER"
    ]
    pend_alq = sum(
        (Decimal(str(fila["saldo_pendiente"])) for fila in filas_pend_alq),
        Decimal("0.00"),
    )
    parciales_alq = [
        fila
        for fila in filas_pend_alq
        if Decimal(str(fila.get("total_abonado_base") or 0)) > Decimal("0.00")
        and Decimal(str(fila.get("saldo_pendiente") or 0)) > Decimal("0.00")
    ]
    saldo_parciales = sum(
        (Decimal(str(fila["saldo_pendiente"])) for fila in parciales_alq),
        Decimal("0.00"),
    )

    ids_custodia = [
        row[0]
        for row in db.session.query(Contrato.id)
        .filter(
            Contrato.cuenta_id == cuenta_id,
            Contrato.deposito_monto.isnot(None),
            Contrato.deposito_monto > 0,
            or_(
                Contrato.deposito_estado.is_(None),
                ~Contrato.deposito_estado.in_(pago_service.ESTADOS_DEPOSITO_TERMINALES),
            ),
        )
        .all()
    ]
    custodia_por_contrato = pago_service._sumas_deposito_por_contrato(ids_custodia)
    custodia_total = sum(custodia_por_contrato.values(), Decimal("0.00"))

    return {
        "recaudado_mes_alquiler": float(rec_alq),
        "base_mes_alquiler": float(base_alq),
        "mora_mes": float(mora_alq),
        "depositos_mes": float(rec_dep),
        "pendiente_mes_alquiler": float(pend_alq),
        "total_esperado_mes": float(base_alq + pend_alq),
        "depositos_en_custodia_total": float(custodia_total),
        "cantidad_cobros_mes": cantidad_cobros,
        "contratos_parciales_mes": len(parciales_alq),
        "saldo_parciales_mes": float(saldo_parciales),
    }


def _proximos_cobros_operativos(pendientes_bandeja: dict, limite: int = 5) -> list[dict]:
    """Extrae top cobros del período sin mora ni importes financieros (RBAC OPERADOR)."""
    al_dia = [
        fila
        for fila in pendientes_bandeja.get("pendientes", [])
        if int(fila.get("dias_retraso") or 0) == 0 and fila.get("fecha_vencimiento")
    ]
    al_dia.sort(key=lambda fila: str(fila.get("fecha_vencimiento") or ""))
    resultado = []
    for fila in al_dia[:limite]:
        resultado.append(
            {
                "contrato_id": fila.get("contrato_id"),
                "contrato_numero": fila.get("contrato_numero"),
                "propiedad_direccion": fila.get("propiedad_direccion"),
                "propiedad_piso": fila.get("propiedad_piso"),
                "propiedad_numero_depto": fila.get("propiedad_numero_depto"),
                "propiedad_torre": fila.get("propiedad_torre"),
                "inquilino_nombre": fila.get("inquilino_nombre"),
                "fecha_vencimiento": fila.get("fecha_vencimiento"),
                "dias_retraso": 0,
            }
        )
    return resultado


def obtener_resumen_dashboard(
    cuenta_id: int | None = None,
    rol: str | None = None,
) -> dict:
    """Consolida métricas operativas, alertas, depósitos y finanzas (RBAC)."""
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    cuenta = int(cuenta_id)
    rol_norm = str(rol or "OPERADOR").strip().upper()
    clave_cache = ("dashboard", cuenta, rol_norm)
    memo = cache_ttl.obtener(clave_cache)
    if memo is not None:
        return memo

    hoy = hoy_local()
    limite_vencimiento = hoy + timedelta(days=30)
    periodo = periodo_corriente_local()
    propiedades = _conteo_propiedades_activas(cuenta)
    contratos_activos = Contrato.query.filter_by(
        cuenta_id=cuenta, estado="activo"
    ).count()
    por_vencer_30d = (
        Contrato.query.filter_by(cuenta_id=cuenta, estado="activo")
        .filter(
            Contrato.fecha_fin >= hoy,
            Contrato.fecha_fin <= limite_vencimiento,
        )
        .count()
    )
    inquilinos_activos = (
        Inquilino.query.filter_by(cuenta_id=cuenta)
        .filter(or_(Inquilino.activo.is_(True), Inquilino.activo.is_(None)))
        .count()
    )
    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta)
    depositos_pendientes = pago_service.obtener_depositos_pendientes_liquidacion(
        cuenta_id=cuenta
    )
    pendientes_bandeja = pago_service.listar_cobros_pendientes(
        periodo, cuenta_id=cuenta
    )
    proximos_cobros = _proximos_cobros_operativos(pendientes_bandeja, limite=5)
    ultimos_pagos = _ultimos_pagos_resumen(cuenta, limite=5)
    finanzas = (
        _resumen_financiero_mes(cuenta, periodo, pendientes_bandeja=pendientes_bandeja)
        if rol_norm == "ADMIN"
        else None
    )

    resultado = {
        "periodo": periodo,
        "propiedades": propiedades,
        "contratos": {"activos": contratos_activos, "por_vencer_30d": por_vencer_30d},
        "inquilinos": {"activos": inquilinos_activos},
        "alertas": alertas,
        "depositos_pendientes": depositos_pendientes,
        "ultimos_pagos": ultimos_pagos,
        "proximos_cobros": proximos_cobros,
        "finanzas": finanzas,
    }
    cache_ttl.guardar(clave_cache, resultado)
    return resultado
