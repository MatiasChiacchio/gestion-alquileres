"""Rendición mensual por propietario: totales, desgloses y canon pendiente."""
from datetime import date
from decimal import Decimal

import pytest

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import propietario_service


def _escenario(db_session):
    """1 cuenta, 1 propietario, 2 propiedades, 2 contratos activos, pagos de 2026-09."""
    cuenta = Cuenta(nombre="Cuenta Rendición", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": "Madre Beneficiaria"}, cuenta_id=cuenta.id
    )
    propiedades = []
    for direccion in ("Calle Uno 100", "Calle Dos 200"):
        propiedad = Propiedad(
            cuenta_id=cuenta.id, direccion=direccion,
            precio_base=Decimal("140000.00"), propietario_id=propietario.id,
        )
        db_session.add(propiedad)
        propiedades.append(propiedad)
    db_session.flush()
    inquilinos = []
    for nombre, dni in (("Juan", "11111111"), ("María", "22222222")):
        inquilino = Inquilino(
            cuenta_id=cuenta.id, nombre=nombre, apellido="Pérez", dni=dni
        )
        db_session.add(inquilino)
        inquilinos.append(inquilino)
    db_session.flush()
    contratos = []
    for propiedad, inquilino in zip(propiedades, inquilinos):
        contrato = Contrato(
            cuenta_id=cuenta.id, propiedad_id=propiedad.id,
            inquilino_id=inquilino.id, fecha_inicio=date(2026, 1, 5),
            fecha_fin=date(2027, 1, 5), monto_mensual=Decimal("140000.00"),
            dia_pago=10, porcentaje_mora_diaria=Decimal("1.00"), estado="activo",
        )
        db_session.add(contrato)
        contratos.append(contrato)
    db_session.flush()
    # Contrato 0: canon saldado con mora (base 140000 + mora 5600, 4 días).
    db_session.add(Pago(
        cuenta_id=cuenta.id, contrato_id=contratos[0].id,
        monto=Decimal("145600.00"), fecha_pago=date(2026, 9, 14),
        periodo="2026-09", medio_pago="transferencia",
        concepto="ALQUILER", dias_retraso=4, interes_mora=Decimal("5600.00"),
    ))
    # Contrato 0: depósito del mismo mes (no integra canon pero sí el total).
    db_session.add(Pago(
        cuenta_id=cuenta.id, contrato_id=contratos[0].id,
        monto=Decimal("50000.00"), fecha_pago=date(2026, 9, 2),
        periodo="2026-09", medio_pago="efectivo",
        concepto="DEPOSITO", dias_retraso=0, interes_mora=Decimal("0.00"),
    ))
    # Pago de otro mes: debe excluirse del resumen de septiembre.
    db_session.add(Pago(
        cuenta_id=cuenta.id, contrato_id=contratos[1].id,
        monto=Decimal("140000.00"), fecha_pago=date(2026, 8, 9),
        periodo="2026-08", medio_pago="transferencia",
        concepto="ALQUILER", dias_retraso=0, interes_mora=Decimal("0.00"),
    ))
    db_session.commit()
    return cuenta, propietario, contratos


def test_resumen_totales_y_desgloses(db_session):
    """Totales, desglose por concepto/medio y detalle de cobros del mes."""
    _, propietario, _ = _escenario(db_session)
    resumen = propietario_service.obtener_resumen_mensual_propietario(
        propietario.id, 9, 2026, cuenta_id=propietario.cuenta_id
    )
    assert resumen["periodo"] == "2026-09"
    assert resumen["totales"]["cantidad_cobros"] == 2
    assert resumen["totales"]["total_recaudado"] == pytest.approx(195600.00)
    assert resumen["totales"]["total_base"] == pytest.approx(190000.00)
    assert resumen["totales"]["total_mora"] == pytest.approx(5600.00)
    por_concepto = {d["concepto"]: d for d in resumen["desglose_por_concepto"]}
    assert por_concepto["ALQUILER"]["total"] == pytest.approx(145600.00)
    assert por_concepto["DEPOSITO"]["total"] == pytest.approx(50000.00)
    por_medio = {d["medio_pago"]: d for d in resumen["desglose_por_medio_pago"]}
    assert por_medio["transferencia"]["total"] == pytest.approx(145600.00)
    assert por_medio["efectivo"]["total"] == pytest.approx(50000.00)
    assert len(resumen["cobros"]) == 2
    primero = resumen["cobros"][0]
    assert primero["fecha_pago"] == "2026-09-02"
    assert primero["inquilino_nombre"] == "Juan Pérez"
    assert primero["propiedad_direccion"] == "Calle Uno 100"
    db.session.expunge_all()


def test_resumen_canon_pendiente(db_session):
    """El contrato sin pagos del mes aparece como pendiente; el saldado no."""
    _, propietario, contratos = _escenario(db_session)
    resumen = propietario_service.obtener_resumen_mensual_propietario(
        propietario.id, 9, 2026, cuenta_id=propietario.cuenta_id
    )
    pendiente = resumen["canon_pendiente"]
    assert pendiente["cantidad_contratos_con_saldo"] == 1
    assert pendiente["total_pendiente"] == pytest.approx(140000.00)
    assert pendiente["detalle"][0]["contrato_id"] == contratos[1].id
    assert pendiente["detalle"][0]["saldo_pendiente"] == pytest.approx(140000.00)
    db.session.expunge_all()


def test_resumen_mes_anio_fuera_de_rango(db_session):
    """Mes 13 o año 1999 se rechazan con ValueError."""
    cuenta = Cuenta(nombre="Cuenta Rango", activo=True)
    db_session.add(cuenta)
    db_session.commit()
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": "R"}, cuenta_id=cuenta.id
    )
    with pytest.raises(ValueError, match="fuera de rango"):
        propietario_service.obtener_resumen_mensual_propietario(
            propietario.id, 13, 2026, cuenta_id=cuenta.id
        )
    with pytest.raises(ValueError, match="fuera de rango"):
        propietario_service.obtener_resumen_mensual_propietario(
            propietario.id, 9, 1999, cuenta_id=cuenta.id
        )
