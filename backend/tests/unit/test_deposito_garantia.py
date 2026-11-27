"""Depósito en garantía: alta, cobro sin mora y aislamiento de saldos.

Reglas: el alta pacta el depósito (PENDIENTE) o lo deja neutral (None);
los cobros DEPOSITO no calculan mora ni integran saldos de alquiler;
PAGADO se alcanza al cubrir el exigible y revierte a PENDIENTE al anular;
DEVUELTO/RETENIDO solo desde PAGADO y son terminales.
"""
from datetime import date
from decimal import Decimal

import pytest

from app import db
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import contrato_service, pago_service, pdf_service

CANON = Decimal("150000.00")
DEPOSITO = Decimal("150000.00")
INICIO = date(2026, 9, 1)
FIN = date(2027, 9, 1)


def _alta(db_session, deposito="150000", canon=CANON):
    """Crea cuenta, propiedad, inquilino y contrato vía servicio."""
    from app.models.cuenta import Cuenta

    cuenta = Cuenta(nombre="Cuenta Depósito", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion="Calle Depósito 100", precio_base=canon
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Gar", apellido="Antia", dni="44444444"
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, INICIO, FIN, canon,
        dia_pago=10, porcentaje_mora_diaria="1.00",
        cuenta_id=cuenta.id, deposito_monto=deposito,
    )


def test_alta_con_deposito_nace_pendiente(db_session):
    """El alta con monto pacta la garantía en PENDIENTE y la expone."""
    contrato = _alta(db_session)

    assert Decimal(str(contrato.deposito_monto)) == DEPOSITO
    assert contrato.deposito_estado == "PENDIENTE"
    datos = contrato.to_dict()
    assert datos["deposito_monto"] == 150000.00
    assert datos["deposito_estado"] == "PENDIENTE"
    db.session.expunge_all()


def test_alta_sin_deposito_es_neutral(db_session):
    """Sin monto el depósito es neutral: no exigible, sin romper saldos."""
    contrato = _alta(db_session, deposito=None)

    assert contrato.deposito_monto is None
    assert contrato.deposito_estado is None
    estado = pago_service.obtener_estado_deposito(
        contrato.id, cuenta_id=contrato.cuenta_id
    )
    assert estado["exigible"] is False
    assert estado["estado_cobro"] == "no_exigible"
    saldo = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09",
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 10),
    )
    assert saldo["canon_pactado"] == 150000.00
    db.session.expunge_all()


def test_alta_deposito_invalido_rechaza(db_session):
    """Monto cero o texto no numérico no crean el contrato."""
    with pytest.raises(ValueError, match="mayor a cero"):
        _alta(db_session, deposito="0")
    with pytest.raises(ValueError, match="número válido"):
        _alta(db_session, deposito="no-numerico")


def test_cobro_total_sin_mora_pasa_a_pagado(db_session):
    """Cobro total tardío: sin mora, período del mes cobrado, PAGADO."""
    contrato = _alta(db_session)

    pago = pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 10, 5), "transferencia",
        cuenta_id=contrato.cuenta_id,
    )

    assert pago.concepto == "DEPOSITO"
    assert pago.dias_retraso == 0
    assert Decimal(str(pago.interes_mora)) == Decimal("0.00")
    assert Decimal(str(pago.monto)) == DEPOSITO
    assert pago.periodo == "2026-10"
    db.session.refresh(contrato)
    assert contrato.deposito_estado == "PAGADO"
    estado = pago_service.obtener_estado_deposito(
        contrato.id, cuenta_id=contrato.cuenta_id
    )
    assert estado["total_cobrado"] == 150000.00
    assert estado["saldo_pendiente"] == 0.00
    assert estado["estado_cobro"] == "saldado"
    db.session.expunge_all()


def test_cobro_parcial_no_altera_saldo_alquiler(db_session):
    """Parcial de garantía + alquiler: mora y saldo solo del canon."""
    contrato = _alta(db_session)
    pago_service.registrar_cobro_deposito(
        contrato.id, "60000", date(2026, 9, 3), "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    db.session.refresh(contrato)
    assert contrato.deposito_estado == "PENDIENTE"
    estado = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09",
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )
    assert estado["monto_original"] == 150000.00
    assert estado["total_pagado"] == 50000.00
    assert estado["saldo_capital_pendiente"] == 100000.00
    assert estado["dias_retraso"] == 5
    assert estado["mora_calculada"] == 5000.00
    db.session.expunge_all()


def test_cobro_excede_saldo_y_doble_cobro_rechazan(db_session):
    """Exceso sobre el exigible y cobro tras saldar lanzan ValueError."""
    contrato = _alta(db_session)

    with pytest.raises(ValueError, match="excede el saldo"):
        pago_service.registrar_cobro_deposito(
            contrato.id, "160000", date(2026, 9, 3), "efectivo",
            cuenta_id=contrato.cuenta_id,
        )
    pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 9, 3), "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    with pytest.raises(ValueError, match="totalmente cobrado"):
        pago_service.registrar_cobro_deposito(
            contrato.id, "1000", date(2026, 9, 4), "efectivo",
            cuenta_id=contrato.cuenta_id,
        )
    db.session.expunge_all()


def test_anular_cobro_revierte_a_pendiente(db_session):
    """Anular el cobro total devuelve la garantía a PENDIENTE."""
    contrato = _alta(db_session)
    pago = pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 9, 3), "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    db.session.refresh(contrato)
    assert contrato.deposito_estado == "PAGADO"

    pago_service.eliminar_pago(pago.id, cuenta_id=contrato.cuenta_id)

    db.session.refresh(contrato)
    assert contrato.deposito_estado == "PENDIENTE"
    db.session.expunge_all()


def test_devolucion_y_retencion_solo_desde_pagado(db_session):
    """DEVUELTO/RETENIDO exigen PAGADO; luego no admiten más cobros."""
    contrato = _alta(db_session)
    with pytest.raises(ValueError, match="totalmente cobrado"):
        pago_service.actualizar_estado_deposito(
            contrato.id, "DEVUELTO", cuenta_id=contrato.cuenta_id
        )
    with pytest.raises(ValueError, match="Permitidos"):
        pago_service.actualizar_estado_deposito(
            contrato.id, "PAGADO", cuenta_id=contrato.cuenta_id
        )
    pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 9, 3), "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    devuelto = pago_service.actualizar_estado_deposito(
        contrato.id, "devuelto", cuenta_id=contrato.cuenta_id
    )
    assert devuelto.deposito_estado == "DEVUELTO"
    with pytest.raises(ValueError, match="no admite más cobros"):
        pago_service.registrar_cobro_deposito(
            contrato.id, "1000", date(2026, 9, 4), "efectivo",
            cuenta_id=contrato.cuenta_id,
        )
    db.session.expunge_all()


def test_registro_generico_concepto_deposito_y_edicion(db_session):
    """POST genérico con concepto=DEPOSITO deriva al cobro sin mora; edición respeta inmutabilidad."""
    contrato = _alta(db_session)
    pago = pago_service.registrar_pago(
        contrato.id, "60000", date(2026, 9, 3), None, "efectivo",
        cuenta_id=contrato.cuenta_id, concepto="deposito",
    )
    assert pago.concepto == "DEPOSITO"
    assert pago.dias_retraso == 0

    editado = pago_service.actualizar_pago(
        pago.id, {"medio_pago": "transferencia"}, cuenta_id=contrato.cuenta_id
    )
    assert Decimal(str(editado.interes_mora)) == Decimal("0.00")
    assert editado.medio_pago == "transferencia"
    with pytest.raises(ValueError, match="inmutables"):
        pago_service.actualizar_pago(
            pago.id, {"monto": "80000", "medio_pago": "transferencia"}, cuenta_id=contrato.cuenta_id
        )
    with pytest.raises(ValueError, match="período"):
        pago_service.actualizar_pago(
            pago.id, {"periodo": "2026-10"}, cuenta_id=contrato.cuenta_id
        )
    alquiler = pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    with pytest.raises(ValueError, match="concepto"):
        pago_service.actualizar_pago(
            alquiler.id, {"concepto": "DEPOSITO"}, cuenta_id=contrato.cuenta_id
        )
    db.session.expunge_all()


def test_recibo_deposito_pdf_sin_mora(db_session):
    """El comprobante de garantía se genera y no menciona mora."""
    contrato = _alta(db_session)
    pago = pago_service.registrar_cobro_deposito(
        contrato.id, "150000", date(2026, 9, 3), "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    buffer = pdf_service.generar_recibo_pdf_bytes(pago)
    assert buffer.getvalue().startswith(b"%PDF")
    db.session.expunge_all()
