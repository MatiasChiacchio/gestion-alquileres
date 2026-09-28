"""Decoradores de autenticación JWT y autorización por roles (RBAC)."""
from functools import wraps

import jwt
from flask import current_app, g, jsonify, request

from app.models.usuario import Usuario


def _cargar_usuario_actual(usuario_id) -> Usuario | None:
    """Carga la entidad del usuario por id; None si no existe o es inválido."""
    try:
        return Usuario.query.get(int(usuario_id))
    except (TypeError, ValueError):
        return None


def obtener_usuario_autenticado():
    """Valida el encabezado Authorization con las mismas reglas que jwt_required.

    Retorna (usuario, None) con la sesión válida o (None, (mensaje, código))
    si falta/es inválido/expiró/fue revocado o la cuenta está deshabilitada.
    No responde por sí misma: permite rutas con autenticación alternativa
    (ej. token firmado de un solo propósito en la query string). No toca
    flask.g; la ruta decide si exponerlo.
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
    usuario = _cargar_usuario_actual(datos.get("sub"))
    if usuario is None:
        return None, ("Token inválido.", 401)
    if datos.get("token_version") != (usuario.token_version or 1):
        return None, ("Token inválido.", 401)
    if not usuario.activo:
        return None, ("Cuenta deshabilitada. Contacte al administrador.", 403)
    return usuario, None


def jwt_required(vista):
    """Exige 'Authorization: Bearer <token>' válido, vigente y no revocado.

    Expone la entidad completa en ``flask.g.usuario_actual`` (y el id en
    ``flask.g.usuario_id`` más el tenant en ``flask.g.cuenta_id`` extraído
    del payload con fallback a la cuenta del usuario). Retorna 401 si
    falta/es inválido/expiró/fue revocado (cambio de clave o
    deshabilitación) y 403 si la cuenta está deshabilitada. El preflight
    CORS (OPTIONS) pasa libre.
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
        g.cuenta_id = _extraer_cuenta_sesion(usuario)
        return vista(*args, **kwargs)

    return envoltura


def _extraer_cuenta_sesion(usuario: Usuario):
    """Resuelve el tenant de la sesión: payload JWT o cuenta del usuario.

    Lee el Bearer actual para extraer ``cuenta_id`` del payload (fuente
    primaria multi-tenant); ante tokens legacy sin cuenta o errores de
    decodificación, usa la cuenta persistida del usuario.
    """
    try:
        encabezado = request.headers.get("Authorization", "")
        partes = encabezado.split()
        if len(partes) == 2 and partes[0].lower() == "bearer" and partes[1]:
            datos = jwt.decode(
                partes[1], current_app.config["SECRET_KEY"], algorithms=["HS256"]
            )
            cuenta = datos.get("cuenta_id")
            if cuenta is not None:
                return int(cuenta)
    except (jwt.PyJWTError, TypeError, ValueError):
        pass
    return getattr(usuario, "cuenta_id", None)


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
