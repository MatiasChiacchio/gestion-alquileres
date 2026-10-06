"""Alertas de depósitos en garantía pendientes de cobro.

Reglas: todo contrato ACTIVO del tenant con depósito pactado mayor a cero
y saldo remanente (sin cobros DEPOSITO o con cobro parcial) aparece en
`depositos_pendientes` de `obtener_alertas`; el contrato saldado, el que
no pactó depósito y el de otra cuenta no aparecen.
"""
from datetime import date
from decimal import Decimal

from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import alerta_service, contrato_service, pago_service

CANON = Decimal("150000.00")
DEPOSITO = "150000"


def _cuenta(db_session, nombre):
    """Crea una cuenta activa y la deja disponible en la sesión."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _contrato(db_session, cuenta, deposito=DEPOSITO, sufijo="1"):
    """Crea propiedad, inquilino y contrato activo de la cuenta."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion=f"Calle Alerta Depósito {sufijo}", precio_base=CANON
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Alerta", apellido="Deposito",
        dni=f"770000{sufijo}", telefono="3815000000", email="alerta@example.com",
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, date(2026, 9, 1), date(2027, 9, 1), CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00",
        cuenta_id=cuenta.id, deposito_monto=deposito,
    )


def test_deposito_impago_aparece_en_alertas(db_session):
    """Contrato activo con depósito sin cobrar suma a la lista con detalle."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Depósito")
    contrato = _contrato(db_session, cuenta)

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert alertas["resumen"]["depositos_alerta"] == 1
    assert len(alertas["depositos_pendientes"]) == 1
    item = alertas["depositos_pendientes"][0]
    assert item["contrato_id"] == contrato.id
    assert item["inquilino_nombre"] == "Alerta Deposito"
    assert item["propiedad_direccion"] == "Calle Alerta Depósito 1"
    assert item["monto_deposito"] == float(DEPOSITO)
    assert item["saldo_pendiente"] == float(DEPOSITO)
    assert item["fecha_inicio_contrato"] == "2026-09-01"


def test_deposito_saldado_no_aparece_en_alertas(db_session):
    """Contrato con depósito totalmente cobrado queda fuera de la lista."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Depósito Pagado")
    contrato = _contrato(db_session, cuenta)
    pago_service.registrar_cobro_deposito(
        contrato.id, DEPOSITO, date(2026, 9, 5), "transferencia",
        cuenta_id=cuenta.id,
    )

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert alertas["depositos_pendientes"] == []
    assert alertas["resumen"]["depositos_alerta"] == 0


def test_deposito_parcial_muestra_saldo_remanente(db_session):
    """Cobro parcial: el item persiste con el saldo adeudado."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Depósito Parcial")
    contrato = _contrato(db_session, cuenta)
    pago_service.registrar_cobro_deposito(
        contrato.id, "50000", date(2026, 9, 5), "efectivo",
        cuenta_id=cuenta.id,
    )

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert len(alertas["depositos_pendientes"]) == 1
    item = alertas["depositos_pendientes"][0]
    assert item["total_cobrado"] == 50000.0
    assert item["saldo_pendiente"] == 100000.0


def test_contrato_sin_deposito_no_aparece_en_alertas(db_session):
    """Contrato sin depósito pactado no genera alerta de garantía."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Sin Depósito")
    _contrato(db_session, cuenta, deposito=None)

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert alertas["depositos_pendientes"] == []


def test_deposito_de_otra_cuenta_no_aparece(db_session):
    """Aislamiento multi-tenant: solo alertan los contratos de la cuenta."""
    cuenta_propia = _cuenta(db_session, "Cuenta Alerta Propia")
    cuenta_ajena = _cuenta(db_session, "Cuenta Alerta Ajena")
    _contrato(db_session, cuenta_ajena, sufijo="9")

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta_propia.id)

    assert alertas["depositos_pendientes"] == []
    assert alertas["resumen"]["depositos_alerta"] == 0
