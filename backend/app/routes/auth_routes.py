"""Rutas REST de autenticación (/api/auth).

El login es público; el resto de la API exige JWT vía @jwt_required.
Toda la persistencia vive en auth_service/cuenta_service (prohibido
db/session aquí).
"""
import json

from flask import Blueprint, Response, current_app, g, jsonify, request

from app.extensions import limiter, security_logger
from app.services import auditoria_service, auth_service, cuenta_service, email_service
from app.utils.auth import jwt_required, obtener_usuario_autenticado, roles_required
from app.utils.fechas import hoy_local
from app.utils.sanitizacion import texto_seguro_log

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

MENSAJE_SOLICITUD_GENERICO = "Si el correo está registrado, recibirás las instrucciones en breve."


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@auth_bp.route("/login", methods=["POST"])
@limiter.limit("5 per minute")
def iniciar_sesion():
    """Valida { username|email|identificador, password|clave } y retorna { token, usuario } o 401."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    identificador = datos.get("username") or datos.get("email") or datos.get("identificador")
    clave = datos.get("password") or datos.get("clave")
    if (
        not isinstance(identificador, str)
        or not identificador.strip()
        or not isinstance(clave, str)
        or not clave.strip()
    ):
        return jsonify({"error": "Se requieren usuario y contraseña."}), 400
    try:
        usuario = auth_service.autenticar_usuario(identificador.strip(), clave)
        token = auth_service.generar_token(usuario)
        return jsonify({"token": token, "usuario": usuario.to_dict()}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if mensaje == "Credenciales inválidas.":
            codigo = 401
            security_logger.warning(
                "Intento fallido de autenticación | ip=%s | usuario=%s",
                texto_seguro_log(request.remote_addr),
                texto_seguro_log(identificador),
            )
        elif mensaje == "Cuenta deshabilitada. Contacte al administrador.":
            codigo = 403
        else:
            codigo = 400
        return jsonify({"error": mensaje}), codigo


@auth_bp.route("/me", methods=["GET"])
@jwt_required
def obtener_usuario_actual():
    """Retorna los datos del usuario logueado según el token enviado."""
    try:
        usuario = auth_service.obtener_usuario_por_id(
            int(g.usuario_id), cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": usuario.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 401


@auth_bp.route("/refresh", methods=["POST"])
@jwt_required
def renovar_sesion():
    """Renueva el JWT de una sesión vigente (sesión deslizante).

    Requiere un Bearer aún válido y devuelve un token nuevo con la misma
    versión de credenciales y la expiración extendida. No incrementa
    ``token_version`` (no revoca el token en vuelo), por lo que las
    peticiones concurrentes no fallan mientras se renueva.
    """
    usuario = g.usuario_actual
    token = auth_service.generar_token(usuario)
    return jsonify({"token": token, "usuario": usuario.to_dict()}), 200


@auth_bp.route("/logout", methods=["POST"])
def cerrar_sesion():
    """Cierre idempotente: revoca si hay sesión válida; responde 200 siempre.

    Autenticación opcional: con Bearer válido incrementa token_version
    (revoca el JWT en vuelo); sin token, con token vencido/inválido o con
    cuenta deshabilitada, responde igual 200 para que el cliente limpie su
    estado local sin errores de consola (nunca 401 en esta ruta).
    """
    usuario, _error = obtener_usuario_autenticado()
    if usuario is not None:
        auth_service.revocar_sesion(usuario)
    return jsonify({"message": "Sesión cerrada exitosamente."}), 200


@auth_bp.route("/forgot-password", methods=["POST"])
@limiter.limit("3 per hour")
def solicitar_recuperacion():
    """Genera el token de recuperación y lo envía por correo (siempre 200)."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    correo = (datos.get("email") or "").strip()
    if correo:
        try:
            usuario = auth_service.obtener_usuario_por_email(correo)
        except ValueError:
            usuario = None
        if usuario is not None and usuario.email:
            try:
                token = auth_service.generar_token_recuperacion(usuario)
                email_service.enviar_correo_recuperacion(usuario.email, usuario.nombre, token)
            except Exception as exc:
                current_app.logger.warning(
                    "Aviso: no se pudo enviar el correo de recuperación: %s", exc
                )
    return jsonify({"message": MENSAJE_SOLICITUD_GENERICO}), 200


@auth_bp.route("/reset-password", methods=["POST"])
@limiter.limit("5 per hour")
def restablecer_clave():
    """Valida { token, new_password } y actualiza la contraseña hasheada."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    token = datos.get("token")
    nueva_clave = datos.get("new_password")
    if not token or not nueva_clave:
        return jsonify({"error": "Se requieren token y nueva contraseña."}), 400
    usuario = auth_service.verificar_token_recuperacion(token)
    if usuario is None:
        return jsonify({"error": "El enlace es inválido o expiró. Solicitá uno nuevo."}), 400
    try:
        auth_service.restablecer_clave(usuario, nueva_clave)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify({"message": "Contraseña actualizada exitosamente."}), 200


@auth_bp.route("/mi-perfil", methods=["PUT"])
@jwt_required
def actualizar_mi_perfil():
    """Rectificación: cada usuario edita sus propios datos personales.

    Solo acepta nombre, username y email (el rol y el estado siguen siendo
    potestad del administrador en /api/usuarios). Colisiones → 409 y los
    valores inválidos → 400.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        usuario = auth_service.actualizar_usuario(
            int(g.usuario_id),
            nombre=datos.get("nombre"),
            username=datos.get("username"),
            email=datos.get("email"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": usuario.to_dict()}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if mensaje == "Usuario no encontrado.":
            codigo = 404
        elif "ya está en uso" in mensaje or "ya está registrado" in mensaje:
            codigo = 409
        else:
            codigo = 400
        return jsonify({"error": mensaje}), codigo


@auth_bp.route("/mi-perfil/password", methods=["PUT"])
@limiter.limit("10 per hour")
@jwt_required
def cambiar_mi_clave():
    """Cambia la contraseña propia confirmando la actual.

    La rotación revoca los JWT vigentes (token_version); por eso se devuelve
    un token nuevo para no expulsar al usuario. La contraseña incorrecta
    responde 401 y queda registrada en el log de seguridad.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    actual = datos.get("password_actual") or datos.get("current_password")
    nueva = datos.get("new_password")
    if not isinstance(actual, str) or not actual:
        return jsonify({"error": "Se requiere la contraseña actual."}), 400
    if not isinstance(nueva, str) or not nueva:
        return jsonify({"error": "Se requiere la nueva contraseña."}), 400
    usuario = getattr(g, "usuario_actual", None)
    try:
        auth_service.cambiar_clave(usuario, actual, nueva)
    except ValueError as exc:
        mensaje = str(exc)
        if mensaje == "La contraseña actual no es correcta.":
            security_logger.warning(
                "Cambio de clave rechazado por contraseña inválida | usuario=%s | cuenta=%s",
                texto_seguro_log(getattr(usuario, "username", None)),
                texto_seguro_log(getattr(g, "cuenta_id", None)),
            )
            return jsonify({"error": mensaje}), 401
        return jsonify({"error": mensaje}), 400
    token = auth_service.generar_token(usuario)
    return jsonify(
        {
            "message": "Contraseña actualizada exitosamente.",
            "token": token,
            "usuario": usuario.to_dict(),
        }
    ), 200


@auth_bp.route("/mi-cuenta/exportar", methods=["GET"])
@jwt_required
@roles_required("ADMIN")
def exportar_mi_cuenta():
    """Derecho de acceso: descarga un JSON con todos los datos de la cuenta.

    Solo ADMIN: el snapshot incluye datos personales de terceros (inquilinos
    y propietarios) de todo el tenant. Se sirve como adjunto y sin caché.
    """
    cuenta_id = getattr(g, "cuenta_id", None)
    if cuenta_id is None:
        return jsonify({"error": "Sesión sin cuenta asociada."}), 400
    try:
        datos = cuenta_service.exportar_datos_cuenta(cuenta_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 404
    auditoria_service.registrar_evento(
        cuenta_id=cuenta_id,
        entidad="cuenta",
        entidad_id=cuenta_id,
        accion="EXPORTAR_ARCO",
        usuario_id=getattr(g, "usuario_id", None),
        confirmar=True,
    )
    contenido = json.dumps(datos, ensure_ascii=False, indent=2)
    fecha = hoy_local().strftime("%Y%m%d")
    nombre = f"rentasimple-datos-cuenta-{cuenta_id}-{fecha}.json"
    return Response(
        contenido,
        mimetype="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{nombre}"',
            "Cache-Control": "no-store",
        },
    )


@auth_bp.route("/mi-cuenta", methods=["DELETE"])
@limiter.limit("10 per hour")
@jwt_required
@roles_required("ADMIN")
def eliminar_mi_cuenta():
    """Derecho de supresión: elimina la cuenta y todos sus datos asociados.

    Exige la contraseña actual del administrador como confirmación explícita
    (evita bajas accidentales o por una sesión robada). La cuenta principal
    del sistema (id=1) queda protegida por cuenta_service y responde 409.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    password = datos.get("password")
    if not isinstance(password, str) or not password:
        return jsonify(
            {"error": "Se requiere la contraseña actual para confirmar la baja."}
        ), 400
    usuario = getattr(g, "usuario_actual", None)
    if not auth_service.verificar_clave(usuario, password):
        security_logger.warning(
            "Baja de cuenta rechazada por contraseña inválida | usuario=%s | cuenta=%s",
            texto_seguro_log(getattr(usuario, "username", None)),
            texto_seguro_log(getattr(g, "cuenta_id", None)),
        )
        return jsonify({"error": "Contraseña incorrecta."}), 401
    cuenta_id = getattr(g, "cuenta_id", None)
    if cuenta_id is None:
        return jsonify({"error": "Sesión sin cuenta asociada."}), 400
    try:
        cuenta_service.eliminar_cuenta(cuenta_id)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 409
    return jsonify({"message": "Cuenta y datos asociados eliminados."}), 200


@auth_bp.route("/mi-cuenta/datos-bancarios", methods=["PUT"])
@jwt_required
@roles_required("ADMIN")
def actualizar_datos_bancarios_cuenta():
    """Configura los datos bancarios propios del tenant para transferencias."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    cuenta_id = getattr(g, "cuenta_id", None)
    if cuenta_id is None:
        return jsonify({"error": "Sesión sin cuenta asociada."}), 400
    try:
        cuenta = cuenta_service.actualizar_datos_bancarios(cuenta_id, datos)
        return jsonify({"data": cuenta.to_dict()}), 200
    except ValueError as exc:
        mensaje = str(exc)
        codigo = 404 if "no existe" in mensaje.lower() else 400
        return jsonify({"error": mensaje}), codigo
