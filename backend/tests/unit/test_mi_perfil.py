"""Pruebas del auto-servicio de perfil (/api/auth/mi-perfil).

Cada usuario (ADMIN u OPERADOR) puede rectificar sus propios datos y
cambiar su contraseña confirmando la actual. La gestión de terceros sigue
exclusivamente en /api/usuarios.
"""
import pytest

from app import db
from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services import auth_service


def _crear_cuenta_con_usuario(
    username="perfil_admin",
    password="clave-perfil-123456",
    rol="ADMIN",
    email=None,
):
    """Crea una cuenta y un usuario con contraseña real hasheada."""
    cuenta = Cuenta(nombre="Cuenta Perfil", activo=True)
    db.session.add(cuenta)
    db.session.commit()
    usuario = auth_service.registrar_usuario(
        username=username,
        password=password,
        nombre="Usuario Perfil",
        email=email or f"{username}@example.com",
        rol=rol,
        cuenta_id=cuenta.id,
    )
    return cuenta, usuario


def _autorizacion(usuario, token=None):
    """Arma el header Bearer con un JWT de sesión vigente o uno provisto."""
    return {"Authorization": f"Bearer {token or auth_service.generar_token(usuario)}"}


def test_actualizar_mi_perfil_rectifica_datos_propios(app, client):
    """El usuario autenticado actualiza nombre, username y email."""
    _cuenta, usuario = _crear_cuenta_con_usuario()

    respuesta = client.put(
        "/api/auth/mi-perfil",
        headers=_autorizacion(usuario),
        json={
            "nombre": "Nombre Corregido",
            "username": "perfil_renombrado",
            "email": "corregido@example.com",
        },
    )

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    assert datos["nombre"] == "Nombre Corregido"
    assert datos["username"] == "perfil_renombrado"
    assert datos["email"] == "corregido@example.com"
    db.session.expire_all()
    actualizado = db.session.get(Usuario, usuario.id)
    assert actualizado.nombre == "Nombre Corregido"
    assert actualizado.username == "perfil_renombrado"


def test_actualizar_mi_perfil_disponible_para_operador(app, client):
    """El auto-servicio no exige rol ADMIN (es el propio titular)."""
    _cuenta, operador = _crear_cuenta_con_usuario(
        username="perfil_operador", rol="OPERADOR"
    )

    respuesta = client.put(
        "/api/auth/mi-perfil",
        headers=_autorizacion(operador),
        json={"nombre": "Operador Corregido"},
    )

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["nombre"] == "Operador Corregido"
    assert respuesta.get_json()["data"]["rol"] == "OPERADOR"


def test_actualizar_mi_perfil_rechaza_username_duplicado(app, client):
    """Un username ya usado por otro usuario responde 409 sin persistir."""
    cuenta, usuario = _crear_cuenta_con_usuario(username="perfil_dueno")
    auth_service.registrar_usuario(
        username="perfil_ajeno",
        password="clave-ajena-123456",
        nombre="Ajeno",
        email="ajeno@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta.id,
    )

    respuesta = client.put(
        "/api/auth/mi-perfil",
        headers=_autorizacion(usuario),
        json={"username": "perfil_ajeno"},
    )

    assert respuesta.status_code == 409
    db.session.expire_all()
    assert db.session.get(Usuario, usuario.id).username == "perfil_dueno"


def test_cambiar_clave_rechaza_password_actual_incorrecta(app, client):
    """Sin la contraseña actual correcta no se rota la credencial (401)."""
    _cuenta, usuario = _crear_cuenta_con_usuario(password="clave-perfil-123456")

    respuesta = client.put(
        "/api/auth/mi-perfil/password",
        headers=_autorizacion(usuario),
        json={"password_actual": "no-es-la-clave", "new_password": "nueva-clave-123456"},
    )

    assert respuesta.status_code == 401
    assert auth_service.autenticar_usuario("perfil_admin", "clave-perfil-123456")


def test_cambiar_clave_emite_token_nuevo_y_revoca_el_anterior(app, client):
    """La rotación invalida el JWT viejo y devuelve uno vigente."""
    _cuenta, usuario = _crear_cuenta_con_usuario(password="clave-perfil-123456")
    token_viejo = auth_service.generar_token(usuario)

    respuesta = client.put(
        "/api/auth/mi-perfil/password",
        headers=_autorizacion(usuario, token=token_viejo),
        json={"password_actual": "clave-perfil-123456", "new_password": "nueva-clave-123456"},
    )

    assert respuesta.status_code == 200
    cuerpo = respuesta.get_json()
    assert cuerpo["token"] and cuerpo["token"] != token_viejo
    # La nueva credencial autentica y el token emitido sigue siendo válido.
    assert auth_service.autenticar_usuario("perfil_admin", "nueva-clave-123456")
    assert client.get("/api/auth/me", headers=_autorizacion(usuario, token=cuerpo["token"])).status_code == 200
    # El token anterior quedó revocado por token_version.
    assert client.get("/api/auth/me", headers=_autorizacion(usuario, token=token_viejo)).status_code == 401


def test_cambiar_clave_rechaza_clave_corta(app, client):
    """La nueva contraseña exige mínimo 12 chars para ADMIN y 8 para OPERADOR."""
    _cuenta, admin = _crear_cuenta_con_usuario(password="clave-perfil-123456", rol="ADMIN")
    respuesta_admin = client.put(
        "/api/auth/mi-perfil/password",
        headers=_autorizacion(admin),
        json={"password_actual": "clave-perfil-123456", "new_password": "corta1234"},
    )
    assert respuesta_admin.status_code == 400
    assert "12 caracteres" in respuesta_admin.get_json()["error"]

    _cuenta2, op = _crear_cuenta_con_usuario(
        username="perfil_op_clave", password="clave-op-123456", rol="OPERADOR"
    )
    respuesta_op = client.put(
        "/api/auth/mi-perfil/password",
        headers=_autorizacion(op),
        json={"password_actual": "clave-op-123456", "new_password": "1234567"},
    )
    assert respuesta_op.status_code == 400
    assert "8 caracteres" in respuesta_op.get_json()["error"]


def test_cambiar_clave_exige_password_actual(app, client):
    """Omitir la contraseña actual responde 400 y no toca la credencial."""
    _cuenta, usuario = _crear_cuenta_con_usuario()

    respuesta = client.put(
        "/api/auth/mi-perfil/password",
        headers=_autorizacion(usuario),
        json={"new_password": "nueva-clave-123456"},
    )

    assert respuesta.status_code == 400
    assert "contraseña actual" in respuesta.get_json()["error"]


@pytest.mark.parametrize("ruta", ["/api/auth/mi-perfil", "/api/auth/mi-perfil/password"])
def test_mi_perfil_exige_autenticacion(app, client, ruta):
    """Sin JWT las rutas responden 401."""
    respuesta = client.put(ruta, json={"nombre": "X", "password_actual": "X", "new_password": "Y"})
    assert respuesta.status_code == 401
