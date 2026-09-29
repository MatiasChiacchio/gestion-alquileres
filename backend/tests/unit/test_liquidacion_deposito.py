"""Liquidación de depósitos: aviso Resend al finalizar/rescindir y endpoint de pendientes.

Reglas: al pasar a finalizado/rescindido con dinero en custodia (total o
parcial, no DEVUELTO/RETENIDO) se avisa al ADMIN de la cuenta con el
asunto "[Acción Requerida] Liquidación de Depósito - Contrato #<id>";
el fallo del envío jamás revierte la transacción; GET
/depositos-pendientes expone los pendientes con aislamiento multi-tenant.
"""
from datetime import date
from decimal import Decimal

from werkzeug.security import generate_password_hash

from app import db
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, contrato_service, pago_service

CANON = Decimal("150000.00")
DEPOSITO = "150000"


def _cuenta(db_session, nombre):
    """Crea una cuenta activa y la deja disponible en la sesión."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username, rol="OPERADOR", email=None):
    """Crea un usuario activo de la cuenta con clave válida."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre=f"{rol} {username}",
        email=email,
        rol=rol,
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def _contrato(db_session, cuenta, deposito=DEPOSITO, sufijo="1"):
    """Crea propiedad, inquilino y contrato activo de la cuenta."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion=f"Calle Liquidación {sufijo}", precio_base=CANON
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Liq", apellido="Uidacion",
        dni=f"660000{sufijo}", telefono="3815000000", email="liq@example.com",
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, date(2026, 9, 1), date(2027, 9, 1), CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00",
        cuenta_id=cuenta.id, deposito_monto=deposito,
    )


def _cobrar_total(db_session, contrato):
    """Cobra el depósito completo dejando el contrato en PAGADO."""
    return pago_service.registrar_cobro_deposito(
        contrato.id, DEPOSITO, date(2026, 9, 5), "transferencia",
        cuenta_id=contrato.cuenta_id,
    )


def _entorno_con_admin(db_session, nombre="Cuenta Liquidación"):
    """Cuenta con ADMIN (email válido) y operador para firmar el JWT."""
    cuenta = _cuenta(db_session, nombre)
    _usuario(db_session, cuenta, "liq_admin", rol="ADMIN", email="admin@example.com")
    operador = _usuario(db_session, cuenta, "liq_op")
    return cuenta, operador


def _correos_capturados(monkeypatch):
    """Parchea enviar_correo (sin HTTP real) y retorna los llamados."""
    llamados = []

    def falso(destinatario, asunto, html, texto_plano=None):
        llamados.append({
            "destinatario": destinatario,
            "asunto": asunto,
            "html": html,
            "texto_plano": texto_plano,
        })
        return True

    monkeypatch.setattr(
        "app.services.email_service.enviar_correo", falso
    )
    return llamados


def test_finalizar_con_custodia_envia_aviso_al_admin(app, db_session, monkeypatch):
    """Finalizar con PAGADO avisa al ADMIN sin alterar la transacción."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    cuenta, _ = _entorno_con_admin(db_session)
    contrato = _contrato(db_session, cuenta)
    _cobrar_total(db_session, contrato)
    llamados = _correos_capturados(monkeypatch)

    finalizado = contrato_service.finalizar_contrato(
        contrato.id, cuenta_id=cuenta.id
    )

    assert finalizado.estado == "finalizado"
    assert finalizado.propiedad.estado == "disponible"
    assert len(llamados) == 1
    aviso = llamados[0]
    assert aviso["destinatario"] == "admin@example.com"
    assert aviso["asunto"] == (
        f"[Acción Requerida] Liquidación de Depósito - Contrato #{contrato.id}"
    )
    assert "Calle Liquidación 1" in aviso["html"]
    assert "Liq Uidacion" in aviso["html"]
    assert "inspeccion" in aviso["texto_plano"].lower()
    db.session.expunge_all()


def test_fallo_de_resend_no_revierte_finalizacion(app, db_session, monkeypatch):
    """Si Resend falla, la finalización queda confirmada igual."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    cuenta, _ = _entorno_con_admin(db_session)
    contrato = _contrato(db_session, cuenta)
    _cobrar_total(db_session, contrato)
    monkeypatch.setattr(
        "app.services.email_service.enviar_correo", lambda *a, **k: False
    )

    finalizado = contrato_service.finalizar_contrato(
        contrato.id, cuenta_id=cuenta.id
    )

    assert finalizado.estado == "finalizado"
    assert finalizado.propiedad.estado == "disponible"
    db.session.expunge_all()


def test_finalizar_sin_custodia_no_avisa(app, db_session, monkeypatch):
    """Sin depósito pactado no se dispara ningún correo."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    cuenta, _ = _entorno_con_admin(db_session)
    contrato = _contrato(db_session, cuenta, deposito=None)
    llamados = _correos_capturados(monkeypatch)

    contrato_service.finalizar_contrato(contrato.id, cuenta_id=cuenta.id)

    assert llamados == []
    db.session.expunge_all()


def test_finalizar_ya_liquidado_no_avisa(app, db_session, monkeypatch):
    """Depósito DEVUELTO antes del cierre: nada que liquidar, sin aviso."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    cuenta, _ = _entorno_con_admin(db_session)
    contrato = _contrato(db_session, cuenta)
    _cobrar_total(db_session, contrato)
    pago_service.actualizar_estado_deposito(
        contrato.id, "DEVUELTO", cuenta_id=cuenta.id
    )
    llamados = _correos_capturados(monkeypatch)

    contrato_service.rescindir_contrato(
        contrato.id, cuenta_id=cuenta.id
    )

    assert llamados == []
    db.session.expunge_all()


def test_rescindir_por_endpoint_envia_aviso(app, client, db_session, monkeypatch):
    """PUT /estado a rescindido con custodia también dispara el aviso."""
    app.config["RESEND_API_KEY"] = "clave-prueba"
    cuenta, operador = _entorno_con_admin(db_session)
    contrato = _contrato(db_session, cuenta)
    _cobrar_total(db_session, contrato)
    llamados = _correos_capturados(monkeypatch)
    token = auth_service.generar_token(operador)

    respuesta = client.put(
        f"/api/contratos/{contrato.id}/estado",
        json={"estado": "rescindido", "motivo_rescision": "Mutuo acuerdo"},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["estado"] == "rescindido"
    assert len(llamados) == 1
    assert f"Contrato #{contrato.id}" in llamados[0]["asunto"]
    db.session.expunge_all()


def test_endpoint_pendientes_con_aislamiento(app, client, db_session):
    """Solo finalizados/rescindidos con custodia de la cuenta, con totales."""
    cuenta, operador = _entorno_con_admin(db_session)
    token = auth_service.generar_token(operador)
    cabecera = {"Authorization": f"Bearer {token}"}

    pendiente = _contrato(db_session, cuenta, sufijo="1")
    _cobrar_total(db_session, pendiente)
    contrato_service.finalizar_contrato(pendiente.id, cuenta_id=cuenta.id)

    liquidado = _contrato(db_session, cuenta, sufijo="2")
    _cobrar_total(db_session, liquidado)
    pago_service.actualizar_estado_deposito(
        liquidado.id, "RETENIDO", cuenta_id=cuenta.id
    )
    contrato_service.finalizar_contrato(liquidado.id, cuenta_id=cuenta.id)

    activo = _contrato(db_session, cuenta, sufijo="3")
    _cobrar_total(db_session, activo)

    neutral = _contrato(db_session, cuenta, deposito=None, sufijo="4")
    contrato_service.finalizar_contrato(neutral.id, cuenta_id=cuenta.id)

    otra = _cuenta(db_session, "Otra Cuenta")
    ajeno = _contrato(db_session, otra, sufijo="5")
    pago_service.registrar_cobro_deposito(
        ajeno.id, DEPOSITO, date(2026, 9, 5), "efectivo", cuenta_id=otra.id
    )
    contrato_service.finalizar_contrato(ajeno.id, cuenta_id=otra.id)

    respuesta = client.get(
        "/api/contratos/depositos-pendientes", headers=cabecera
    )

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    assert datos["cantidad"] == 1
    assert datos["total_en_custodia"] == 150000.00
    item = datos["pendientes"][0]
    assert item["contrato_id"] == pendiente.id
    assert item["estado_contrato"] == "finalizado"
    assert item["propiedad"] == "Calle Liquidación 1"
    assert item["inquilino"] == "Liq Uidacion"
    assert item["fecha_fin"] == "2027-09-01"
    assert item["deposito_monto"] == 150000.00
    assert item["total_cobrado"] == 150000.00
    assert item["deposito_estado"] == "PAGADO"
    db.session.expunge_all()
