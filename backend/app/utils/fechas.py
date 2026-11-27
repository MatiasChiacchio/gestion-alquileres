"""Utilidades centralizadas de fechas y zona horaria de la aplicación."""
from __future__ import annotations

import os
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone, UTC
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ZONA_HORARIA_DEFECTO = "America/Argentina/Buenos_Aires"
# Respaldo explícito para Argentina (UTC-3 sin horario de verano vigente)
# cuando el entorno Windows carece del paquete `tzdata`.
OFFSET_AR_DEFECTO = timezone(timedelta(hours=-3))


def zona_horaria_app():
    """Retorna la zona horaria configurada (America/Argentina/Buenos_Aires por defecto)."""
    nombre = ""
    try:
        from flask import current_app, has_app_context

        if has_app_context():
            nombre = str(current_app.config.get("APP_TIMEZONE") or "").strip()
    except Exception:
        nombre = ""
    if not nombre:
        nombre = (os.getenv("APP_TIMEZONE") or ZONA_HORARIA_DEFECTO).strip() or ZONA_HORARIA_DEFECTO
    try:
        return ZoneInfo(nombre)
    except (ZoneInfoNotFoundError, KeyError, OSError):
        if nombre.upper() in ("UTC", "ETC/UTC", "GMT"):
            return UTC
        return OFFSET_AR_DEFECTO


def ahora_utc() -> datetime:
    """Fecha y hora actual con zona UTC explícita."""
    return datetime.now(UTC)


def ahora_utc_naive() -> datetime:
    """Fecha y hora UTC actual sin tzinfo para columnas DATETIME legacy."""
    return datetime.now(UTC).replace(tzinfo=None)


def hoy_local() -> date:
    """Fecha calendario vigente según la zona horaria configurada de la app."""
    return datetime.now(zona_horaria_app()).date()


def fecha_local_desde_utc(valor: datetime) -> date:
    """Proyecta un datetime (naive asumido UTC o aware) a la fecha en APP_TIMEZONE."""
    con_zona = valor.replace(tzinfo=UTC) if valor.tzinfo is None else valor
    return con_zona.astimezone(zona_horaria_app()).date()


def periodo_corriente_local() -> str:
    """Período YYYY-MM correspondiente a `hoy_local()`."""
    hoy = hoy_local()
    return f"{hoy.year:04d}-{hoy.month:02d}"


def sumar_meses(base: date, meses: int) -> date:
    """Suma meses calendario preservando el día o recortando al fin de mes real."""
    if isinstance(base, datetime):
        base = base.date()
    total = (base.month - 1) + int(meses)
    anio = base.year + total // 12
    mes = total % 12 + 1
    ultimo_dia = monthrange(anio, mes)[1]
    return date(anio, mes, min(base.day, ultimo_dia))
