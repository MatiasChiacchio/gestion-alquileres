"""Cálculo puro del calendario de ajustes IPC sin dependencias de servicios."""
from __future__ import annotations

from datetime import date, datetime

from app.utils.errores import ValidacionError
from app.utils.fechas import hoy_local, sumar_meses

FRECUENCIA_TRIMESTRAL = 3
MAX_CICLOS_PROYECCION = 600


def primer_dia_mes(valor: date) -> date:
    """Normaliza cualquier fecha al primer día de su mes."""
    return date(valor.year, valor.month, 1)


def base_ajuste(contrato) -> date:
    """Fecha base del ciclo: último ajuste o inicio si nunca se ajustó."""
    base = getattr(contrato, "fecha_ultimo_ajuste", None) or getattr(
        contrato, "fecha_inicio", None
    )
    if base is None:
        raise ValidacionError("El contrato no tiene fecha de inicio para calcular el ajuste.")
    if isinstance(base, datetime):
        base = base.date()
    return base


def frecuencia_ajuste(contrato) -> int:
    """Meses entre ajustes (trimestral = 3 por defecto)."""
    try:
        frecuencia = int(
            getattr(contrato, "frecuencia_ajuste_meses", None) or FRECUENCIA_TRIMESTRAL
        )
    except (TypeError, ValueError):
        raise ValidacionError("La frecuencia de ajuste debe ser un entero entre 1 y 12.")
    if frecuencia < 1 or frecuencia > 12:
        raise ValidacionError("La frecuencia de ajuste debe estar entre 1 y 12 meses.")
    return frecuencia


def normalizar_fecha_referencia(fecha_referencia=None) -> date:
    """Resuelve la fecha de referencia del cálculo (hoy local por defecto)."""
    if isinstance(fecha_referencia, datetime):
        return fecha_referencia.date()
    if isinstance(fecha_referencia, date):
        return fecha_referencia
    if isinstance(fecha_referencia, str) and fecha_referencia.strip():
        try:
            return datetime.strptime(fecha_referencia.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            raise ValidacionError("La fecha de referencia debe tener formato YYYY-MM-DD.")
    return hoy_local()


def fecha_ajuste_pendiente(contrato) -> date | None:
    """Ciclo de ajuste no aplicado más antiguo (base + frecuencia)."""
    try:
        base = primer_dia_mes(base_ajuste(contrato))
    except ValueError:
        return None
    return sumar_meses(base, frecuencia_ajuste(contrato))


def fecha_proximo_ajuste(contrato, fecha_referencia=None) -> date | None:
    """Próximo ciclo de ajuste proyectado estrictamente a futuro."""
    pendiente = fecha_ajuste_pendiente(contrato)
    if pendiente is None:
        return None
    hoy = normalizar_fecha_referencia(fecha_referencia)
    frecuencia = frecuencia_ajuste(contrato)
    proxima = pendiente
    for _ in range(MAX_CICLOS_PROYECCION):
        if proxima > hoy:
            return proxima
        proxima = sumar_meses(proxima, frecuencia)
    return proxima


def estado_ajuste_contrato(contrato, fecha_referencia=None) -> dict:
    """Estado completo del ciclo de ajuste IPC listo para serializar."""
    hoy = normalizar_fecha_referencia(fecha_referencia)
    pendiente = fecha_ajuste_pendiente(contrato)
    if pendiente is None:
        return {
            "fecha_base": None,
            "fecha_ajuste_pendiente": None,
            "ajuste_pendiente": False,
            "periodos_pendientes": 0,
            "fecha_proximo_ajuste": None,
        }
    frecuencia = frecuencia_ajuste(contrato)
    periodos = 0
    cursor = pendiente
    for _ in range(MAX_CICLOS_PROYECCION):
        if cursor > hoy:
            break
        periodos += 1
        cursor = sumar_meses(cursor, frecuencia)
    return {
        "fecha_base": base_ajuste(contrato).isoformat(),
        "fecha_ajuste_pendiente": pendiente.isoformat(),
        "ajuste_pendiente": periodos > 0,
        "periodos_pendientes": periodos,
        "fecha_proximo_ajuste": cursor.isoformat(),
    }
