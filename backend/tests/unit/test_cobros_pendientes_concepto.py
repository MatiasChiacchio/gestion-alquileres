"""Bandeja de pendientes con concepto: canon (ALQUILER) y garantía (DEPOSITO).

El contrato activo con canon y depósito impagos expone dos filas
diferenciadas por `concepto`; al saldar el canon solo queda la fila
DEPOSITO (sin período ni mora); sin depósito pactado solo hay ALQUILER.
"""
from datetime import date
from decimal import Decimal

from app import db
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import contrato_service, pago_service

CANON = Decimal("150000.00")
INICIO = date(2026, 9, 1)
FIN = date(2027, 9, 1)


def _alta(db_session, deposito="150000"):
    """Crea cuenta, propiedad, inquilino y contrato vía servicio."""
    from app.models.cuenta import Cuenta

    cuenta = Cuenta(nombre="Cuenta Pendientes", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion="Calle Pendientes 200", precio_base=CANON
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Pen", apellido="Diente", dni="55555555"
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, INICIO, FIN, CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00",
        cuenta_id=cuenta.id, deposito_monto=deposito,
    )


def _filas_contrato(resultado, contrato_id):
    """Filtra las filas de la bandeja de un contrato."""
    return [
        fila for fila in resultado["pendientes"]
        if fila["contrato_id"] == contrato_id
    ]


def test_pendientes_trae_canon_y_deposito_diferenciados(db_session):
    """Contrato nuevo: fila ALQUILER (con período) + fila DEPOSITO (sin)."""
    contrato = _alta(db_session)

    resultado = pago_service.listar_cobros_pendientes(
        "2026-09", cuenta_id=contrato.cuenta_id
    )

    filas = _filas_contrato(resultado, contrato.id)
    assert len(filas) == 2
    por_concepto = {fila["concepto"]: fila for fila in filas}
    alquiler = por_concepto["ALQUILER"]
    assert alquiler["periodo"] == "2026-09"
    assert alquiler["saldo_pendiente"] == 150000.00
    deposito = por_concepto["DEPOSITO"]
    assert deposito["periodo"] is None
    assert deposito["fecha_vencimiento"] is None
    assert deposito["saldo_pendiente"] == 150000.00
    assert deposito["dias_retraso"] == 0
    assert deposito["interes_mora_estimado"] == 0.00
    assert deposito["deposito_monto"] == 150000.00
    db.session.expunge_all()


def test_canon_saldado_solo_queda_deposito(db_session):
    """Canon cubierto: la bandeja conserva solo la garantía pendiente."""
    contrato = _alta(db_session)
    pago_service.registrar_pago(
        contrato.id, "150000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    resultado = pago_service.listar_cobros_pendientes(
        "2026-09", cuenta_id=contrato.cuenta_id
    )

    filas = _filas_contrato(resultado, contrato.id)
    assert len(filas) == 1
    assert filas[0]["concepto"] == "DEPOSITO"
    assert filas[0]["saldo_pendiente"] == 150000.00
    db.session.expunge_all()


def test_sin_deposito_solo_hay_canon(db_session):
    """Contrato neutral (sin garantía): una única fila ALQUILER."""
    contrato = _alta(db_session, deposito=None)

    resultado = pago_service.listar_cobros_pendientes(
        "2026-09", cuenta_id=contrato.cuenta_id
    )

    filas = _filas_contrato(resultado, contrato.id)
    assert len(filas) == 1
    assert filas[0]["concepto"] == "ALQUILER"
    db.session.expunge_all()


def test_deposito_cobrado_sale_de_la_bandeja(db_session):
    """Garantía totalmente cobrada: no genera fila DEPOSITO."""
    contrato = _alta(db_session)
    pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 9, 3), "transferencia",
        cuenta_id=contrato.cuenta_id,
    )

    resultado = pago_service.listar_cobros_pendientes(
        "2026-09", cuenta_id=contrato.cuenta_id
    )

    filas = _filas_contrato(resultado, contrato.id)
    assert len(filas) == 1
    assert filas[0]["concepto"] == "ALQUILER"
    db.session.expunge_all()
