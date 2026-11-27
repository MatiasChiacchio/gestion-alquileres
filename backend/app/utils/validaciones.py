"""Validaciones, helpers multi-tenant, paginación y bloqueo de escritura."""
from __future__ import annotations

import math
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from app import db
from app.utils.errores import NoEncontradoError, ValidacionError

PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def resolver_cuenta_creacion(cuenta_id=None) -> int:
    """Resuelve la cuenta de sesión para altas (fail-closed sin fallback)."""
    if cuenta_id is not None:
        try:
            return int(cuenta_id)
        except (TypeError, ValueError):
            raise ValidacionError("La cuenta es inválida.")
    try:
        from flask import g, has_app_context

        if has_app_context():
            valor = getattr(g, "cuenta_id", None)
            if valor is not None:
                return int(valor)
    except (TypeError, ValueError, RuntimeError):
        pass
    raise ValidacionError("Cuenta de sesión no resuelta.")


def exigir_cuenta_existente(cuenta_id: int) -> None:
    """Exige que la cuenta propietaria exista en base de datos."""
    from app.models.cuenta import Cuenta

    if db.session.get(Cuenta, int(cuenta_id)) is None:
        raise NoEncontradoError(f"Cuenta con id {cuenta_id} no encontrada.")


def convertir_decimal(
    valor,
    nombre_campo: str = "El monto",
    *,
    obligatorio: bool = True,
    permitir_cero: bool = False,
    permitir_negativo: bool = False,
    decimales: str | None = "0.01",
    aceptar_coma: bool = False,
    mensaje_obligatorio: str | None = None,
    mensaje_invalido: str | None = None,
    mensaje_rango: str | None = None,
) -> Decimal | None:
    """Convierte a Decimal finito con redondeo ROUND_HALF_UP y control de rango."""
    es_vacio = valor is None or (isinstance(valor, str) and not valor.strip())
    if es_vacio:
        if not obligatorio:
            return None
        raise ValidacionError(mensaje_obligatorio or f"{nombre_campo} es obligatorio.")
    if isinstance(valor, bool):
        raise ValidacionError(mensaje_invalido or f"{nombre_campo} debe ser un número válido.")
    texto = str(valor).strip()
    if aceptar_coma:
        texto = texto.replace(",", ".")
    try:
        bruto = Decimal(texto)
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValidacionError(
            mensaje_invalido
            or f"{nombre_campo} debe ser un número válido con hasta 2 decimales."
        )
    if not bruto.is_finite():
        raise ValidacionError(
            mensaje_invalido
            or f"{nombre_campo} debe ser un número válido y finito."
        )
    resultado = (
        bruto.quantize(Decimal(decimales), rounding=ROUND_HALF_UP)
        if decimales is not None
        else bruto
    )
    if not permitir_negativo and resultado < Decimal("0.00"):
        raise ValidacionError(
            mensaje_rango or f"{nombre_campo} no puede ser negativo."
        )
    if not permitir_cero and resultado <= Decimal("0.00"):
        raise ValidacionError(
            mensaje_rango or f"{nombre_campo} debe ser mayor a cero."
        )
    return resultado


def convertir_fecha(valor, nombre_campo: str = "La fecha") -> date:
    """Acepta date, datetime o cadena YYYY-MM-DD y retorna date."""
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return valor
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, str):
        try:
            return datetime.strptime(valor.strip(), "%Y-%m-%d").date()
        except ValueError:
            raise ValidacionError(f"{nombre_campo} debe tener formato YYYY-MM-DD.")
    raise ValidacionError(f"{nombre_campo} debe ser una fecha con formato YYYY-MM-DD.")


def validar_email(valor, *, obligatorio: bool = False, maximo: int = 120) -> str | None:
    """Valida formato básico de correo electrónico y longitud."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        if obligatorio:
            raise ValidacionError("El email es obligatorio.")
        return None
    if not isinstance(valor, str):
        raise ValidacionError("El email debe ser texto.")
    limpio = valor.strip()
    if len(limpio) > maximo:
        raise ValidacionError(f"El email no puede superar {maximo} caracteres.")
    if not PATRON_EMAIL.match(limpio):
        raise ValidacionError("El email no tiene un formato válido.")
    return limpio


def bloquear_para_escritura(consulta):
    """Aplica SELECT ... FOR UPDATE cuando el dialecto de BD lo soporta."""
    try:
        nombre_dialecto = db.engine.dialect.name
    except Exception:
        nombre_dialecto = ""
    if nombre_dialecto and nombre_dialecto != "sqlite":
        return consulta.with_for_update()
    return consulta


def leer_paginacion_query(
    args, default_per_page: int = 50, max_per_page: int = 200
) -> tuple[int, int] | None:
    """Lee ?page=&per_page=; retorna None si la petición no solicita paginación."""
    raw_page = args.get("page")
    raw_per_page = args.get("per_page")
    tiene_page = raw_page is not None and str(raw_page).strip() != ""
    tiene_per_page = raw_per_page is not None and str(raw_per_page).strip() != ""
    if not tiene_page and not tiene_per_page:
        return None
    if tiene_page:
        try:
            page = int(str(raw_page).strip())
        except (TypeError, ValueError):
            raise ValidacionError("El parámetro 'page' debe ser un entero positivo.")
    else:
        page = 1
    if tiene_per_page:
        try:
            per_page = int(str(raw_per_page).strip())
        except (TypeError, ValueError):
            raise ValidacionError("El parámetro 'per_page' debe ser un entero positivo.")
    else:
        per_page = default_per_page
    if page < 1:
        raise ValidacionError("El parámetro 'page' debe ser mayor o igual a 1.")
    if per_page < 1 or per_page > max_per_page:
        raise ValidacionError(
            f"El parámetro 'per_page' debe estar entre 1 y {max_per_page}."
        )
    return page, per_page


def paginar_consulta(consulta, page: int, per_page: int) -> tuple[list, dict]:
    """Ejecuta paginación sobre un Query SQLAlchemy y retorna (items, meta)."""
    total = consulta.count()
    items = consulta.offset((page - 1) * per_page).limit(per_page).all()
    paginas = math.ceil(total / per_page) if total else 0
    return items, {
        "total": total,
        "page": page,
        "per_page": per_page,
        "pages": paginas,
    }
