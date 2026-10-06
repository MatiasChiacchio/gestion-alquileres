"""Ajuste trimestral del canon por IPC (INDEC) y tipo de propiedad Garage.

Reglas cubiertas:
- El cálculo compuesto usa solo el canon: Monto x (1+i1) x (1+i2) x (1+i3).
- Las expensas quedan estrictamente excluidas del ajuste.
- Sin los 3 índices oficiales hay aviso de espera (sin modificar nada).
- Se puede crear una propiedad con tipo "Garage".
"""
from datetime import date
from decimal import Decimal

import pytest

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import ajuste_service, alerta_service, propiedad_service


def _cuenta(db_session, nombre="Cuenta IPC"):
    """Cuenta activa para aislar el tenant de cada test."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _alta_contrato(
    db_session,
    canon="100000",
    expensas="20000",
    inicio=date(2026, 1, 15),
    tipo_propiedad=None,
):
    """Cuenta + propiedad + inquilino + contrato activo trimestral IPC."""
    cuenta = _cuenta(db_session)
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Calle IPC 100",
        tipo=tipo_propiedad,
        precio_base=Decimal(canon),
        expensas=Decimal(expensas) if expensas is not None else None,
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Aju", apellido="Ste", dni="77777777"
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio,
        fecha_fin=date(2027, 1, 15),
        monto_mensual=Decimal(canon),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("0.00"),
        estado="activo",
        tipo_ajuste="IPC",
        frecuencia_ajuste_meses=3,
        fecha_ultimo_ajuste=None,
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


def _cargar_trimestre(enero="2.0", febrero="3.0", marzo="1.5"):
    """Registra el IPC de ene/feb/mar 2026 (trimestre del primer ciclo)."""
    ajuste_service.registrar_indice(periodo=date(2026, 1, 1), valor_mensual=enero)
    ajuste_service.registrar_indice(periodo=date(2026, 2, 1), valor_mensual=febrero)
    ajuste_service.registrar_indice(periodo=date(2026, 3, 1), valor_mensual=marzo)


def test_crear_propiedad_tipo_garage(db_session):
    """Alta con tipo 'Garage' (canónico, insensible a mayúsculas)."""
    cuenta = _cuenta(db_session)
    db_session.commit()

    propiedad = propiedad_service.crear_propiedad(
        {
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": "Cochera 123",
            "tipo": "Garage",
            "precio_base": "50000",
        },
        cuenta_id=cuenta.id,
    )
    assert propiedad.tipo == "Garage"

    minusculas = propiedad_service.crear_propiedad(
        {
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": "Cochera 124",
            "tipo": "garage",
            "precio_base": "50000",
        },
        cuenta_id=cuenta.id,
    )
    assert minusculas.tipo == "Garage"
    db.session.expunge_all()


def test_tipo_propiedad_invalido_rechazado(db_session):
    """Un tipo fuera del catálogo se rechaza con el listado permitido."""
    cuenta = _cuenta(db_session)
    db_session.commit()

    with pytest.raises(ValueError, match="Tipo inválido"):
        propiedad_service.crear_propiedad(
            {
                "provincia": "Formosa",
                "localidad": "Formosa",
                "direccion": "Galpón 1",
                "tipo": "Galpón",
                "precio_base": "50000",
            },
            cuenta_id=cuenta.id,
        )
    db.session.expunge_all()


def test_calculo_compuesto_trimestral_correcto(db_session):
    """100000 x 1.02 x 1.03 x 1.015 = 106635.90 (inflación 6.64 %)."""
    contrato = _alta_contrato(db_session)
    _cargar_trimestre()

    simulacion = ajuste_service.calcular_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 4, 15)
    )

    assert simulacion["estado"] == "listo"
    assert simulacion["datos_completos"] is True
    assert simulacion["listo_para_aplicar"] is True
    assert simulacion["trimestre_cumplido"] is True
    assert simulacion["periodo_evaluado"]["meses"] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    assert simulacion["inflacion_acumulada_pct"] == 6.64
    assert simulacion["monto_anterior"] == 100000.00
    assert simulacion["monto_nuevo"] == 106635.90
    db.session.expunge_all()


def test_expensas_no_varian_durante_el_ajuste(db_session):
    """Aplicar el ajuste cambia el canon pero deja expensas intactas."""
    contrato = _alta_contrato(db_session, canon="100000", expensas="20000")
    _cargar_trimestre()

    simulacion = ajuste_service.calcular_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 4, 15)
    )
    assert simulacion["expensas_mensuales"] == 20000.00
    assert simulacion["monto_total_estimado"] == 126635.90

    ajustado = ajuste_service.aplicar_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 4, 15)
    )
    assert float(ajustado.monto_mensual) == 106635.90
    assert ajustado.fecha_ultimo_ajuste == date(2026, 4, 1)

    db.session.expire_all()
    propiedad = db.session.get(Propiedad, contrato.propiedad_id)
    assert float(propiedad.expensas) == 20000.00
    db.session.expunge_all()


def test_sin_indices_hay_aviso_de_espera(db_session):
    """Con índices incompletos se retorna espera sin tocar el canon."""
    contrato = _alta_contrato(db_session)
    ajuste_service.registrar_indice(periodo=date(2026, 1, 1), valor_mensual="2.0")
    ajuste_service.registrar_indice(periodo=date(2026, 2, 1), valor_mensual="3.0")

    simulacion = ajuste_service.calcular_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 4, 15)
    )

    assert simulacion["estado"] == "pendiente_datos"
    assert simulacion["listo_para_aplicar"] is False
    assert simulacion["meses_faltantes"] == ["2026-03-01"]
    assert "espera" in simulacion["aviso"].lower()

    with pytest.raises(ValueError, match="espera"):
        ajuste_service.aplicar_ajuste_contrato(
            contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 4, 15)
        )
    db.session.expunge_all()


def test_trimestre_no_cumplido_no_se_aplica(db_session):
    """Antes del 01/04 el ciclo no está cumplido aunque haya índices."""
    contrato = _alta_contrato(db_session)
    _cargar_trimestre()

    simulacion = ajuste_service.calcular_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 3, 20)
    )

    assert simulacion["estado"] == "vigente"
    assert simulacion["datos_completos"] is True
    assert simulacion["trimestre_cumplido"] is False
    assert simulacion["listo_para_aplicar"] is False
    assert simulacion["fecha_proximo_ajuste"] == "2026-04-01"

    with pytest.raises(ValueError, match="no cumplió"):
        ajuste_service.aplicar_ajuste_contrato(
            contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 3, 20)
        )
    db.session.expunge_all()


def test_monto_confirmado_distinto_se_rechaza(db_session):
    """El monto confirmado debe coincidir con el cálculo (anti-manipulación)."""
    contrato = _alta_contrato(db_session)
    _cargar_trimestre()

    with pytest.raises(ValueError, match="no coincide"):
        ajuste_service.aplicar_ajuste_contrato(
            contrato.id,
            nuevo_monto="999999.99",
            cuenta_id=contrato.cuenta_id,
            fecha_referencia=date(2026, 4, 15),
        )
    ajustado = ajuste_service.aplicar_ajuste_contrato(
        contrato.id,
        nuevo_monto="106635.90",
        cuenta_id=contrato.cuenta_id,
        fecha_referencia=date(2026, 4, 15),
    )
    assert float(ajustado.monto_mensual) == 106635.90
    db.session.expunge_all()


def test_alertas_incluyen_ajuste_listo(db_session):
    """Contrato con trimestre cumplido e índices completos entra en alertas."""
    contrato = _alta_contrato(db_session)
    _cargar_trimestre()

    alertas = alerta_service.obtener_alertas(cuenta_id=contrato.cuenta_id)

    assert "ajustes_ipc" in alertas
    pendientes = [a for a in alertas["ajustes_ipc"] if a["contrato_id"] == contrato.id]
    assert len(pendientes) == 1
    assert pendientes[0]["listo_para_aplicar"] is True
    assert pendientes[0]["fecha_proximo_ajuste"] == "2026-04-01"
    assert alertas["resumen"]["ajustes_alerta"] >= 1
    db.session.expunge_all()
