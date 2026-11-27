"""Mora sobre saldo insoluto (no sobre el nominal original).

Caso guía: cuota de $150.000 con vencimiento día 10 y tasa 1,00 % diaria.
Pago parcial de $50.000 el día 5 → la liquidación del día 15 debe
devengar mora sobre $100.000 (saldo), nunca sobre $150.000 (nominal).
"""
from datetime import date
from decimal import Decimal

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import pago_service

CANON = Decimal("150000.00")
TASA_DIARIA = Decimal("1.00")
PERIODO = "2026-09"  # Vence el 2026-09-10 (dia_pago=10).
VENCIMIENTO = date(2026, 9, 10)


def _contrato_mora(db_session, canon=CANON, tasa=TASA_DIARIA, dia_pago=10,
                   fecha_inicio=date(2026, 1, 1)):
    """Arma cuenta, propiedad, inquilino y contrato activo de prueba."""
    cuenta = Cuenta(nombre="Cuenta Mora", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion="Calle Mora 150", precio_base=canon
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Nom", apellido="Ape", dni="33333333"
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=fecha_inicio,
        fecha_fin=date(2027, 1, 1),
        monto_mensual=canon,
        dia_pago=dia_pago,
        porcentaje_mora_diaria=tasa,
        estado="activo",
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


def test_liquidacion_parcial_previo_mora_sobre_saldo(db_session):
    """$50.000 el día 5 → el día 15 la mora es sobre $100.000, no $150.000."""
    contrato = _contrato_mora(db_session)
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )

    assert estado["monto_original"] == 150000.00
    assert estado["total_pagado"] == 50000.00
    assert estado["saldo_capital_pendiente"] == 100000.00
    assert estado["dias_retraso"] == 5
    # 100000 * 1% * 5 = 5000 (sobre el nominal serían 7500).
    assert estado["mora_calculada"] == 5000.00
    assert estado["total_a_pagar"] == 105000.00


def test_saldo_cero_mora_estrictamente_cero(db_session):
    """100 % pagado en fecha → mora $0 aunque se liquide con atraso."""
    contrato = _contrato_mora(db_session)
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    pago_service.registrar_pago(
        contrato.id, "100000", date(2026, 9, 10), PERIODO, "transferencia",
        cuenta_id=contrato.cuenta_id,
    )

    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )

    assert estado["saldo_capital_pendiente"] == 0.00
    assert estado["mora_calculada"] == 0.00
    assert estado["total_a_pagar"] == 0.00
    assert estado["estado_periodo"] == "completo"


def test_registrar_pago_tardio_mora_sobre_saldo_previo(db_session):
    """Pago tardío sin previos: la mora es sobre el saldo ($150.000)."""
    contrato = _contrato_mora(db_session)

    pago = pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    # 150000 * 1% * 5 = 7500 (con la base del pago nuevo serían 2500).
    assert pago.dias_retraso == 5
    assert Decimal(str(pago.interes_mora)) == Decimal("7500.00")
    assert Decimal(str(pago.monto)) == Decimal("57500.00")


def test_registrar_pago_tardio_tras_parcial_mora_sobre_remanente(db_session):
    """$50.000 en fecha + $30.000 tardío: mora sobre $100.000 remanentes."""
    contrato = _contrato_mora(db_session)
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    pago = pago_service.registrar_pago(
        contrato.id, "30000", date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    # 100000 * 1% * 5 = 5000 (con la base del pago nuevo serían 1500).
    assert Decimal(str(pago.interes_mora)) == Decimal("5000.00")


def test_registrar_pago_en_fecha_no_genera_mora(db_session):
    """Pago en fecha: días 0 e interés $0 aunque haya tasa pactada."""
    contrato = _contrato_mora(db_session)

    pago = pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    assert pago.dias_retraso == 0
    assert Decimal(str(pago.interes_mora)) == Decimal("0.00")


def test_registrar_pago_con_monto_total_descuenta_mora(db_session):
    """El total indicado se cobra exacto: mora primero y resto a capital."""
    contrato = _contrato_mora(db_session)

    pago = pago_service.registrar_pago(
        contrato.id, None, date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id, monto_total="157500",
    )

    # Mora sobre 150000 al 1% por 5 días = 7500; el total ya la incluye.
    assert pago.dias_retraso == 5
    assert Decimal(str(pago.interes_mora)) == Decimal("7500.00")
    assert Decimal(str(pago.monto)) == Decimal("157500.00")

    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )
    assert estado["saldo_capital_pendiente"] == 0.00


def test_registrar_pago_total_parcial_imputa_mora_y_resto_capital(db_session):
    """Total parcial ($50.000): cubre mora ($7.500) y $42.500 de capital."""
    contrato = _contrato_mora(db_session)

    pago = pago_service.registrar_pago(
        contrato.id, None, date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id, monto_total="50000",
    )

    assert Decimal(str(pago.interes_mora)) == Decimal("7500.00")
    assert Decimal(str(pago.monto)) == Decimal("50000.00")
    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )
    assert estado["saldo_capital_pendiente"] == 107500.00


def test_registrar_pago_total_menor_a_mora_bonifica_recargo(db_session):
    """Con incluir_mora=True exige cubrir la mora; incluir_mora=False bonifica explícitamente."""
    import pytest

    contrato = _contrato_mora(db_session)

    with pytest.raises(ValueError, match="no alcanza a cubrir el recargo por mora"):
        pago_service.registrar_pago(
            contrato.id, None, date(2026, 9, 15), PERIODO, "efectivo",
            cuenta_id=contrato.cuenta_id, monto_total="5000", incluir_mora=True,
        )

    pago = pago_service.registrar_pago(
        contrato.id, None, date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id, monto_total="5000", incluir_mora=False,
    )

    assert Decimal(str(pago.interes_mora)) == Decimal("0.00")
    assert Decimal(str(pago.monto)) == Decimal("5000.00")
    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 15),
    )
    assert estado["saldo_capital_pendiente"] == 145000.00


def test_actualizar_pago_respeta_inmutabilidad_y_edita_medio(db_session):
    """Por integridad contable, monto/fecha/período son inmutables; solo medio_pago es editable."""
    import pytest

    contrato = _contrato_mora(db_session)
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    tardio = pago_service.registrar_pago(
        contrato.id, "30000", date(2026, 9, 15), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    assert Decimal(str(tardio.interes_mora)) == Decimal("5000.00")

    with pytest.raises(ValueError, match="inmutables"):
        pago_service.actualizar_pago(
            tardio.id, {"fecha_pago": "2026-09-10", "medio_pago": "efectivo"},
            cuenta_id=contrato.cuenta_id,
        )

    editado = pago_service.actualizar_pago(
        tardio.id, {"medio_pago": "transferencia"},
        cuenta_id=contrato.cuenta_id,
    )
    assert editado.medio_pago == "transferencia"
    assert Decimal(str(editado.interes_mora)) == Decimal("5000.00")


def test_estado_saldo_acepta_fecha_cadena_y_desglose(db_session):
    """La liquidación acepta fecha como cadena y expone el desglose total."""
    contrato = _contrato_mora(db_session)
    pago_service.registrar_pago(
        contrato.id, "50000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=contrato.cuenta_id,
    )

    estado = pago_service.obtener_estado_saldo(
        contrato.id, PERIODO,
        cuenta_id=contrato.cuenta_id, fecha_liquidacion="2026-09-15",
    )

    assert estado["mora_calculada"] == 5000.00
    assert estado["total_a_pagar"] == (
        estado["saldo_capital_pendiente"] + estado["mora_calculada"]
    )
    db.session.expunge_all()


def test_mes_alta_con_gracia_liquida_mora_pasado_vencimiento(db_session):
    """Alta 15/09 (día 10 pactado): gracia hasta el 30/09, mora desde el 01/10."""
    contrato = _contrato_mora(
        db_session, tasa=Decimal("5.00"), dia_pago=10,
        fecha_inicio=date(2026, 9, 15),
    )

    en_gracia = pago_service.calcular_mora(contrato, PERIODO, date(2026, 9, 30))
    assert en_gracia["fecha_vencimiento"] == date(2026, 9, 30)
    assert en_gracia["dias_retraso"] == 0
    assert pago_service._interes_mora(
        CANON, en_gracia["tasa_mora_diaria"], en_gracia["dias_retraso"]
    ) == Decimal("0.00")

    tardia = pago_service.calcular_mora(contrato, PERIODO, date(2026, 10, 5))
    assert tardia["fecha_vencimiento"] == date(2026, 9, 30)
    assert tardia["dias_retraso"] == 5
    # 150000 * 5% * 5 = 37500.
    assert pago_service._interes_mora(
        CANON, tardia["tasa_mora_diaria"], tardia["dias_retraso"]
    ) == Decimal("37500.00")
    db.session.expunge_all()


def test_mes_alta_canon_proporcional_dias_ocupados(db_session):
    """Alta 29/09 (día 10): 2026-09 exige 2/30 de $150.000 = $10.000."""
    contrato = _contrato_mora(
        db_session, dia_pago=10, fecha_inicio=date(2026, 9, 29),
    )

    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == Decimal("10000.00")
    assert pago_service._canon_pactado_periodo(contrato, "2026-10") == CANON
    db.session.expunge_all()


def test_mes_alta_estado_saldo_usa_canon_proporcional(db_session):
    """El estado del primer período expone el canon proporcional y su saldo."""
    contrato = _contrato_mora(
        db_session, dia_pago=10, fecha_inicio=date(2026, 9, 29),
    )

    parcial = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09",
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 9, 30),
    )
    assert parcial["canon_pactado"] == 10000.00
    assert parcial["monto_original"] == 10000.00
    assert parcial["saldo_capital_pendiente"] == 10000.00
    assert parcial["fecha_vencimiento"] == "2026-09-30"
    assert parcial["dias_retraso"] == 0

    completo = pago_service.obtener_estado_saldo(
        contrato.id, "2026-10",
        cuenta_id=contrato.cuenta_id, fecha_liquidacion=date(2026, 10, 10),
    )
    assert completo["canon_pactado"] == 150000.00
    assert completo["monto_original"] == 150000.00
    db.session.expunge_all()


def test_mes_alta_inicio_dia_1_paga_mes_completo(db_session):
    """Alta 01/09: solo el inicio el día 1 exige el canon completo."""
    contrato = _contrato_mora(
        db_session, dia_pago=10, fecha_inicio=date(2026, 9, 1),
    )

    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == CANON
    db.session.expunge_all()


def test_mes_alta_inicio_dia_5_es_proporcional(db_session):
    """Alta 05/09 (día 10): 26/30 de $150.000 = $130.000 con gracia a fin de mes."""
    contrato = _contrato_mora(
        db_session, dia_pago=10, fecha_inicio=date(2026, 9, 5),
    )

    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == Decimal("130000.00")
    desglose = pago_service._desglose_pactado_periodo(contrato, "2026-09")
    assert desglose["es_proporcional"] is True
    assert desglose["dias_mes"] == 30
    assert desglose["dias_ocupados"] == 26
    mora = pago_service.calcular_mora(contrato, "2026-09", date(2026, 9, 30))
    assert mora["fecha_vencimiento"] == date(2026, 9, 30)
    assert mora["dias_retraso"] == 0
    db.session.expunge_all()
