"""Logout idempotente: POST /api/auth/logout responde 200 siempre."""
from datetime import datetime, timedelta

import jwt

from app import db
from app.models.cuenta import Cuenta
from app.services import auth_service


def _crear_admin():
    """Cuenta con un ADMIN y su JWT vigente."""
    cuenta = Cuenta(nombre="Cuenta Logout", activo=True)
    db.session.add(cuenta)
    db.session.commit()
    usuario = auth_service.registrar_usuario(
        username="logout_admin",
        password="clave-logout-123456",
        nombre="Admin Logout",
        email="logout.admin@example.com",
        rol="ADMIN",
        cuenta_id=cuenta.id,
    )
    return usuario, auth_service.generar_token(usuario)


def test_logout_sin_token_responde_200(client):
    """Sin Bearer (token limpiado/expirado del lado cliente) no hay 401."""
    respuesta = client.post("/api/auth/logout")
    assert respuesta.status_code == 200
    assert respuesta.get_json()["message"] == "Sesión cerrada exitosamente."


def test_logout_con_token_invalido_responde_200(client):
    """Token basura o ajeno: 200 igual, sin revocar nada."""
    respuesta = client.post(
        "/api/auth/logout", headers={"Authorization": "Bearer token-basura"}
    )
    assert respuesta.status_code == 200


def test_logout_con_token_expirado_responde_200(app, client):
    """Token vencido: 200 igual (caso que antes manchaba la consola con 401)."""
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
        "/api/auth/logout", headers={"Authorization": f"Bearer {vencido}"}
    )
    assert respuesta.status_code == 200


def test_logout_con_token_valido_revoca_y_responde_200(app, client):
    """Con sesión válida revoca (token_version++) y el JWT viejo deja de servir."""
    with app.app_context():
        usuario, token = _crear_admin()
        version_previa = usuario.token_version or 1
    respuesta = client.post(
        "/api/auth/logout", headers={"Authorization": f"Bearer {token}"}
    )
    assert respuesta.status_code == 200
    with app.app_context():
        db.session.expire_all()
        from app.models.usuario import Usuario

        assert Usuario.query.get(usuario.id).token_version == version_previa + 1
    # El JWT en vuelo quedó revocado: /me (protegida) lo rechaza.
    respuesta_me = client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {token}"}
    )
    assert respuesta_me.status_code == 401
