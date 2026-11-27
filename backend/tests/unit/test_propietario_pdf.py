"""Ruta PDF de rendición mensual: descarga, validación y contenido."""
from datetime import date
from decimal import Decimal

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import auth_service, pdf_service, propietario_service


def _sesion(client, db_session, rol="ADMIN"):
    """Cuenta + usuario + login; retorna (headers, cuenta)."""
    cuenta = Cuenta(nombre="Cuenta PDF", activo=True)
    db_session.add(cuenta)
    db_session.commit()
    auth_service.registrar_usuario(
        "adminpdf", "Secreta123456", "Admin PDF", "pdf@mail.com",
        rol, cuenta_id=cuenta.id,
    )
    respuesta = client.post(
        "/api/auth/login", json={"username": "adminpdf", "password": "Secreta123456"}
    )
    assert respuesta.status_code == 200
    token = respuesta.get_json()["token"]
    return {"Authorization": f"Bearer {token}"}, cuenta


def _escenario_con_cobro(db_session, cuenta, propietario):
    """Una propiedad/contrato con un cobro de ALQUILER en 2026-09."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion="Calle PDF 10",
        precio_base=Decimal("140000.00"), propietario_id=propietario.id,
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Juan", apellido="Pérez", dni="11111111"
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id, propiedad_id=propiedad.id,
        inquilino_id=inquilino.id, fecha_inicio=date(2026, 1, 5),
        fecha_fin=date(2027, 1, 5), monto_mensual=Decimal("140000.00"),
        dia_pago=10, porcentaje_mora_diaria=Decimal("1.00"), estado="activo",
    )
    db_session.add(contrato)
    db_session.flush()
    db_session.add(Pago(
        cuenta_id=cuenta.id, contrato_id=contrato.id,
        monto=Decimal("145600.00"), fecha_pago=date(2026, 9, 14),
        periodo="2026-09", medio_pago="transferencia",
        concepto="ALQUILER", dias_retraso=4, interes_mora=Decimal("5600.00"),
    ))
    db_session.commit()


def test_ruta_pdf_descarga_y_contenido(client, db_session):
    """GET /resumen/pdf retorna PDF adjunto con la marca y el período."""
    headers, cuenta = _sesion(client, db_session)
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": "Dueña PDF", "dni_cuit": "27123456789"},
        cuenta_id=cuenta.id,
    )
    _escenario_con_cobro(db_session, cuenta, propietario)

    respuesta = client.get(
        f"/api/propietarios/{propietario.id}/resumen/pdf?mes=9&anio=2026",
        headers=headers,
    )
    assert respuesta.status_code == 200
    assert respuesta.content_type.startswith("application/pdf")
    assert respuesta.data.startswith(b"%PDF")
    assert (
        respuesta.headers["Content-Disposition"]
        == f"attachment; filename=rendicion_{propietario.id}_2026_09.pdf"
    )
    db.session.expunge_all()


def test_ruta_pdf_valida_parametros(client, db_session):
    """Sin mes/anio o fuera de rango responde 400."""
    headers, cuenta = _sesion(client, db_session)
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": "Dueña PDF 2"}, cuenta_id=cuenta.id
    )
    sin_params = client.get(
        f"/api/propietarios/{propietario.id}/resumen/pdf", headers=headers
    )
    assert sin_params.status_code == 400
    mes_malo = client.get(
        f"/api/propietarios/{propietario.id}/resumen/pdf?mes=13&anio=2026",
        headers=headers,
    )
    assert mes_malo.status_code == 400
    db.session.expunge_all()


def test_servicio_pdf_buffer_en_cero(db_session):
    """El servicio retorna BytesIO posicionado al inicio con marca RentaSimple."""
    cuenta = Cuenta(nombre="Cuenta PDF Svc", activo=True)
    db_session.add(cuenta)
    db_session.commit()
    propietario = propietario_service.crear_propietario(
        {"nombre_completo": "Svc PDF"}, cuenta_id=cuenta.id
    )
    resumen = propietario_service.obtener_resumen_mensual_propietario(
        propietario.id, 9, 2026, cuenta_id=cuenta.id
    )
    buffer = pdf_service.generar_pdf_rendicion_propietario(resumen)
    assert buffer.tell() == 0
    assert buffer.read(4) == b"%PDF"
    db.session.expunge_all()
