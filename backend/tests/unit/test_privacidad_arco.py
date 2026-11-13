"""Pruebas del paquete de privacidad (Ley 25.326).

Cubre el enmascarado de DNI en el recibo público, la vigencia corta del
token de recibo y los derechos ARCO de auto-servicio (exportar y eliminar
la cuenta con confirmación de contraseña).
"""
import io
import json
from datetime import date, datetime, timedelta
from decimal import Decimal

import jwt
import pytest

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.models.usuario import Usuario
from app.services import auth_service, pdf_service


def _crear_cuenta_con_admin(
    nombre="Cuenta ARCO",
    username="arco_admin",
    password="clave-arco-123456",
    rol="ADMIN",
):
    """Crea una cuenta y su usuario con contraseña real hasheada."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db.session.add(cuenta)
    db.session.commit()
    usuario = auth_service.registrar_usuario(
        username=username,
        password=password,
        nombre="Admin ARCO",
        email=f"{username}@example.com",
        rol=rol,
        cuenta_id=cuenta.id,
    )
    return cuenta, usuario


def _crear_grafo(cuenta_id, dni="12345678"):
    """Arma propietario, propiedad, inquilino, contrato y pago de la cuenta."""
    propietario = Propietario(
        cuenta_id=cuenta_id,
        nombre_completo="Ana Propietaria",
        dni_cuit="20111111112",
        email="ana.propietaria@example.com",
        telefono="111111111",
        cbu_alias="ana.propietaria.mp",
        notas="Sin datos sensibles.",
    )
    db.session.add(propietario)
    db.session.flush()
    propiedad = Propiedad(
        cuenta_id=cuenta_id,
        propietario_id=propietario.id,
        direccion="Calle Falsa 123",
        tipo="departamento",
        precio_base=Decimal("100000.00"),
        estado="alquilada",
    )
    db.session.add(propiedad)
    db.session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta_id,
        nombre="Juan",
        apellido="Inquilino",
        dni=dni,
        telefono="222222222",
        email="juan.inquilino@example.com",
    )
    db.session.add(inquilino)
    db.session.flush()
    contrato = Contrato(
        cuenta_id=cuenta_id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=date(2025, 1, 1),
        fecha_fin=date(2026, 1, 1),
        monto_mensual=Decimal("100000.00"),
    )
    db.session.add(contrato)
    db.session.flush()
    pago = Pago(
        cuenta_id=cuenta_id,
        contrato_id=contrato.id,
        monto=Decimal("100000.00"),
        fecha_pago=date(2025, 2, 1),
        periodo="2025-02",
        medio_pago="efectivo",
    )
    db.session.add(pago)
    db.session.commit()
    return propietario, propiedad, inquilino, contrato, pago


def _autorizacion(usuario):
    """Arma el header Bearer con un JWT de sesión vigente."""
    return {"Authorization": f"Bearer {auth_service.generar_token(usuario)}"}


# ---------------------------------------------------------------------------
# 1. Enmascarado de DNI en recibos públicos
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("entrada", "esperado"),
    [
        ("12345678", "**.***.678"),
        ("12.345.678", "**.***.678"),
        ("20-11111111-2", "**.***.112"),
        ("123", "***"),
        ("", "***"),
        (None, "***"),
    ],
)
def test_enmascarar_dni_conserva_solo_ultimos_tres(entrada, esperado):
    """El helper normaliza formatos y nunca deja ver más de 3 dígitos."""
    assert pdf_service._enmascarar_dni(entrada) == esperado


def test_recibo_pdf_publico_aplica_el_enmascarado(app, monkeypatch):
    """El PDF público pasa el DNI por el enmascarador antes de dibujarlo."""
    llamadas = []

    def _espia(valor):
        llamadas.append(valor)
        return "**.***.678"

    monkeypatch.setattr(pdf_service, "_enmascarar_dni", _espia)
    cuenta, _usuario = _crear_cuenta_con_admin(username="pdf_publico")
    _prop, _propiedad, _inq, _contrato, pago = _crear_grafo(cuenta.id, dni="12345678")

    pdf_publico = pdf_service.generar_recibo_pdf_bytes(
        pago, enmascarar_dni=True
    ).getvalue()

    assert pdf_publico.startswith(b"%PDF")
    assert llamadas == ["12345678"]


def test_recibo_pdf_interno_conserva_el_dni_completo(app, monkeypatch):
    """La vista autenticada no invoca el enmascarador (DNI completo)."""
    llamadas = []

    def _espia(valor):
        llamadas.append(valor)
        return "***"

    monkeypatch.setattr(pdf_service, "_enmascarar_dni", _espia)
    cuenta, _usuario = _crear_cuenta_con_admin(username="pdf_interno")
    _prop, _propiedad, _inq, _contrato, pago = _crear_grafo(cuenta.id, dni="12345678")

    pdf_interno = pdf_service.generar_recibo_pdf_bytes(pago).getvalue()

    assert pdf_interno.startswith(b"%PDF")
    assert llamadas == []


def test_ruta_publica_pide_dni_enmascarado(app, client, monkeypatch):
    """La ruta con token de recibo delega en el PDF con enmascarar_dni=True."""
    capturado = {}

    def _pdf_falso(pago, enmascarar_dni=False):
        capturado["enmascarar_dni"] = enmascarar_dni
        return io.BytesIO(b"%PDF-1.4\n%recibo de prueba")

    monkeypatch.setattr(pdf_service, "generar_recibo_pdf_bytes", _pdf_falso)
    cuenta, _usuario = _crear_cuenta_con_admin(username="ruta_publica")
    _prop, _propiedad, _inq, _contrato, pago = _crear_grafo(cuenta.id)
    token = auth_service.generar_token_recibo(pago.id)

    respuesta = client.get(f"/api/pagos/{pago.id}/recibo?token={token}")

    assert respuesta.status_code == 200
    assert capturado["enmascarar_dni"] is True


def test_ruta_autenticada_no_enmascara_dni(app, client, monkeypatch):
    """La descarga con sesión interna conserva el DNI completo."""
    capturado = {}

    def _pdf_falso(pago, enmascarar_dni=False):
        capturado["enmascarar_dni"] = enmascarar_dni
        return io.BytesIO(b"%PDF-1.4\n%recibo de prueba")

    monkeypatch.setattr(pdf_service, "generar_recibo_pdf_bytes", _pdf_falso)
    cuenta, usuario = _crear_cuenta_con_admin(username="ruta_interna")
    _prop, _propiedad, _inq, _contrato, pago = _crear_grafo(cuenta.id)

    respuesta = client.get(
        f"/api/pagos/{pago.id}/recibo", headers=_autorizacion(usuario)
    )

    assert respuesta.status_code == 200
    assert capturado["enmascarar_dni"] is False


# ---------------------------------------------------------------------------
# 2. Vigencia del token de recibo
# ---------------------------------------------------------------------------

def test_token_recibo_vigencia_por_defecto_30_dias(app):
    """Sin configuración, el enlace público vive 30 días (no 365)."""
    token = auth_service.generar_token_recibo(42)
    datos = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
    restante = datetime.utcfromtimestamp(datos["exp"]) - datetime.utcnow()
    assert timedelta(days=29, hours=23) < restante <= timedelta(days=30, minutes=1)


def test_token_recibo_vigencia_configurable_por_entorno(app):
    """RECIBO_TOKEN_EXP_DAYS permite acortar o extender la vigencia."""
    app.config["RECIBO_TOKEN_EXP_DAYS"] = 7
    token = auth_service.generar_token_recibo(42)
    datos = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
    restante = datetime.utcfromtimestamp(datos["exp"]) - datetime.utcnow()
    assert timedelta(days=6, hours=23) < restante <= timedelta(days=7, minutes=1)


# ---------------------------------------------------------------------------
# 3. Derecho de acceso: exportación de la cuenta
# ---------------------------------------------------------------------------

def test_exportar_mi_cuenta_devuelve_json_completo(app, client):
    """El ADMIN descarga un JSON con todas las entidades de su cuenta."""
    cuenta, usuario = _crear_cuenta_con_admin(username="export_admin")
    _crear_grafo(cuenta.id)

    respuesta = client.get(
        "/api/auth/mi-cuenta/exportar", headers=_autorizacion(usuario)
    )

    assert respuesta.status_code == 200
    assert "attachment" in respuesta.headers["Content-Disposition"]
    assert respuesta.headers["Cache-Control"] == "no-store"
    datos = json.loads(respuesta.get_data(as_text=True))
    assert datos["cuenta"]["id"] == cuenta.id
    assert len(datos["usuarios"]) == 1
    assert len(datos["propiedades"]) == 1
    assert len(datos["propietarios"]) == 1
    assert len(datos["inquilinos"]) == 1
    assert len(datos["contratos"]) == 1
    assert len(datos["pagos"]) == 1
    assert "password_hash" not in respuesta.get_data(as_text=True)


def test_exportar_mi_cuenta_rechaza_operador(app, client):
    """Un OPERADOR no puede descargar los datos personales de todo el tenant."""
    cuenta, _admin = _crear_cuenta_con_admin(username="export_admin2")
    operador = auth_service.registrar_usuario(
        username="export_operador",
        password="clave-operador-123456",
        nombre="Operador",
        email="export.operador@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta.id,
    )

    respuesta = client.get(
        "/api/auth/mi-cuenta/exportar", headers=_autorizacion(operador)
    )

    assert respuesta.status_code == 403


# ---------------------------------------------------------------------------
# 4. Derecho de supresión: baja de la cuenta
# ---------------------------------------------------------------------------

def test_eliminar_mi_cuenta_exige_password(app, client):
    """Sin contraseña o con una incorrecta no se borra nada."""
    cuenta, usuario = _crear_cuenta_con_admin(username="baja_admin")
    _crear_grafo(cuenta.id)
    headers = _autorizacion(usuario)

    sin_password = client.delete("/api/auth/mi-cuenta", headers=headers, json={})
    incorrecta = client.delete(
        "/api/auth/mi-cuenta", headers=headers, json={"password": "no-es-la-clave"}
    )

    assert sin_password.status_code == 400
    assert incorrecta.status_code == 401
    assert db.session.get(Cuenta, cuenta.id) is not None


def test_eliminar_mi_cuenta_borra_el_grafo_completo(app, client):
    """Con la contraseña correcta se elimina la cuenta y todos sus datos."""
    cuenta, usuario = _crear_cuenta_con_admin(username="baja_admin2")
    _crear_grafo(cuenta.id)
    cuenta_id = cuenta.id

    respuesta = client.delete(
        "/api/auth/mi-cuenta",
        headers=_autorizacion(usuario),
        json={"password": "clave-arco-123456"},
    )

    assert respuesta.status_code == 200
    db.session.expire_all()
    assert db.session.get(Cuenta, cuenta_id) is None
    for modelo in (Usuario, Propiedad, Propietario, Inquilino, Contrato, Pago):
        assert modelo.query.filter_by(cuenta_id=cuenta_id).count() == 0


def test_eliminar_mi_cuenta_rechaza_operador(app, client):
    """Un OPERADOR no puede eliminar la cuenta de la organización."""
    cuenta, _admin = _crear_cuenta_con_admin(username="baja_admin3")
    operador = auth_service.registrar_usuario(
        username="baja_operador",
        password="clave-operador-123456",
        nombre="Operador",
        email="baja.operador@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta.id,
    )

    respuesta = client.delete(
        "/api/auth/mi-cuenta",
        headers=_autorizacion(operador),
        json={"password": "clave-operador-123456"},
    )

    assert respuesta.status_code == 403
    assert db.session.get(Cuenta, cuenta.id) is not None


def test_eliminar_cuenta_principal_sigue_protegida(app, client):
    """La cuenta id=1 no se puede borrar desde la API (409)."""
    if db.session.get(Cuenta, 1) is None:
        db.session.add(Cuenta(id=1, nombre="Propietario Principal", activo=True))
        db.session.commit()
    usuario = auth_service.registrar_usuario(
        username="main_admin",
        password="clave-main-123456",
        nombre="Admin Principal",
        email="main.admin@example.com",
        rol="ADMIN",
        cuenta_id=1,
    )

    respuesta = client.delete(
        "/api/auth/mi-cuenta",
        headers=_autorizacion(usuario),
        json={"password": "clave-main-123456"},
    )

    assert respuesta.status_code == 409
    assert "cuenta principal" in respuesta.get_json()["error"]
    assert db.session.get(Cuenta, 1) is not None
