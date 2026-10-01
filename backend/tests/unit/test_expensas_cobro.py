"""Cobro con expensas: proporcional desglosado y liquidación total.

Regla: el total exigible es canon + expensas (proporcional por días
ocupados si el alta cae después del día 1 del mes de inicio). Cada
componente se prorratea por separado con redondeo bancario:
  canon_proporcional = round(canon / dias_mes * dias_ocupados, 2)
  expensas_proporcionales = round(expensas / dias_mes * dias_ocupados, 2)
"""
from datetime import date
from decimal import Decimal

from app import db
from app.models.cuenta import Cuenta
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import pago_service


def _alta(db_session, canon="100000", expensas="20000",
          inicio=date(2026, 9, 1), dia_pago=10):
    """Cuenta + propiedad con expensas + inquilino + contrato activo."""
    cuenta = Cuenta(nombre="Cuenta Expensas", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Calle Expensas 100",
        precio_base=Decimal(canon),
        expensas=Decimal(expensas) if expensas is not None else None,
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Exp", apellido="Ensa", dni="66666666"
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio,
        fecha_fin=date(2027, 9, 1),
        monto_mensual=Decimal(canon),
        dia_pago=dia_pago,
        porcentaje_mora_diaria=Decimal("0.00"),
        estado="activo",
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


def test_mes_completo_total_canon_mas_expensas(db_session):
    """Mes completo: total 100k + 20k = 120k con desglose."""
    contrato = _alta(db_session)

    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == Decimal("120000.00")
    desglose = pago_service._desglose_pactado_periodo(contrato, "2026-09")
    assert desglose["monto_canon"] == Decimal("100000.00")
    assert desglose["monto_expensas"] == Decimal("20000.00")
    assert desglose["total"] == Decimal("120000.00")
    assert desglose["es_proporcional"] is False
    db.session.expunge_all()


def test_proporcional_desglosado_dias_ocupados(db_session):
    """Alta 29/09 (día 10, septiembre 30 días): 2/30 de cada componente."""
    contrato = _alta(db_session, inicio=date(2026, 9, 29))

    desglose = pago_service._desglose_pactado_periodo(contrato, "2026-09")
    # 100000/30*2 = 6666.67 ; 20000/30*2 = 1333.33 ; total 8000.00
    assert desglose["monto_canon"] == Decimal("6666.67")
    assert desglose["monto_expensas"] == Decimal("1333.33")
    assert desglose["total"] == Decimal("8000.00")
    assert desglose["es_proporcional"] is True
    assert desglose["dias_mes"] == 30
    assert desglose["dias_ocupados"] == 2
    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == Decimal("8000.00")
    # Mes siguiente vuelve al total completo.
    assert pago_service._canon_pactado_periodo(contrato, "2026-10") == Decimal("120000.00")
    db.session.expunge_all()


def test_proporcional_inicio_dia_8_antes_dia_pacto(db_session):
    """Alta 08/10 (día 10 pactado, octubre 31 días): 24/31 de cada componente.

    Regresión: la condición anterior `inicio.day > dia_pago` (8 > 10 =
    False) cobraba el mes completo aunque el inquilino habita desde el
    día 8. La regla es `inicio.day > 1` con `dias_ocupados = 31-8+1`.
    """
    contrato = _alta(db_session, inicio=date(2026, 10, 8), dia_pago=10)

    desglose = pago_service._desglose_pactado_periodo(contrato, "2026-10")
    # 100000/31*24 = 77419.35 ; 20000/31*24 = 15483.87 ; total 92903.22
    assert desglose["es_proporcional"] is True
    assert desglose["dias_mes"] == 31
    assert desglose["dias_ocupados"] == 24
    assert desglose["monto_canon"] == Decimal("77419.35")
    assert desglose["monto_expensas"] == Decimal("15483.87")
    assert desglose["total"] == Decimal("92903.22")
    assert pago_service._canon_pactado_periodo(contrato, "2026-10") == Decimal("92903.22")

    # El mes de alta fraccionado vence a fin de mes: liquidar el 31/10
    # no genera mora aunque el día pactado (10) ya haya pasado.
    mora = pago_service.calcular_mora(contrato, "2026-10", date(2026, 10, 31))
    assert mora["fecha_vencimiento"] == date(2026, 10, 31)
    assert mora["dias_retraso"] == 0
    # Mes siguiente vuelve al total completo.
    assert pago_service._canon_pactado_periodo(contrato, "2026-11") == Decimal("120000.00")
    db.session.expunge_all()


def test_sin_expensas_total_igual_canon(db_session):
    """Sin expensas: el total coincide con el canon histórico."""
    contrato = _alta(db_session, expensas=None)

    assert pago_service._canon_pactado_periodo(contrato, "2026-09") == Decimal("100000.00")
    desglose = pago_service._desglose_pactado_periodo(contrato, "2026-09")
    assert desglose["monto_expensas"] == Decimal("0.00")
    db.session.expunge_all()


def test_pendientes_exponen_desglose_y_total_sugerido(db_session):
    """Bandeja ALQUILER: monto_canon, monto_expensas y total sugerido."""
    contrato = _alta(db_session)

    resultado = pago_service.listar_cobros_pendientes("2026-09", cuenta_id=contrato.cuenta_id)
    filas = [f for f in resultado["pendientes"] if f["contrato_id"] == contrato.id]
    alquiler = next(f for f in filas if f["concepto"] == "ALQUILER")

    assert alquiler["monto_canon"] == 100000.00
    assert alquiler["monto_expensas"] == 20000.00
    assert alquiler["canon_base"] == 120000.00
    assert alquiler["saldo_pendiente"] == 120000.00
    assert alquiler["monto_total_sugerido"] == alquiler["total_estimado"]
    db.session.expunge_all()


def test_pendientes_proporcionales_con_expensas(db_session):
    """Bandeja en mes de alta: desglose proporcional y flag."""
    contrato = _alta(db_session, inicio=date(2026, 9, 29))

    resultado = pago_service.listar_cobros_pendientes("2026-09", cuenta_id=contrato.cuenta_id)
    filas = [f for f in resultado["pendientes"] if f["contrato_id"] == contrato.id]
    alquiler = next(f for f in filas if f["concepto"] == "ALQUILER")

    assert alquiler["monto_canon"] == 6666.67
    assert alquiler["monto_expensas"] == 1333.33
    assert alquiler["saldo_pendiente"] == 8000.00
    assert alquiler["es_proporcional"] is True
    assert alquiler["dias_ocupados"] == 2
    db.session.expunge_all()


def test_estado_saldo_incluye_expensas(db_session):
    """RF05 con expensas: pactado 120k, saldo y total con desglose."""
    contrato = _alta(db_session)

    estado = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09", cuenta_id=contrato.cuenta_id,
        fecha_liquidacion=date(2026, 9, 10),
    )

    assert estado["canon_pactado"] == 120000.00
    assert estado["monto_original"] == 120000.00
    assert estado["monto_canon"] == 100000.00
    assert estado["monto_expensas"] == 20000.00
    assert estado["saldo_capital_pendiente"] == 120000.00
    assert estado["total_a_pagar"] == 120000.00
    assert estado["monto_total_sugerido"] == 120000.00
    db.session.expunge_all()


def test_registrar_pago_exige_total_con_expensas(db_session):
    """Pagar solo el canon deja saldo de expensas; el total salda."""
    contrato = _alta(db_session)

    pago_service.registrar_pago(
        contrato.id, "100000", date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    estado = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09", cuenta_id=contrato.cuenta_id,
        fecha_liquidacion=date(2026, 9, 5),
    )
    assert estado["saldo_capital_pendiente"] == 20000.00

    pago_service.registrar_pago(
        contrato.id, "20000", date(2026, 9, 6), "2026-09", "efectivo",
        cuenta_id=contrato.cuenta_id,
    )
    final = pago_service.obtener_estado_saldo(
        contrato.id, "2026-09", cuenta_id=contrato.cuenta_id,
        fecha_liquidacion=date(2026, 9, 6),
    )
    assert final["saldo_capital_pendiente"] == 0.00
    assert final["estado_periodo"] == "completo"
    db.session.expunge_all()


def test_propiedad_to_dict_expone_costo_total(db_session):
    """GET /api/propiedades: expensas + costo_total_mensual."""
    contrato = _alta(db_session)
    propiedad = db.session.get(Propiedad, contrato.propiedad_id)

    datos = propiedad.to_dict()

    assert datos["expensas"] == 20000.00
    assert datos["precio_base"] == 100000.00
    assert datos["precio_alquiler"] == 100000.00
    assert datos["costo_total_mensual"] == 120000.00
    contrato_dict = contrato.to_dict()
    assert contrato_dict["expensas_mensuales"] == 20000.00
    assert contrato_dict["monto_total_mensual"] == 120000.00
    db.session.expunge_all()
