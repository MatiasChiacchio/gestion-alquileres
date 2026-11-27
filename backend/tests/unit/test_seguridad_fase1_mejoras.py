"""Pruebas de seguridad críticas (Fase 1): cuenta inactiva, roles, banco y ARCO."""
from pathlib import Path
from unittest.mock import patch


from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import auth_service, cuenta_service, email_service
from datetime import date
from decimal import Decimal


def _crear_cuenta_y_admin(db_session, nombre="Inmobiliaria Segura", username="seg_admin", rol="ADMIN"):
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.commit()
    usuario = auth_service.registrar_usuario(
        username=username,
        password="clave-segura-123456",
        nombre="Admin Seguro",
        email=f"{username}@example.com",
        rol=rol,
        cuenta_id=cuenta.id,
    )
    return cuenta, usuario


def test_cuenta_inactiva_bloquea_login_y_rutas_protegidas(app, client, db_session):
    """Si la Cuenta (tenant) está inactiva, login y JWT vigente devuelven 403."""
    cuenta, admin = _crear_cuenta_y_admin(db_session, username="tenant_susp")
    token = auth_service.generar_token(admin)
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200

    cuenta.activo = False
    db_session.commit()

    # JWT vigente rechazado con 403
    resp_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert resp_me.status_code == 403

    # Login rechazado con 403
    resp_login = client.post(
        "/api/auth/login",
        json={"username": "tenant_susp", "password": "clave-segura-123456"},
    )
    assert resp_login.status_code == 403


def test_cambiar_rol_revoca_jwt_anterior(app, client, db_session):
    """Cambiar el rol de un usuario incrementa token_version e invalida su JWT previo."""
    cuenta, admin = _crear_cuenta_y_admin(db_session, username="rol_actor")
    otro_admin = auth_service.registrar_usuario(
        username="rol_objetivo",
        password="clave-objetivo-123456",
        nombre="Objetivo",
        email="rol.objetivo@example.com",
        rol="ADMIN",
        cuenta_id=cuenta.id,
    )
    token_viejo = auth_service.generar_token(otro_admin)
    version_previa = otro_admin.token_version or 1

    actualizado = auth_service.cambiar_rol_usuario(
        admin.id, otro_admin.id, "OPERADOR", cuenta_id=cuenta.id
    )
    assert actualizado.rol == "OPERADOR"
    assert actualizado.token_version == version_previa + 1
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token_viejo}"}).status_code == 401


def test_datos_bancarios_aislados_por_tenant(app, client, db_session):
    """Cada cuenta configura sus propios datos bancarios; nunca filtra el CBU global a otro tenant."""
    app.config["TRANSFER_BANCO"] = "Banco Global"
    app.config["TRANSFER_CBU"] = "0000000000000000000001"
    app.config["TRANSFER_ALIAS"] = "GLOBAL.ALIAS"
    app.config["TRANSFER_TITULAR"] = "Titular Global"

    cuenta2, admin2 = _crear_cuenta_y_admin(db_session, nombre="Inmo Dos", username="inmo_dos")
    # Tenant 2 sin datos propios NO recibe los del .env global.
    assert email_service._datos_bancarios(cuenta2.id) == {
        "banco": "",
        "cbu": "",
        "alias": "",
        "titular": "",
    }
    # Cuenta principal id=1 sí conserva fallback legacy si no tiene propios.
    if db_session.get(Cuenta, 1) is None:
        db_session.add(Cuenta(id=1, nombre="Principal", activo=True))
        db_session.commit()
    assert email_service._datos_bancarios(1)["cbu"] == "0000000000000000000001"

    # Operador no puede modificar datos bancarios (403); ADMIN sí (200).
    op2 = auth_service.registrar_usuario(
        username="op_dos",
        password="clave-operador-123",
        nombre="Op Dos",
        email="op.dos@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta2.id,
    )
    resp_op = client.put(
        "/api/auth/mi-cuenta/datos-bancarios",
        headers={"Authorization": f"Bearer {auth_service.generar_token(op2)}"},
        json={"transfer_cbu": "111"},
    )
    assert resp_op.status_code == 403

    resp_admin = client.put(
        "/api/auth/mi-cuenta/datos-bancarios",
        headers={"Authorization": f"Bearer {auth_service.generar_token(admin2)}"},
        json={
            "transfer_banco": "Banco Dos",
            "transfer_cbu": "2222222222222222222222",
            "transfer_alias": "INMO.DOS",
            "transfer_titular": "Inmobiliaria Dos SRL",
        },
    )
    assert resp_admin.status_code == 200
    datos = email_service._datos_bancarios(cuenta2.id)
    assert datos["banco"] == "Banco Dos"
    assert datos["cbu"] == "2222222222222222222222"


def test_eliminar_cuenta_limpia_adjuntos_locales_y_remotos(app, db_session, tmp_path):
    """ARCO supresión: borra adjuntos en disco y solicita destroy en Cloudinary."""
    app.config["CARPETA_ADJUNTOS"] = str(tmp_path / "adjuntos_arco")
    carpeta = Path(app.config["CARPETA_ADJUNTOS"])
    carpeta.mkdir(parents=True, exist_ok=True)
    archivo_local = carpeta / "contrato_arco_1.pdf"
    archivo_local.write_bytes(b"%PDF-1.4\n%%EOF")

    cuenta, _ = _crear_cuenta_y_admin(db_session, nombre="Cuenta Adj Arco", username="adj_arco")
    prop = Propiedad(cuenta_id=cuenta.id, direccion="Calle Arco 1", precio_base=Decimal("100000"), estado="alquilada")
    inq = Inquilino(cuenta_id=cuenta.id, nombre="A", apellido="B", dni="99887766")
    db_session.add_all([prop, inq])
    db_session.flush()
    c_local = Contrato(
        cuenta_id=cuenta.id, propiedad_id=prop.id, inquilino_id=inq.id,
        fecha_inicio=date(2026, 1, 1), fecha_fin=date(2027, 1, 1),
        monto_mensual=Decimal("100000"), archivo_adjunto="contrato_arco_1.pdf", estado="finalizado",
    )
    c_remoto = Contrato(
        cuenta_id=cuenta.id, propiedad_id=prop.id, inquilino_id=inq.id,
        fecha_inicio=date(2025, 1, 1), fecha_fin=date(2025, 12, 31),
        monto_mensual=Decimal("90000"),
        archivo_adjunto="https://res.cloudinary.com/demo/raw/upload/v1/gestion_alquileres/contratos/c2.pdf",
        estado="finalizado",
    )
    db_session.add_all([c_local, c_remoto])
    db_session.commit()

    with patch("app.services.contrato_service._destruir_recurso_cloudinary") as mock_destroy:
        assert cuenta_service.eliminar_cuenta(cuenta.id) is True

    assert not archivo_local.exists()
    mock_destroy.assert_called_once_with(
        "https://res.cloudinary.com/demo/raw/upload/v1/gestion_alquileres/contratos/c2.pdf"
    )


def test_recibo_usa_backend_url_y_cache_control_no_store(app, client, db_session):
    """recibo-token usa BACKEND_URL (evita Host injection) y recibo responde no-store."""
    app.config["BACKEND_URL"] = "https://api.rentasimple.example"
    cuenta, admin = _crear_cuenta_y_admin(db_session, username="rec_seg")
    prop = Propiedad(cuenta_id=cuenta.id, direccion="Av Seguridad 10", precio_base=Decimal("100000"), estado="alquilada")
    inq = Inquilino(cuenta_id=cuenta.id, nombre="Rec", apellido="Seg", dni="30111222")
    db_session.add_all([prop, inq])
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id, propiedad_id=prop.id, inquilino_id=inq.id,
        fecha_inicio=date(2026, 1, 1), fecha_fin=date(2027, 1, 1),
        monto_mensual=Decimal("100000"), estado="activo",
    )
    db_session.add(contrato)
    db_session.flush()
    pago = Pago(
        cuenta_id=cuenta.id, contrato_id=contrato.id,
        monto=Decimal("100000"), fecha_pago=date(2026, 9, 5),
        periodo="2026-09", medio_pago="efectivo", estado="VIGENTE",
    )
    db_session.add(pago)
    db_session.commit()

    headers = {"Authorization": f"Bearer {auth_service.generar_token(admin)}", "Host": "atacante.evil"}
    resp_tok = client.get(f"/api/pagos/{pago.id}/recibo-token", headers=headers)
    assert resp_tok.status_code == 200
    url = resp_tok.get_json()["data"]["url"]
    assert url.startswith("https://api.rentasimple.example/api/pagos/")

    token_rec = resp_tok.get_json()["data"]["token"]
    resp_pdf = client.get(f"/api/pagos/{pago.id}/recibo?token={token_rec}")
    assert resp_pdf.status_code == 200
    assert "no-store" in resp_pdf.headers.get("Cache-Control", "")
    assert "private" in resp_pdf.headers.get("Cache-Control", "")
