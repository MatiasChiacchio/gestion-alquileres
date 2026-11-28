"""Servicio de numeración correlativa atómica por cuenta (tenant)."""
from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.pago import Pago
from app.models.secuencia_cuenta import SecuenciaCuenta
from app.utils.validaciones import bloquear_para_escritura

ENTIDAD_PAGO = "pago"
ENTIDAD_CONTRATO = "contrato"

_MODELO_POR_ENTIDAD = {
    ENTIDAD_PAGO: Pago,
    ENTIDAD_CONTRATO: Contrato,
}


def _modelo_entidad(entidad: str):
    """Valida y resuelve el modelo ORM asociado a ``entidad``."""
    clave = (entidad or "").strip().lower()
    modelo = _MODELO_POR_ENTIDAD.get(clave)
    if modelo is None:
        raise ValueError(f"Entidad de secuencia no soportada: {entidad!r}")
    return clave, modelo


def siguiente_numero(cuenta_id: int, entidad: str) -> int:
    """Reserva y devuelve el próximo número correlativo dentro de la transacción actual.

    No ejecuta ``commit()``: participa de la unidad de trabajo del servicio
    llamador, de modo que cualquier ``rollback()`` revierte el incremento sin
    dejar huecos.
    """
    clave, modelo = _modelo_entidad(entidad)
    cuenta = int(cuenta_id)
    secuencia = bloquear_para_escritura(
        SecuenciaCuenta.query.filter_by(cuenta_id=cuenta, entidad=clave)
    ).first()
    if secuencia is not None:
        secuencia.ultimo_numero = int(secuencia.ultimo_numero or 0) + 1
        db.session.flush()
        return secuencia.ultimo_numero

    max_actual = (
        db.session.query(func.coalesce(func.max(modelo.numero), 0))
        .filter(modelo.cuenta_id == cuenta)
        .scalar()
        or 0
    )
    proximo = int(max_actual) + 1
    es_sqlite = db.engine.dialect.name == "sqlite"
    if es_sqlite:
        nueva = SecuenciaCuenta(
            cuenta_id=cuenta,
            entidad=clave,
            ultimo_numero=proximo,
        )
        db.session.add(nueva)
        db.session.flush()
        return nueva.ultimo_numero
    try:
        with db.session.begin_nested():
            nueva = SecuenciaCuenta(
                cuenta_id=cuenta,
                entidad=clave,
                ultimo_numero=proximo,
            )
            db.session.add(nueva)
            db.session.flush()
        return nueva.ultimo_numero
    except IntegrityError:
        secuencia = bloquear_para_escritura(
            SecuenciaCuenta.query.filter_by(cuenta_id=cuenta, entidad=clave)
        ).first()
        if secuencia is None:
            raise
        secuencia.ultimo_numero = int(secuencia.ultimo_numero or 0) + 1
        db.session.flush()
        return secuencia.ultimo_numero


def backfill_numeros_entidad(entidad: str) -> int:
    """Completa ``numero`` en filas con NULL y sincroniza ``secuencias_cuenta``."""
    clave, modelo = _modelo_entidad(entidad)
    pendientes = (
        modelo.query.filter(modelo.numero.is_(None))
        .order_by(modelo.cuenta_id.asc(), modelo.fecha_creacion.asc(), modelo.id.asc())
        .all()
    )
    if not pendientes:
        return 0

    por_cuenta: dict[int, list] = {}
    for fila in pendientes:
        por_cuenta.setdefault(int(fila.cuenta_id), []).append(fila)

    actualizados = 0
    for cuenta, filas in por_cuenta.items():
        max_existente = (
            db.session.query(func.coalesce(func.max(modelo.numero), 0))
            .filter(modelo.cuenta_id == cuenta)
            .scalar()
            or 0
        )
        secuencia = bloquear_para_escritura(
            SecuenciaCuenta.query.filter_by(cuenta_id=cuenta, entidad=clave)
        ).first()
        cursor = max(
            int(max_existente),
            int(secuencia.ultimo_numero or 0) if secuencia is not None else 0,
        )
        for fila in filas:
            cursor += 1
            fila.numero = cursor
            actualizados += 1
        if secuencia is None:
            db.session.add(
                SecuenciaCuenta(
                    cuenta_id=cuenta,
                    entidad=clave,
                    ultimo_numero=cursor,
                )
            )
        else:
            secuencia.ultimo_numero = cursor
    db.session.flush()
    return actualizados
