"""Cobros: identificación de unidad y mora sin retroactividad de onboarding.

Reglas cubiertas:
- La dirección de un cobro/pendiente incluye piso, dpto. y torre, para que
  cada unidad de un mismo edificio (ej. "Moreno 1090") sea unívoca.
- Un contrato cargado en el mes después del vencimiento no devenga mora por
  días previos al alta (onboarding / migración): `mora_desde` = fecha de alta.
- Los períodos históricos y los contratos cargados antes del vencimiento
  conservan el cálculo de mora estándar.
"""
from datetime import date, datetime
from decimal import Decimal

from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import alerta_service, pago_service
from app.utils.fechas import ahora_utc_naive

CANON = Decimal("150000.00")
INICIO = date(2026, 1, 1)
FIN = date(2027, 1, 1)
ALTA_ONBOARDING = datetime(2026, 10, 17, 12, 0)


def _cuenta(db_session, nombre="Cuenta Cobros Unidad"):
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _propiedad(db_session, cuenta, **extra):
    datos = {
        "cuenta_id": cuenta.id,
        "direccion": "Moreno 1090",
        "tipo": "Departamento",
        "piso": "4",
        "numero_depto": "B",
        "torre": "1",
        "precio_base": CANON,
    }
    datos.update(extra)
    propiedad = Propiedad(**datos)
    db_session.add(propiedad)
    db_session.flush()
    return propiedad


def _inquilino(db_session, cuenta, dni="44444444"):
    inquilino = Inquilino(cuenta_id=cuenta.id, nombre="In", apellido="Quilino", dni=dni)
    db_session.add(inquilino)
    db_session.flush()
    return inquilino


def _contrato(db_session, cuenta, propiedad, inquilino, **extra):
    datos = {
        "cuenta_id": cuenta.id,
        "propiedad_id": propiedad.id,
        "inquilino_id": inquilino.id,
        "fecha_inicio": INICIO,
        "fecha_fin": FIN,
        "monto_mensual": CANON,
        "dia_pago": 10,
        "porcentaje_mora_diaria": Decimal("0.10"),
        "estado": "activo",
    }
    datos.update(extra)
    contrato = Contrato(**datos)
    db_session.add(contrato)
    db_session.commit()
    return contrato


def test_direccion_completa_incluye_unidad(db_session):
    """`direccion_completa` anexa piso, dpto. y torre cuando existen."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    assert propiedad.to_dict()["direccion_completa"] == (
        "Moreno 1090 — Piso 4, Dpto. B, Torre 1"
    )

    sin_unidad = _propiedad(
        db_session, cuenta, direccion="Casa 10", tipo="Casa", piso=None,
        numero_depto=None, torre=None,
    )
    db_session.commit()
    assert sin_unidad.to_dict()["direccion_completa"] == "Casa 10"
    db_session.expunge_all()


def test_cobro_pendiente_identifica_la_unidad(db_session):
    """La bandeja distingue la unidad y no inventa mora en el alta del día."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta)
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino, dia_pago=1,
        fecha_creacion=ahora_utc_naive(),
    )

    resultado = pago_service.listar_cobros_pendientes(cuenta_id=cuenta.id)
    filas = [
        fila for fila in resultado["pendientes"]
        if fila["contrato_id"] == contrato.id and fila["concepto"] == "ALQUILER"
    ]

    assert len(filas) == 1
    fila = filas[0]
    assert fila["propiedad_direccion"] == "Moreno 1090 — Piso 4, Dpto. B, Torre 1"
    assert fila["propiedad_piso"] == "4"
    assert fila["propiedad_numero_depto"] == "B"
    assert fila["propiedad_torre"] == "1"
    # Alta de hoy: nunca hereda mora de días previos a la carga.
    assert fila["dias_retraso"] == 0
    assert fila["interes_mora_estimado"] == 0.0
    assert "mora_desde" in fila
    db_session.expunge_all()


def test_alerta_deposito_identifica_la_unidad(db_session):
    """El listado de depósitos del Dashboard también expone la unidad."""
    cuenta = _cuenta(db_session, nombre="Cuenta Depo Unidad")
    propiedad = _propiedad(db_session, cuenta, direccion="Moreno 1090")
    inquilino = _inquilino(db_session, cuenta, dni="40404040")
    _contrato(
        db_session, cuenta, propiedad, inquilino,
        deposito_monto=Decimal("150000"), deposito_estado="PENDIENTE",
    )

    alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)
    item = next(
        a for a in alertas["depositos_pendientes"] if a["propiedad_id"] == propiedad.id
    )
    assert item["propiedad_direccion"] == "Moreno 1090 — Piso 4, Dpto. B, Torre 1"
    db_session.expunge_all()


def test_mora_onboarding_no_penaliza_dias_previos_al_alta(db_session):
    """Cargado el 17/10 con vencimiento 10/10: 0 días de mora el mismo día."""
    cuenta = _cuenta(db_session, nombre="Cuenta Onboarding")
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta, dni="41414141")
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino,
        dia_pago=10, porcentaje_mora_diaria=Decimal("5.00"),
        fecha_creacion=ALTA_ONBOARDING,
    )

    mismo_dia = pago_service.calcular_mora(contrato, "2026-10", date(2026, 10, 17))
    assert mismo_dia["dias_retraso"] == 0
    assert mismo_dia["exento_mora_retroactiva"] is True
    assert mismo_dia["mora_desde"] == date(2026, 10, 17)
    assert mismo_dia["fecha_vencimiento"] == date(2026, 10, 10)

    # A partir del alta la mora vuelve a devengarse de forma estándar.
    posterior = pago_service.calcular_mora(contrato, "2026-10", date(2026, 10, 25))
    assert posterior["dias_retraso"] == 8
    assert pago_service._interes_mora(
        CANON, posterior["tasa_mora_diaria"], posterior["dias_retraso"]
    ) == Decimal("60000.00")
    db_session.expunge_all()


def test_mora_periodo_historico_conserva_calculo(db_session):
    """Un período anterior al mes de carga mantiene la mora estándar."""
    cuenta = _cuenta(db_session, nombre="Cuenta Histórica")
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta, dni="42424242")
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino, dia_pago=10,
        fecha_creacion=ALTA_ONBOARDING,
    )

    historica = pago_service.calcular_mora(contrato, "2026-09", date(2026, 9, 15))
    assert historica["dias_retraso"] == 5
    assert historica["exento_mora_retroactiva"] is False
    assert historica["mora_desde"] == date(2026, 9, 10)
    db_session.expunge_all()


def test_mora_alta_previa_al_vencimiento_es_normal(db_session):
    """Cargado el 02/10 (antes del vencimiento 10/10): la mora corre normal."""
    cuenta = _cuenta(db_session, nombre="Cuenta Alta Temprana")
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta, dni="43434343")
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino, dia_pago=10,
        fecha_creacion=datetime(2026, 10, 2, 9, 0),
    )

    mora = pago_service.calcular_mora(contrato, "2026-10", date(2026, 10, 17))
    assert mora["dias_retraso"] == 7
    assert mora["exento_mora_retroactiva"] is False
    db_session.expunge_all()


def test_estado_saldo_expone_mora_desde(db_session):
    """La liquidación del cobro informa desde cuándo corre la mora."""
    cuenta = _cuenta(db_session, nombre="Cuenta Liquidación")
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta, dni="45454545")
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino, dia_pago=10,
        fecha_creacion=ALTA_ONBOARDING,
    )

    estado = pago_service.obtener_estado_saldo(
        contrato.id, "2026-10",
        cuenta_id=cuenta.id, fecha_liquidacion=date(2026, 10, 17),
    )
    assert estado["dias_retraso"] == 0
    assert estado["mora_calculada"] == 0.00
    assert estado["exento_mora_retroactiva"] is True
    assert estado["mora_desde"] == "2026-10-17"
    db_session.expunge_all()


def test_mora_onboarding_nocturno_utc_respeta_dia_local_ar(db_session):
    """Alta a las 01:15 UTC (= 22:15 AR del día previo) conserva 0 días de mora local."""
    cuenta = _cuenta(db_session, nombre="Cuenta Nocturna UTC")
    propiedad = _propiedad(db_session, cuenta)
    inquilino = _inquilino(db_session, cuenta, dni="46464646")
    # 2026-11-27 01:15 UTC corresponde a 2026-11-26 22:15 en America/Argentina/Buenos_Aires.
    contrato = _contrato(
        db_session, cuenta, propiedad, inquilino, dia_pago=1,
        fecha_creacion=datetime(2026, 11, 27, 1, 15),
    )

    mora = pago_service.calcular_mora(contrato, "2026-11", date(2026, 11, 26))
    assert mora["dias_retraso"] == 0
    assert mora["exento_mora_retroactiva"] is True
    assert mora["mora_desde"] == date(2026, 11, 26)
    db_session.expunge_all()

