"""Pruebas unitarias de baja de cuentas a nivel servicio."""
from datetime import date
from decimal import Decimal

import pytest

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import cuenta_service


def _crear_cuenta(db_session, nombre="Cuenta Test"):
    """Crea y persiste una cuenta de prueba."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.commit()
    return cuenta


def _grafo_completo(db_session, cuenta_id):
    """Arma usuario, propiedad, inquilino, contrato y pago de la cuenta."""
    db_session.add(
        Usuario(
            cuenta_id=cuenta_id,
            username=f"admin{cuenta_id}@test.com",
            password_hash="hash",
            nombre="Admin Test",
            email=f"admin{cuenta_id}@test.com",
            rol="ADMIN",
            activo=True,
        )
    )
    propiedad = Propiedad(
        cuenta_id=cuenta_id, direccion="Calle Test 123", precio_base=Decimal("100.00")
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta_id, nombre="Nom", apellido="Ape", dni="11111111"
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta_id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=date(2025, 1, 1),
        fecha_fin=date(2026, 1, 1),
        monto_mensual=Decimal("100.00"),
    )
    db_session.add(contrato)
    db_session.flush()
    db_session.add(
        Pago(
            cuenta_id=cuenta_id,
            contrato_id=contrato.id,
            monto=Decimal("100.00"),
            fecha_pago=date(2025, 2, 1),
            periodo="2025-02",
            medio_pago="efectivo",
        )
    )
    db_session.commit()


def test_eliminar_cuenta_existente_borra_grafo_completo(db_session):
    """La baja elimina cuenta y dependientes sin tocar otras cuentas."""
    objetivo = _crear_cuenta(db_session, "Borrar")
    testigo = _crear_cuenta(db_session, "Testigo")
    _grafo_completo(db_session, objetivo.id)
    _grafo_completo(db_session, testigo.id)

    assert cuenta_service.eliminar_cuenta(objetivo.id) is True

    assert db_session.get(Cuenta, objetivo.id) is None
    for modelo in (Usuario, Propiedad, Inquilino, Contrato, Pago):
        assert modelo.query.filter_by(cuenta_id=objetivo.id).count() == 0
        assert modelo.query.filter_by(cuenta_id=testigo.id).count() == 1
    assert db_session.get(Cuenta, testigo.id) is not None


def test_eliminar_cuenta_principal_bloqueada(db_session):
    """La cuenta id=1 no se puede eliminar."""
    if db_session.get(Cuenta, 1) is None:
        db_session.add(Cuenta(id=1, nombre="Propietario Principal", activo=True))
        db_session.commit()
    with pytest.raises(
        ValueError,
        match=r"No se puede eliminar la cuenta principal del sistema \(id=1\)\.",
    ):
        cuenta_service.eliminar_cuenta(1)
    assert db_session.get(Cuenta, 1) is not None


def test_eliminar_cuenta_principal_bloqueada_como_texto(db_session):
    """La guarda aplica también si el id llega como cadena."""
    with pytest.raises(ValueError, match="cuenta principal"):
        cuenta_service.eliminar_cuenta("1")


def test_eliminar_cuenta_inexistente(db_session):
    """Id sin cuenta asociada lanza ValueError."""
    with pytest.raises(ValueError, match="No existe la cuenta solicitada"):
        cuenta_service.eliminar_cuenta(9999)


def test_eliminar_cuenta_id_invalido(db_session):
    """Id no numérico lanza ValueError sin romper la sesión."""
    with pytest.raises(ValueError, match="No existe la cuenta solicitada"):
        cuenta_service.eliminar_cuenta("invalido")
    db_session.add(Cuenta(nombre="Sigue operativa", activo=True))
    db_session.commit()
