"""Servicio de dominio para Pagos.

Registra pagos en Decimal asociados exclusivamente a contratos activos,
con validación de período YYYY-MM y medio de pago. Única capa con
commit() y rollback().
"""
import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.pago import Pago

MEDIOS_PAGO = ("efectivo", "transferencia", "deposito")
_PATRON_PERIODO = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _convertir_monto(valor) -> Decimal:
    """Convierte un monto a Decimal(12, 2) sin usar float."""
    if valor is None:
        raise ValueError("El monto es obligatorio.")
    try:
        monto = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto debe ser un número válido con hasta 2 decimales.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto debe ser mayor a cero.")
    return monto


def _convertir_fecha_pago(valor) -> date:
    """Acepta date o cadena YYYY-MM-DD y retorna date."""
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return valor
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, str):
        try:
            return datetime.strptime(valor.strip(), "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("La fecha de pago debe tener formato YYYY-MM-DD.")
    raise ValueError("La fecha de pago debe ser una fecha con formato YYYY-MM-DD.")


def _validar_periodo(periodo) -> str:
    """Valida el período de facturación con formato YYYY-MM."""
    if not isinstance(periodo, str) or not _PATRON_PERIODO.match(periodo.strip()):
        raise ValueError("El período debe tener formato YYYY-MM (ej. 2026-09).")
    return periodo.strip()


def _validar_medio_pago(medio_pago) -> str:
    """Valida que el medio de pago sea uno de los permitidos."""
    if medio_pago not in MEDIOS_PAGO:
        raise ValueError(f"Medio de pago inválido. Permitidos: {', '.join(MEDIOS_PAGO)}.")
    return medio_pago


def _exigir_contrato_activo(contrato_id: int) -> Contrato:
    """Retorna el contrato si existe y está activo, sino lanza ValueError."""
    contrato = db.session.get(Contrato, contrato_id)
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    if contrato.estado != "activo":
        raise ValueError(
            f"Solo se pueden registrar pagos en contratos activos "
            f"(estado actual: {contrato.estado})."
        )
    return contrato


def listar_pagos(
    contrato_id: int | None = None, periodo: str | None = None
) -> list[Pago]:
    """Lista pagos con filtros opcionales por contrato y período."""
    consulta = Pago.query
    if contrato_id is not None:
        consulta = consulta.filter_by(contrato_id=contrato_id)
    if periodo is not None:
        consulta = consulta.filter_by(periodo=_validar_periodo(periodo))
    return consulta.order_by(Pago.id.asc()).all()


def obtener_pago_por_id(pago_id: int) -> Pago:
    """Obtiene un pago por id o lanza ValueError si no existe."""
    pago = db.session.get(Pago, pago_id)
    if pago is None:
        raise ValueError(f"Pago con id {pago_id} no encontrado.")
    return pago


def registrar_pago(
    contrato_id: int,
    monto,
    fecha_pago,
    periodo: str,
    medio_pago: str,
) -> Pago:
    """Registra un pago en Decimal asociado a un contrato activo."""
    _exigir_contrato_activo(contrato_id)
    monto_decimal = _convertir_monto(monto)
    fecha = _convertir_fecha_pago(fecha_pago)
    periodo_normalizado = _validar_periodo(periodo)
    _validar_medio_pago(medio_pago)

    duplicado = Pago.query.filter_by(
        contrato_id=contrato_id, periodo=periodo_normalizado
    ).first()
    if duplicado is not None:
        raise ValueError(
            f"Ya existe un pago para el contrato {contrato_id} "
            f"en el período {periodo_normalizado}."
        )

    pago = Pago(
        contrato_id=contrato_id,
        monto=monto_decimal,
        fecha_pago=fecha,
        periodo=periodo_normalizado,
        medio_pago=medio_pago,
    )
    try:
        db.session.add(pago)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo registrar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return pago


def actualizar_pago(pago_id: int, datos: dict) -> Pago:
    """Actualiza monto, fecha_pago, periodo y medio_pago con validaciones."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del pago deben ser un diccionario.")
    pago = obtener_pago_por_id(pago_id)
    normalizados = {}

    if "monto" in datos:
        normalizados["monto"] = _convertir_monto(datos.get("monto"))
    if "fecha_pago" in datos:
        normalizados["fecha_pago"] = _convertir_fecha_pago(datos.get("fecha_pago"))
    if "periodo" in datos:
        normalizados["periodo"] = _validar_periodo(datos.get("periodo"))
    if "medio_pago" in datos:
        normalizados["medio_pago"] = _validar_medio_pago(datos.get("medio_pago"))

    if not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")

    periodo_final = normalizados.get("periodo", pago.periodo)
    duplicado = Pago.query.filter_by(
        contrato_id=pago.contrato_id, periodo=periodo_final
    ).filter(Pago.id != pago.id).first()
    if duplicado is not None:
        raise ValueError(
            f"Ya existe un pago para el contrato {pago.contrato_id} "
            f"en el período {periodo_final}."
        )

    for campo, valor in normalizados.items():
        setattr(pago, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo actualizar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return pago


def eliminar_pago(pago_id: int) -> None:
    """Anula un pago registrado eliminándolo por id."""
    pago = obtener_pago_por_id(pago_id)
    try:
        db.session.delete(pago)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
