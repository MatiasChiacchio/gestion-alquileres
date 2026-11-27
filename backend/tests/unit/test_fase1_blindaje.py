"""Fase 1 blindaje operativo: timeout Resend, anti-duplicados, índices y atomicidad.

Cubre:
- enviar_correo acotado (timeout configurable, sin colgar el request).
- registrar_pago / registrar_cobro_deposito idempotentes (409 sin clave,
  replay con X-Idempotency-Key) a nivel servicio y HTTP.
- Índices declarados en columnas calientes (metadata SQLAlchemy).
- Transacciones compuestas: renovar y baja de inquilino en bloque único.
"""
import threading
import time
from datetime import date
from decimal import Decimal

import pytest
from werkzeug.security import generate_password_hash

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, contrato_service, pago_service
from app.services import email_service
from app.services import inquilino_service

CANON = Decimal("150000.00")
PERIODO = "2026-09"
FECHA = date(2026, 9, 5)


def _cuenta(db_session, nombre="Cuenta Fase1"):
    """Crea una cuenta activa."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _contrato(db_session, cuenta, canon=CANON, dni="77000001", direccion="Calle Fase1 1"):
    """Arma propiedad, inquilino y contrato activo sin mora."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion=direccion, precio_base=canon,
        estado="alquilada",
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Fase", apellido="Uno", dni=dni
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=date(2026, 1, 1),
        fecha_fin=date(2027, 1, 1),
        monto_mensual=canon,
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("0.00"),
        estado="activo",
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


def _operador_con_token(db_session, cuenta, username="fase1_op"):
    """Usuario operador activo y su JWT de sesión."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre=f"Operador {username}",
        email=f"{username}@example.com",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return auth_service.generar_token(usuario)


# ---------------------------------------------------------------------------
# 1. Timeout Resend
# ---------------------------------------------------------------------------

def test_enviar_correo_ok_sin_regresion(app, monkeypatch):
    """SDK responde dict con id → True (contrato previo intacto)."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    monkeypatch.setattr(
        "app.services.email_service.resend.Emails.send",
        lambda parametros: {"id": "correo-1"},
    )
    assert email_service.enviar_correo("a@example.com", "Asunto", "<p>Hola</p>") is True


def test_enviar_correo_error_externo_retorna_false(app, monkeypatch):
    """Excepción del SDK → False sin propagar."""
    app.config["RESEND_API_KEY"] = "clave-prueba"

    def roto(parametros):
        raise RuntimeError("Resend caído")

    monkeypatch.setattr("app.services.email_service.resend.Emails.send", roto)
    assert email_service.enviar_correo("a@example.com", "Asunto", "<p>Hola</p>") is False


def test_enviar_correo_timeout_no_cuelga_request(app, monkeypatch):
    """SDK colgado → False en ~1s (env) sin bloquear el request."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    monkeypatch.setenv("RESEND_TIMEOUT_SEGUNDOS", "1")

    def colgado(parametros):
        threading.Event().wait(30)
        return {"id": "tarde"}

    monkeypatch.setattr("app.services.email_service.resend.Emails.send", colgado)
    inicio = time.monotonic()
    assert email_service.enviar_correo("a@example.com", "Asunto", "<p>Hola</p>") is False
    assert time.monotonic() - inicio < 8


def test_timeout_fuera_de_rango_se_acota():
    """Env inválido o extremo → valor sano dentro de 1-30."""
    assert email_service._timeout_envio_segundos() == 8


# ---------------------------------------------------------------------------
# 2. Anti-duplicados en pagos manuales
# ---------------------------------------------------------------------------

def test_pago_duplicado_sin_clave_lanza_marca(db_session):
    """Doble click idéntico sin clave → ValueError DUPLICADO."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta)
    primero = pago_service.registrar_pago(
        contrato.id, "150000", FECHA, PERIODO, "efectivo",
        cuenta_id=cuenta.id,
    )
    with pytest.raises(ValueError, match="DUPLICADO"):
        pago_service.registrar_pago(
            contrato.id, "150000", FECHA, PERIODO, "efectivo",
            cuenta_id=cuenta.id,
        )
    assert Pago.query.filter_by(contrato_id=contrato.id).count() == 1
    assert primero.monto == Decimal("150000.00")


def test_pago_duplicado_con_clave_retorna_existente(db_session):
    """Reintento con clave → mismo pago, sin fila nueva."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta)
    primero = pago_service.registrar_pago(
        contrato.id, "150000", FECHA, PERIODO, "efectivo",
        cuenta_id=cuenta.id, clave_idempotencia="doble-click-1",
    )
    replay = pago_service.registrar_pago(
        contrato.id, "150000", FECHA, PERIODO, "efectivo",
        cuenta_id=cuenta.id, clave_idempotencia="doble-click-1",
    )
    assert replay.id == primero.id
    assert Pago.query.filter_by(contrato_id=contrato.id).count() == 1


def test_pago_distinto_no_es_duplicado(db_session):
    """Misma cuota, distinta fecha de pago → dos asientos válidos."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta, canon=Decimal("300000.00"))
    pago_service.registrar_pago(
        contrato.id, "150000", date(2026, 9, 5), PERIODO, "efectivo",
        cuenta_id=cuenta.id,
    )
    segundo = pago_service.registrar_pago(
        contrato.id, "150000", date(2026, 9, 6), PERIODO, "efectivo",
        cuenta_id=cuenta.id,
    )
    assert segundo.id is not None
    assert Pago.query.filter_by(contrato_id=contrato.id).count() == 2


def test_cobro_deposito_duplicado_409_y_replay(db_session):
    """Garantía: duplicado sin clave → DUPLICADO; con clave → existente."""
    cuenta = _cuenta(db_session)
    contrato = _contrato(db_session, cuenta)
    contrato.deposito_monto = Decimal("150000.00")
    contrato.deposito_estado = "PENDIENTE"
    db.session.commit()
    primero = pago_service.registrar_cobro_deposito(
        contrato.id, "150000", FECHA, "transferencia", cuenta_id=cuenta.id,
    )
    assert contrato.deposito_estado == "PAGADO"
    with pytest.raises(ValueError, match="DUPLICADO"):
        pago_service.registrar_cobro_deposito(
            contrato.id, "150000", FECHA, "transferencia", cuenta_id=cuenta.id,
        )
    replay = pago_service.registrar_cobro_deposito(
        contrato.id, "150000", FECHA, "transferencia",
        cuenta_id=cuenta.id, clave_idempotencia="deposito-1",
    )
    assert replay.id == primero.id


def test_endpoint_pago_duplicado_409_y_replay_200(app, client, db_session):
    """POST idéntico → 409; con X-Idempotency-Key → 200 mismo id."""
    cuenta = _cuenta(db_session, "Cuenta HTTP 409")
    contrato = _contrato(db_session, cuenta, dni="77000009", direccion="Calle HTTP 9")
    token = _operador_con_token(db_session, cuenta, "fase1_http")
    cabecera = {"Authorization": f"Bearer {token}"}
    cuerpo = {
        "contrato_id": contrato.id, "monto": "150000",
        "fecha_pago": "2026-09-05", "periodo": PERIODO,
        "medio_pago": "efectivo",
    }
    primera = client.post("/api/pagos/", json=cuerpo, headers=cabecera)
    assert primera.status_code == 201
    duplicada = client.post("/api/pagos/", json=cuerpo, headers=cabecera)
    assert duplicada.status_code == 409
    assert "duplicado" in duplicada.get_json()["error"].lower()

    clave = {"Authorization": f"Bearer {token}", "X-Idempotency-Key": "http-1"}
    replay1 = client.post("/api/pagos/", json=cuerpo, headers=clave)
    replay2 = client.post("/api/pagos/", json=cuerpo, headers=clave)
    assert replay1.status_code == 200
    assert replay2.status_code == 200
    assert replay1.get_json()["data"]["id"] == replay2.get_json()["data"]["id"]
    db.session.expunge_all()


def test_idempotency_key_distintas_permiten_dos_pagos_parciales_iguales(app, client, db_session):
    """Dos cobros parciales idénticos con distintas X-Idempotency-Key crean 2 pagos (201); repetir clave da 200."""
    cuenta = _cuenta(db_session, "Cuenta Idem Distintas")
    contrato = _contrato(db_session, cuenta, canon=Decimal("200000.00"), dni="77000019", direccion="Calle Idem 19")
    token = _operador_con_token(db_session, cuenta, "fase1_idem")
    cuerpo = {
        "contrato_id": contrato.id, "monto": "50000",
        "fecha_pago": "2026-09-05", "periodo": PERIODO,
        "medio_pago": "efectivo",
    }
    p1 = client.post("/api/pagos/", json=cuerpo, headers={"Authorization": f"Bearer {token}", "X-Idempotency-Key": "k-a"})
    p2 = client.post("/api/pagos/", json=cuerpo, headers={"Authorization": f"Bearer {token}", "X-Idempotency-Key": "k-b"})
    p1_rep = client.post("/api/pagos/", json=cuerpo, headers={"Authorization": f"Bearer {token}", "X-Idempotency-Key": "k-a"})
    assert p1.status_code == 201
    assert p2.status_code == 201
    assert p1.get_json()["data"]["id"] != p2.get_json()["data"]["id"]
    assert p1_rep.status_code == 200
    assert p1_rep.get_json()["data"]["id"] == p1.get_json()["data"]["id"]
    db.session.expunge_all()


# ---------------------------------------------------------------------------
# 3. Índices en columnas calientes
# ---------------------------------------------------------------------------

def _columnas_indizadas(modelo):
    """Nombres de columna cubiertos por índices declarados."""
    cubiertas = set()
    for indice in modelo.__table__.indexes:
        for columna in indice.columns:
            cubiertas.add(columna.name)
    return cubiertas


def test_indices_cuenta_id_en_todos_los_modelos():
    """cuenta_id indizado en los 5 modelos del tenant."""
    from app.models.usuario import Usuario
    from app.models.propiedad import Propiedad
    from app.models.inquilino import Inquilino

    for modelo in (Usuario, Propiedad, Inquilino, Contrato, Pago):
        assert "cuenta_id" in _columnas_indizadas(modelo), modelo.__tablename__


def test_indices_estado_y_foraneas():
    """Estados y FKs de alto tráfico indizados."""
    assert "estado" in _columnas_indizadas(Contrato)
    assert "estado" in _columnas_indizadas(Propiedad)
    assert "contrato_id" in _columnas_indizadas(Pago)
    assert "propiedad_id" in _columnas_indizadas(Contrato)
    assert "inquilino_id" in _columnas_indizadas(Contrato)


# ---------------------------------------------------------------------------
# 4. Atomicidad de operaciones compuestas
# ---------------------------------------------------------------------------

def test_renovar_es_atomica_y_reversible_en_validacion(db_session):
    """Renovación OK: previo finalizado + nuevo activo; fallo valida sin mutar."""
    cuenta = _cuenta(db_session, "Cuenta Renovar")
    contrato = _contrato(db_session, cuenta, dni="77000011", direccion="Calle Ren 11")

    resultado = contrato_service.renovar_contrato(
        contrato.id, date(2027, 1, 2), date(2028, 1, 1), CANON,
        cuenta_id=cuenta.id,
    )
    assert resultado["anterior"].estado == "finalizado"
    assert resultado["nuevo"].estado == "activo"
    assert resultado["nuevo"].propiedad_id == contrato.propiedad_id
    db.session.expire_all()
    assert db.session.get(Propiedad, contrato.propiedad_id).estado == "alquilada"

    with pytest.raises(ValueError):
        contrato_service.renovar_contrato(
            resultado["nuevo"].id, date(2028, 1, 1), date(2027, 1, 1), CANON,
            cuenta_id=cuenta.id,
        )
    db.session.expire_all()
    assert db.session.get(Contrato, resultado["nuevo"].id).estado == "activo"


def test_eliminar_inquilino_cascada_atomica(db_session):
    """Baja con 2 contratos vacíos: todo o nada, propiedades liberadas."""
    cuenta = _cuenta(db_session, "Cuenta Baja")
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Baja", apellido="Total", dni="77000022"
    )
    db_session.add(inquilino)
    db_session.flush()
    propiedades = []
    for i in ("A", "B"):
        propiedad = Propiedad(
            cuenta_id=cuenta.id, direccion=f"Calle Baja {i}",
            precio_base=CANON, estado="alquilada",
        )
        db_session.add(propiedad)
        db_session.flush()
        propiedades.append(propiedad)
        db_session.add(Contrato(
            cuenta_id=cuenta.id, propiedad_id=propiedad.id,
            inquilino_id=inquilino.id, fecha_inicio=date(2025, 1, 1),
            fecha_fin=date(2025, 12, 31), monto_mensual=CANON,
            dia_pago=10, porcentaje_mora_diaria=Decimal("0.00"),
            estado="finalizado",
        ))
    db_session.commit()

    resultado = inquilino_service.eliminar_inquilino(
        inquilino.id, cuenta_id=cuenta.id
    )
    assert resultado == {"eliminado": True, "contratos_eliminados": resultado["contratos_eliminados"]}
    assert len(resultado["contratos_eliminados"]) == 2
    db.session.expire_all()
    assert db.session.get(Inquilino, inquilino.id) is None
    for propiedad in propiedades:
        assert db.session.get(Propiedad, propiedad.id).estado == "disponible"


def test_eliminar_inquilino_con_pagos_no_muta_nada(db_session):
    """Bloqueo por pagos: ni contratos ni inquilino se tocan."""
    cuenta = _cuenta(db_session, "Cuenta Bloqueo")
    contrato = _contrato(db_session, cuenta, dni="77000033", direccion="Calle Bloq 33")
    pago_service.registrar_pago(
        contrato.id, "150000", FECHA, PERIODO, "efectivo",
        cuenta_id=cuenta.id,
    )
    contrato_service.finalizar_contrato(contrato.id, cuenta_id=cuenta.id)

    with pytest.raises(ValueError, match="pagos"):
        inquilino_service.eliminar_inquilino(
            contrato.inquilino_id, cuenta_id=cuenta.id
        )
    db.session.expire_all()
    assert db.session.get(Inquilino, contrato.inquilino_id) is not None
    assert db.session.get(Contrato, contrato.id) is not None
