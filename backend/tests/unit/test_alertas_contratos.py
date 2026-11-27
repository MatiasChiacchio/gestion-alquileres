"""Ventana de histórico de las alertas de fin de vigencia de contrato.

Reglas: un contrato ACTIVO cuya `fecha_fin` ya pasó (finalizado sin renovar)
solo aparece en `contratos` de `obtener_alertas` si venció dentro de los
últimos `DIAS_HISTORICO_FINALIZADO` días; más atrás deja de poblar el Centro
de Alertas. Los contratos por vencer dentro del aviso (<= 60 días) siguen
alertando, con severidad amarilla.
"""
from datetime import timedelta
from decimal import Decimal

import pytest

from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import alerta_service, contrato_service
from app.utils.fechas import hoy_local

CANON = Decimal("150000.00")


def _cuenta(db_session, nombre):
    """Crea una cuenta activa y la deja disponible en la sesión."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _contrato(db_session, cuenta, fecha_fin, sufijo="1"):
    """Propiedad, inquilino y contrato activo con la fecha de fin indicada."""
    inicio = fecha_fin - timedelta(days=365)
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion=f"Calle Alerta Vigencia {sufijo}", precio_base=CANON
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Alerta", apellido="Vigencia",
        dni=f"780000{sufijo}", telefono="3815000000", email="vigencia@example.com",
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, inicio, fecha_fin, CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00", cuenta_id=cuenta.id,
    )


def _alerta_de(alertas, contrato_id):
    """Filtra la alerta de vigencia del contrato pedido (o None)."""
    return next(
        (a for a in alertas["contratos"] if a["contrato_id"] == contrato_id), None
    )


def test_contrato_finalizado_reciente_alerta(db_session):
    """Finalizado dentro de la ventana: alerta roja con los días transcurridos."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Vigencia Reciente")
    contrato = _contrato(db_session, cuenta, hoy_local() - timedelta(days=5))

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)
    item = _alerta_de(alertas, contrato.id)

    assert item is not None
    assert item["severidad"] == "roja"
    assert item["dias_restantes"] == -5
    assert alertas["resumen"]["contratos_alerta"] == 1


def test_contrato_finalizado_antiguo_no_alerta(db_session):
    """Finalizado hace más de 30 días: sale del Centro de Alertas."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Vigencia Antigua")
    contrato = _contrato(db_session, cuenta, hoy_local() - timedelta(days=45))

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert _alerta_de(alertas, contrato.id) is None
    assert alertas["resumen"]["contratos_alerta"] == 0


@pytest.mark.parametrize(
    ("dias_atras", "esperado"),
    [
        (0, True),   # fin de vigencia hoy: sigue en la ventana
        (30, True),  # borde exacto del tope
        (31, False),  # un día más allá: ya no alerta
        (120, False),
    ],
    ids=["hoy", "borde_30", "pasado_31", "pasado_120"],
)
def test_borde_ventana_historico(db_session, dias_atras, esperado):
    """El tope es inclusivo en 30 días y excluyente desde 31."""
    cuenta = _cuenta(db_session, f"Cuenta Borde Vigencia {dias_atras}")
    contrato = _contrato(db_session, cuenta, hoy_local() - timedelta(days=dias_atras))

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert (_alerta_de(alertas, contrato.id) is not None) is esperado


def test_contrato_por_vencer_alerta_amarilla(db_session):
    """Contrato aún vigente próximo a finalizar: alerta amarilla."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Por Vencer")
    contrato = _contrato(db_session, cuenta, hoy_local() + timedelta(days=20))

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)
    item = _alerta_de(alertas, contrato.id)

    assert item is not None
    assert item["severidad"] == "amarilla"
    assert item["dias_restantes"] == 20


def test_contrato_lejano_no_alerta(db_session):
    """Contrato con vencimiento más allá del aviso (60 días) no alerta."""
    cuenta = _cuenta(db_session, "Cuenta Alerta Lejana")
    contrato = _contrato(db_session, cuenta, hoy_local() + timedelta(days=90))

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)

    assert _alerta_de(alertas, contrato.id) is None
