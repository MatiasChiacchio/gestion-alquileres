"""Sesión JWT: vigencia de operativa continua y renovación silenciosa.

Cubre el reporte "la sesión se cierra sola mientras opero":
- La vigencia por defecto cubre una jornada (>= 8 h), no 15 minutos.
- `POST /api/auth/refresh` renueva el token de una sesión vigente sin
  revocar el anterior (no muta `token_version`).
- Las consultas rutinarias no alteran `token_version`.
"""
from datetime import datetime, timedelta

import jwt

from app import db
from app.config import MINUTOS_VIGENCIA_SESION_DEFECTO
from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services import auth_service


def _crear_admin():
    """Cuenta con un ADMIN y su JWT vigente."""
    cuenta = Cuenta(nombre="Cuenta Refresh", activo=True)
    db.session.add(cuenta)
    db.session.commit()
    usuario = auth_service.registrar_usuario(
        username="refresh_admin",
        password="clave-refresh-123456",
        nombre="Admin Refresh",
        email="refresh.admin@example.com",
        rol="ADMIN",
        cuenta_id=cuenta.id,
    )
    return usuario, auth_service.generar_token(usuario)


def _expiracion(token, app):
    """`exp` del token como datetime, sin verificar la expiración."""
    datos = jwt.decode(
        token,
        app.config["SECRET_KEY"],
        algorithms=["HS256"],
        options={"verify_exp": False},
    )
    return datetime.utcfromtimestamp(datos["exp"])


def test_vigencia_por_defecto_es_operativa():
    """La vigencia por defecto cubre una jornada (>= 8 h), no 15 minutos."""
    assert MINUTOS_VIGENCIA_SESION_DEFECTO >= 480


def test_generar_token_usa_la_vigencia_configurada(app):
    """`generar_token` respeta `JWT_ACCESS_TOKEN_EXPIRES` de la configuración."""
    with app.app_context():
        app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=8)
        _, token = _crear_admin()
        restante = _expiracion(token, app) - datetime.utcnow()
        assert timedelta(hours=7, minutes=55) <= restante <= timedelta(hours=8, minutes=5)


def test_refresh_renueva_el_token_sin_revocar_el_anterior(app, client):
    """El refresh devuelve un token nuevo y el anterior sigue sirviendo."""
    with app.app_context():
        usuario, token = _crear_admin()
        expiracion_previa = _expiracion(token, app)

    respuesta = client.post(
        "/api/auth/refresh", headers={"Authorization": f"Bearer {token}"}
    )
    assert respuesta.status_code == 200
    cuerpo = respuesta.get_json()
    nuevo_token = cuerpo["token"]
    assert nuevo_token
    assert cuerpo["usuario"]["username"] == "refresh_admin"

    with app.app_context():
        assert _expiracion(nuevo_token, app) >= expiracion_previa

    # Ambos tokens son válidos: la renovación no incrementa token_version.
    assert client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {nuevo_token}"}
    ).status_code == 200
    assert client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {token}"}
    ).status_code == 200


def test_refresh_extiende_la_vigencia(app, client):
    """Renovar un token por vencer le devuelve la vigencia completa (8 h)."""
    with app.app_context():
        usuario, _ = _crear_admin()
        por_vencer = jwt.encode(
            {
                "sub": str(usuario.id),
                "username": usuario.username,
                "cuenta_id": usuario.cuenta_id,
                "token_version": usuario.token_version or 1,
                "exp": datetime.utcnow() + timedelta(minutes=2),
            },
            app.config["SECRET_KEY"],
            algorithm="HS256",
        )

    respuesta = client.post(
        "/api/auth/refresh", headers={"Authorization": f"Bearer {por_vencer}"}
    )
    assert respuesta.status_code == 200
    with app.app_context():
        restante = _expiracion(respuesta.get_json()["token"], app) - datetime.utcnow()
        assert restante >= timedelta(hours=1)


def test_refresh_sin_token_responde_401(client):
    """Sin Bearer no hay renovación posible."""
    assert client.post("/api/auth/refresh").status_code == 401


def test_refresh_con_token_invalido_responde_401(client):
    """Un token basura no renueva."""
    respuesta = client.post(
        "/api/auth/refresh", headers={"Authorization": "Bearer token-basura"}
    )
    assert respuesta.status_code == 401


def test_refresh_con_token_expirado_responde_401(app, client):
    """Un token vencido no puede renovarse (hay que volver a loguearse)."""
    with app.app_context():
        usuario, _ = _crear_admin()
        vencido = jwt.encode(
            {
                "sub": str(usuario.id),
                "username": usuario.username,
                "cuenta_id": usuario.cuenta_id,
                "token_version": usuario.token_version or 1,
                "exp": datetime.utcnow() - timedelta(minutes=1),
            },
            app.config["SECRET_KEY"],
            algorithm="HS256",
        )
    respuesta = client.post(
        "/api/auth/refresh", headers={"Authorization": f"Bearer {vencido}"}
    )
    assert respuesta.status_code == 401


def test_consultas_rutinarias_no_mutan_token_version(app, client):
    """Ninguna consulta protegida recalcula ni incrementa la versión."""
    with app.app_context():
        usuario, token = _crear_admin()
        version = usuario.token_version or 1

    encabezados = {"Authorization": f"Bearer {token}"}
    for _ in range(3):
        assert client.get("/api/auth/me", headers=encabezados).status_code == 200

    with app.app_context():
        db.session.expire_all()
        assert Usuario.query.get(usuario.id).token_version == version
