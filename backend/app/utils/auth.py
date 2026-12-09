"""Decoradores de autenticación JWT y autorización por roles (RBAC)."""
import logging
from functools import wraps

import jwt
from flask import current_app, g, jsonify, request
from sqlalchemy.orm import joinedload

from app import db
from app.models.usuario import Usuario

logger = logging.getLogger(__name__)


def _cargar_usuario_actual(usuario_id) -> Usuario | None:
    """Carga la entidad del usuario junto con su cuenta; None si no existe o es inválido."""
    try:
        uid = int(usuario_id)
    except (TypeError, ValueError):
        return None
    return db.session.get(Usuario, uid, options=(joinedload(Usuario.cuenta),))


def obtener_usuario_autenticado():
    """Valida el encabezado Authorization con las mismas reglas que jwt_required.

    Retorna (usuario, None) con la sesión válida o (None, (mensaje, código))
    si falta/es inválido/expiró/fue revocado, el tenant difiere o usuario/cuenta
    están deshabilitados. No toca flask.g; la ruta decide si exponerlo.
    """
    encabezado = request.headers.get("Authorization", "")
    partes = encabezado.split()
    if len(partes) != 2 or partes[0].lower() != "bearer" or not partes[1]:
        return None, ("Falta el token de autenticación.", 401)
    try:
        datos = jwt.decode(partes[1], current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return None, ("El token expiró. Inicie sesión nuevamente.", 401)
    except jwt.InvalidTokenError:
        return None, ("Token inválido.", 401)

    # Evitar confusión de propósito JWT: rechazar tokens de recuperación,
    # recibos públicos, OAuth u otro propósito especial (los JWT de sesión
    # legacy emitidos antes de este cambio omiten `proposito`, pero siempre
    # llevan `cuenta_id`).
    proposito = datos.get("proposito")
    if proposito is not None and proposito != "sesion":
        logger.warning("Intento de usar token con propósito='%s' como sesión Bearer.", proposito)
        return None, ("Token inválido.", 401)

    cuenta_token = datos.get("cuenta_id")
    if cuenta_token is None:
        return None, ("Token inválido.", 401)

    usuario = _cargar_usuario_actual(datos.get("sub"))
    if usuario is None:
        return None, ("Token inválido.", 401)
    if datos.get("token_version") != (usuario.token_version or 1):
        return None, ("Token inválido.", 401)

    cuenta_persistida = getattr(usuario, "cuenta_id", None)
    if cuenta_persistida is None:
        logger.warning("Sesión sin cuenta persistida para el usuario %s.", usuario.id)
        return None, ("Token inválido.", 401)
    try:
        if int(cuenta_token) != int(cuenta_persistida):
            logger.warning(
                "Token con cuenta_id=%s no coincide con la cuenta persistida=%s del usuario %s; sesión rechazada.",
                cuenta_token,
                cuenta_persistida,
                usuario.id,
            )
            return None, ("Token inválido.", 401)
    except (TypeError, ValueError):
        return None, ("Token inválido.", 401)

    if not usuario.activo:
        return None, ("Cuenta deshabilitada. Contacte al administrador.", 403)
    cuenta = getattr(usuario, "cuenta", None)
    if cuenta is None or not cuenta.activo:
        return None, ("Cuenta deshabilitada. Contacte al administrador.", 403)
    return usuario, None


def jwt_required(vista):
    """Exige 'Authorization: Bearer <token>' válido, vigente y no revocado.

    Expone la entidad completa en ``flask.g.usuario_actual`` (y el id en
    ``flask.g.usuario_id`` más el tenant en ``flask.g.cuenta_id``). Retorna
    401 si falta/es inválido/expiró/fue revocado o si cambió su tenant, y
    403 si el usuario o su cuenta están deshabilitados. OPTIONS pasa libre.
    """
    @wraps(vista)
    def envoltura(*args, **kwargs):
        if request.method == "OPTIONS":
            return vista(*args, **kwargs)
        usuario, error = obtener_usuario_autenticado()
        if error is not None:
            mensaje, codigo = error
            return jsonify({"error": mensaje}), codigo
        g.usuario_id = usuario.id
        g.usuario_actual = usuario
        g.cuenta_id = int(usuario.cuenta_id)
        return vista(*args, **kwargs)

    return envoltura


def roles_required(*roles_permitidos):
    """Exige que ``g.usuario_actual.rol`` esté entre los roles permitidos.

    Debe combinarse con @jwt_required por encima. Responde 403 si el rol
    no alcanza y 401 si no hay usuario cargado. El preflight CORS pasa libre.
    """
    permitidos = {str(rol).upper() for rol in roles_permitidos}

    def decorador(vista):
        @wraps(vista)
        def envoltura(*args, **kwargs):
            if request.method == "OPTIONS":
                return vista(*args, **kwargs)
            usuario = getattr(g, "usuario_actual", None)
            if usuario is None:
                return jsonify({"error": "Falta el token de autenticación."}), 401
            if str(usuario.rol or "").upper() not in permitidos:
                return jsonify({"error": "Acceso denegado. Se requiere rol de administrador."}), 403
            return vista(*args, **kwargs)

        return envoltura

    return decorador


def plataforma_admin_required(vista):
    """Exige ADMIN perteneciente a la cuenta plataforma (PLATAFORMA_CUENTA_ID).

    Protege mutaciones globales del sistema (ej. serie de índices IPC
    compartida) para que un tenant cliente no altere datos de otros tenants.
    """
    @wraps(vista)
    def envoltura(*args, **kwargs):
        if request.method == "OPTIONS":
            return vista(*args, **kwargs)
        usuario = getattr(g, "usuario_actual", None)
        if usuario is None:
            return jsonify({"error": "Falta el token de autenticación."}), 401
        if str(usuario.rol or "").upper() != "ADMIN":
            return jsonify({"error": "Acceso denegado. Se requiere rol de administrador."}), 403
        plataforma_id = int(current_app.config.get("PLATAFORMA_CUENTA_ID", 1) or 1)
        cuenta_sesion = getattr(g, "cuenta_id", None)
        if cuenta_sesion is None or int(cuenta_sesion) != plataforma_id:
            return jsonify(
                {"error": "Acceso denegado. Operación reservada a la administración de plataforma."}
            ), 403
        return vista(*args, **kwargs)

    return envoltura
