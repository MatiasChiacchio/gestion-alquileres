"""Tests HTTP de endpoints de autenticación (/api/auth/*) y aviso de vencimiento."""
from datetime import date, timedelta
from decimal import Decimal
from unittest.mock import patch

from sqlalchemy import event
from werkzeug.security import generate_password_hash

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, email_service


def _crear_escenario_auth(
    db_session,
    sufijo: str = "auth_http",
    *,
    rol: str = "ADMIN",
    clave: str = "ClaveSegura1234",
    usuario_activo: bool = True,
    cuenta_activa: bool = True,
):
    """Crea una cuenta y un usuario listo para autenticar por HTTP."""
    cuenta = Cuenta(nombre=f"Cuenta {sufijo}", activo=cuenta_activa)
    db_session.add(cuenta)
    db_session.flush()
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=f"usr_{sufijo}",
        password_hash=generate_password_hash(clave),
        nombre=f"Nombre {sufijo}",
        email=f"usr.{sufijo}@example.com",
        rol=rol,
        activo=usuario_activo,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.commit()
    return cuenta, usuario


def test_login_y_bloqueos_401_403(client, db_session):
    """Login responde 200 por username/email, 401 por credenciales y 403 por baja."""
    _crear_escenario_auth(db_session, "ok", clave="ClaveAdmin2026!")
    _crear_escenario_auth(
        db_session, "u_off", clave="ClaveAdmin2026!", usuario_activo=False
    )
    _crear_escenario_auth(
        db_session, "c_off", clave="ClaveAdmin2026!", cuenta_activa=False
    )

    resp_user = client.post(
        "/api/auth/login",
        json={"username": "usr_ok", "password": "ClaveAdmin2026!"},
    )
    assert resp_user.status_code == 200
    cuerpo_ok = resp_user.get_json()
    assert cuerpo_ok["token"]
    assert cuerpo_ok["usuario"]["username"] == "usr_ok"

    resp_mail = client.post(
        "/api/auth/login",
        json={"email": "USR.OK@example.com", "password": "ClaveAdmin2026!"},
    )
    assert resp_mail.status_code == 200

    assert (
        client.post(
            "/api/auth/login",
            json={"username": "usr_ok", "password": "incorrecta"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"username": "usr_u_off", "password": "ClaveAdmin2026!"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"username": "usr_c_off", "password": "ClaveAdmin2026!"},
        ).status_code
        == 403
    )


def test_me_refresh_logout_y_revocacion_http(client, db_session):
    """/me exige JWT vigente; /refresh extiende sin revocar; /logout es idempotente y revoca."""
    _, usuario = _crear_escenario_auth(db_session, "flujo")
    assert client.get("/api/auth/me").status_code == 401
    assert (
        client.get("/api/auth/me", headers={"Authorization": "Bearer invalido"}).status_code
        == 401
    )

    login = client.post(
        "/api/auth/login",
        json={"username": "usr_flujo", "password": "ClaveSegura1234"},
    )
    token_inicial = login.get_json()["token"]

    resp_me = client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {token_inicial}"}
    )
    assert resp_me.status_code == 200
    assert resp_me.get_json()["data"]["username"] == "usr_flujo"

    resp_refresh = client.post(
        "/api/auth/refresh", headers={"Authorization": f"Bearer {token_inicial}"}
    )
    assert resp_refresh.status_code == 200
    token_renovado = resp_refresh.get_json()["token"]
    assert token_renovado

    # El token previo sigue vigente tras /refresh.
    assert (
        client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {token_inicial}"}
        ).status_code
        == 200
    )

    # Logout sin token y con token inválido siguen respondiendo 200 idempotente.
    assert client.post("/api/auth/logout").status_code == 200
    assert (
        client.post(
            "/api/auth/logout", headers={"Authorization": "Bearer invalido"}
        ).status_code
        == 200
    )

    # Logout con token válido revoca token_version e invalida ambos tokens.
    resp_logout = client.post(
        "/api/auth/logout", headers={"Authorization": f"Bearer {token_renovado}"}
    )
    assert resp_logout.status_code == 200
    db.session.expire_all()
    assert db.session.get(Usuario, usuario.id).token_version == 2
    assert (
        client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {token_inicial}"}
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {token_renovado}"}
        ).status_code
        == 401
    )


def test_forgot_y_reset_password_anti_enumeracion(client, db_session):
    """/forgot-password responde idéntico exista o no el email; /reset-password revoca sesiones."""
    _, usuario = _crear_escenario_auth(db_session, "reset", rol="ADMIN")
    token_sesion = auth_service.generar_token(usuario)

    with patch("app.services.email_service.enviar_correo_recuperacion") as mock_envio:
        resp_existe = client.post(
            "/api/auth/forgot-password", json={"email": usuario.email}
        )
        resp_no_existe = client.post(
            "/api/auth/forgot-password", json={"email": "desconocido@example.com"}
        )

    assert resp_existe.status_code == 200
    assert resp_no_existe.status_code == 200
    assert resp_existe.get_json() == resp_no_existe.get_json()
    assert mock_envio.call_count == 1

    # Token inválido o clave corta -> 400.
    assert (
        client.post(
            "/api/auth/reset-password",
            json={"token": "no-valido", "new_password": "ClaveNuevaSegura123"},
        ).status_code
        == 400
    )
    token_recup = auth_service.generar_token_recuperacion(usuario)
    resp_corta = client.post(
        "/api/auth/reset-password",
        json={"token": token_recup, "new_password": "corta"},
    )
    assert resp_corta.status_code == 400

    # Reset válido: 200, revoca sesión anterior y el mismo token no se reusa.
    resp_ok = client.post(
        "/api/auth/reset-password",
        json={"token": token_recup, "new_password": "NuevaClaveAdmin2026!"},
    )
    assert resp_ok.status_code == 200
    assert (
        client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {token_sesion}"}
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/reset-password",
            json={"token": token_recup, "new_password": "OtraClaveAdmin2026!"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/auth/login",
            json={"username": usuario.username, "password": "NuevaClaveAdmin2026!"},
        ).status_code
        == 200
    )


def test_options_preflight_exento_de_rate_limiter(client):
    """Peticiones pre-flight OPTIONS sobre rutas con límite estricto no retornan 429."""
    for _ in range(10):
        resp = client.open(
            "/api/auth/login",
            method="OPTIONS",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert resp.status_code in (200, 204)


def test_enviar_aviso_vencimiento_contrato_valida_email_y_envia(app, db_session):
    """Cubre la extracción de nombre/email y envío de aviso por vencimiento de contrato."""
    cuenta = Cuenta(nombre="Cuenta Aviso", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    prop = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Av. Aviso 123",
        precio_base=Decimal("100000"),
        estado="alquilada",
    )
    inq_ok = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Sofía",
        apellido="Pérez",
        dni="40111222",
        email="sofia.perez@example.com",
    )
    inq_sin_mail = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Sin",
        apellido="Correo",
        dni="40111223",
        email="",
    )
    db_session.add_all([prop, inq_ok, inq_sin_mail])
    db_session.flush()
    contrato_ok = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=prop.id,
        inquilino_id=inq_ok.id,
        fecha_inicio=date.today(),
        fecha_fin=date.today() + timedelta(days=15),
        monto_mensual=Decimal("100000"),
        estado="activo",
    )
    contrato_sin_mail = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=prop.id,
        inquilino_id=inq_sin_mail.id,
        fecha_inicio=date.today(),
        fecha_fin=date.today() + timedelta(days=15),
        monto_mensual=Decimal("100000"),
        estado="activo",
    )
    db_session.add_all([contrato_ok, contrato_sin_mail])
    db_session.commit()

    app.config["RESEND_API_KEY"] = "re_test_aviso"
    with patch("app.services.email_service.enviar_correo", return_value=True) as mock_mail:
        destinatario = email_service.enviar_aviso_vencimiento_contrato(contrato_ok)

    assert destinatario == "sofia.perez@example.com"
    assert mock_mail.call_count == 1
    args_llamada = mock_mail.call_args[0]
    assert args_llamada[0] == "sofia.perez@example.com"
    assert "Sofía Pérez" in args_llamada[3]

    import pytest

    with pytest.raises(ValueError, match="email válido"):
        email_service.enviar_aviso_vencimiento_contrato(contrato_sin_mail)


def test_obtener_usuario_autenticado_carga_cuenta_en_una_sola_consulta(app, db_session):
    """La validación Bearer carga usuario + cuenta con joinedload en 1 solo SELECT."""
    from app.utils.auth import obtener_usuario_autenticado

    _, usuario = _crear_escenario_auth(db_session, "joinedload")
    token = auth_service.generar_token(usuario)
    # Limpia la identity map para forzar lectura real desde BD sin caché de sesión.
    db_session.expunge_all()

    consultas = []

    def _registrar_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        consultas.append(statement)

    event.listen(db.engine, "before_cursor_execute", _registrar_sql)
    try:
        with app.test_request_context(
            "/api/auth/me", headers={"Authorization": f"Bearer {token}"}
        ):
            cargado, error = obtener_usuario_autenticado()
    finally:
        event.remove(db.engine, "before_cursor_execute", _registrar_sql)

    assert error is None
    assert cargado is not None
    assert cargado.cuenta is not None and cargado.cuenta.activo is True
    assert len(consultas) == 1
    assert "JOIN" in consultas[0].upper()
