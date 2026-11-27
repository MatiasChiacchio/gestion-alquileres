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
    frecuencia=3,
    fin=date(2027, 1, 15),
    mora="0.00",
):
    """Cuenta + propiedad + inquilino + contrato activo con ajuste IPC."""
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
        fecha_fin=fin,
        monto_mensual=Decimal(canon),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal(mora),
        estado="activo",
        tipo_ajuste="IPC",
        frecuencia_ajuste_meses=frecuencia,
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


# ---------------------------------------------------------------------------
# Proyección del próximo ajuste: contratos iniciados en 2024/2025 no deben
# exponer fechas de ajuste ya vencidas en la columna "Próx. ajuste IPC".
# ---------------------------------------------------------------------------


def test_proximo_ajuste_cuatrimestral_iniciado_2024_proyecta_2027(db_session):
    """Inicio 2024 + cuatrimestral: el próximo ajuste cae a futuro (2027)."""
    contrato = _alta_contrato(
        db_session,
        inicio=date(2024, 2, 10),
        frecuencia=4,
        fin=date(2027, 2, 10),
    )

    referencia = date(2026, 10, 17)
    proximo = ajuste_service.fecha_proximo_ajuste(contrato, fecha_referencia=referencia)

    # Ciclos desde 2024-06-01 cada 4 meses; el último vencido es 2026-10-01.
    assert proximo == date(2027, 2, 1)
    assert proximo > referencia
    db.session.expunge_all()


def test_proximo_ajuste_semestral_iniciado_2025_proyecta_2027(db_session):
    """Inicio 2025 + semestral: el próximo ajuste cae a futuro (2027)."""
    contrato = _alta_contrato(
        db_session,
        inicio=date(2025, 3, 1),
        frecuencia=6,
        fin=date(2027, 3, 1),
    )

    referencia = date(2026, 10, 17)
    proximo = ajuste_service.fecha_proximo_ajuste(contrato, fecha_referencia=referencia)

    # Ciclos 2025-09-01, 2026-03-01 y 2026-09-01 (vencido); sigue 2027-03-01.
    assert proximo == date(2027, 3, 1)
    assert proximo > referencia
    db.session.expunge_all()


def test_contrato_2024_con_ajuste_vencido_marca_pendiente(db_session):
    """Contrato de 2024 sin ajustes: pendiente con proyección a futuro."""
    contrato = _alta_contrato(
        db_session, inicio=date(2024, 1, 1), frecuencia=3, fin=date(2027, 1, 1)
    )

    estado = ajuste_service.estado_ajuste_contrato(
        contrato, fecha_referencia=date(2026, 10, 17)
    )

    assert estado["ajuste_pendiente"] is True
    assert estado["fecha_ajuste_pendiente"] == "2024-04-01"
    assert estado["periodos_pendientes"] == 11
    assert estado["fecha_proximo_ajuste"] == "2027-01-01"
    db.session.expunge_all()


def test_to_dict_expone_proximo_ajuste_futuro_y_pendiente(db_session):
    """El serializer nunca expone una fecha de ajuste pasada."""
    contrato = _alta_contrato(
        db_session, inicio=date(2024, 1, 1), frecuencia=3, fin=date(2027, 1, 1)
    )

    datos = contrato.to_dict()
    from app.utils.fechas import hoy_local

    hoy = hoy_local()

    assert datos["ajuste_pendiente"] is True
    assert datos["fecha_ajuste_pendiente"] == "2024-04-01"
    assert datos["periodos_ajuste_pendientes"] == 11
    assert datos["fecha_proximo_ajuste"] is not None
    assert date.fromisoformat(datos["fecha_proximo_ajuste"]) > hoy
    db.session.expunge_all()


def test_alertas_informan_arrastre_de_ciclos(db_session):
    """La alerta conserva el ciclo vencido y suma la proyección a futuro."""
    contrato = _alta_contrato(
        db_session, inicio=date(2025, 1, 1), frecuencia=3, fin=date(2027, 1, 1)
    )

    pendientes = ajuste_service.contratos_con_ajuste_pendiente(
        cuenta_id=contrato.cuenta_id, fecha_referencia=date(2026, 10, 17)
    )
    alerta = next(p for p in pendientes if p["contrato_id"] == contrato.id)

    assert alerta["fecha_proximo_ajuste"] == "2025-04-01"
    assert alerta["fecha_proximo_ajuste_proyectado"] == "2027-01-01"
    assert alerta["periodos_pendientes"] == 7
    db.session.expunge_all()


def test_contrato_al_dia_no_marca_pendiente(db_session):
    """Un ajuste reciente proyecta borde futuro sin marcar pendiente."""
    contrato = _alta_contrato(
        db_session, inicio=date(2026, 1, 1), frecuencia=3, fin=date(2027, 1, 1)
    )

    estado = ajuste_service.estado_ajuste_contrato(
        contrato, fecha_referencia=date(2026, 3, 20)
    )

    assert estado["ajuste_pendiente"] is False
    assert estado["periodos_pendientes"] == 0
    assert estado["fecha_proximo_ajuste"] == "2026-04-01"
    db.session.expunge_all()


def test_mora_diaria_acepta_decimales(db_session):
    """El % de mora diaria admite 0,05 / 0,1 sin perder precisión."""
    contrato = _alta_contrato(
        db_session, inicio=date(2026, 1, 1), fin=date(2027, 1, 1), mora="0.05"
    )
    assert float(contrato.porcentaje_mora_diaria) == 0.05
    assert contrato.to_dict()["porcentaje_mora_diaria"] == 0.05

    otra = _alta_contrato(
        db_session, inicio=date(2026, 1, 1), fin=date(2027, 1, 1), mora="0.1"
    )
    assert float(otra.porcentaje_mora_diaria) == 0.1
    db.session.expunge_all()


def test_crear_contrato_with_mora_decimal_con_coma(db_session):
    """El alta por servicio normaliza la coma y conserva los decimales."""
    from app.services import contrato_service

    cuenta = _cuenta(db_session, nombre="Cuenta Mora")
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Calle Mora 50",
        precio_base=Decimal("100000"),
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Mo", apellido="Ra", dni="66666666"
    )
    db_session.add(inquilino)
    db_session.commit()

    contrato = contrato_service.crear_contrato(
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio="2026-01-01",
        fecha_fin="2027-01-01",
        monto_mensual="100000",
        porcentaje_mora_diaria="0,05",
        cuenta_id=cuenta.id,
    )
    assert float(contrato.porcentaje_mora_diaria) == 0.05

    # Segunda propiedad disponible: el alta anterior quedó 'alquilada'.
    libre = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Calle Mora 51",
        precio_base=Decimal("100000"),
    )
    db_session.add(libre)
    db_session.commit()

    with pytest.raises(ValueError, match="2 decimales"):
        contrato_service.crear_contrato(
            propiedad_id=libre.id,
            inquilino_id=inquilino.id,
            fecha_inicio="2026-01-01",
            fecha_fin="2027-01-01",
            monto_mensual="100000",
            porcentaje_mora_diaria="0.005",
            cuenta_id=cuenta.id,
        )
    db.session.expunge_all()
