"""Rutas REST de gestión de personal (/api/usuarios, solo ADMIN).

Delega toda la persistencia a auth_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, g, jsonify, request

from app.services import auditoria_service, auth_service
from app.utils.auth import jwt_required, roles_required

usuario_bp = Blueprint("usuarios", __name__, url_prefix="/api/usuarios")


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@usuario_bp.route("/", methods=["GET"])
@jwt_required
@roles_required("ADMIN")
def listar_usuarios():
    """Lista los usuarios de la cuenta con sus estados y roles."""
    usuarios = auth_service.listar_usuarios(cuenta_id=getattr(g, "cuenta_id", None))
    return jsonify({"data": [u.to_dict() for u in usuarios]}), 200


@usuario_bp.route("/", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def crear_usuario():
    """Crea un usuario nuevo de la cuenta por parte del administrador."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        usuario = auth_service.registrar_usuario(
            username=datos.get("username"),
            password=datos.get("password"),
            nombre=datos.get("nombre"),
            email=datos.get("email"),
            rol=datos.get("rol", "OPERADOR"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"message": "Usuario creado con éxito.", "usuario": usuario.to_dict()}), 201
    except ValueError as exc:
        mensaje = str(exc)
        codigo = 409 if "ya está en uso" in mensaje else 400
        return jsonify({"error": mensaje}), codigo


@usuario_bp.route("/<int:usuario_id>", methods=["PUT"])
@jwt_required
@roles_required("ADMIN")
def actualizar_usuario(usuario_id: int):
    """Actualiza nombre, username y email de un usuario de la cuenta.

    Acepta `nombre` (o `nombre_completo` como alias), `username` y `email`;
    solo se persisten los campos provistos. Colisiones → 409, objetivo de
    otra cuenta o inexistente → 404.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        usuario = auth_service.actualizar_usuario(
            usuario_id,
            nombre=datos.get("nombre", datos.get("nombre_completo")),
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


@usuario_bp.route("/<int:usuario_id>/estado", methods=["PUT"])
@jwt_required
@roles_required("ADMIN")
def cambiar_estado_usuario(usuario_id: int):
    """Conmuta el estado activo (baja lógica) de un usuario de la cuenta."""
    datos = _cuerpo_json()
    if datos is None or "activo" not in datos:
        return jsonify({"error": "Se requiere el campo 'activo' (true/false)."}), 400
    try:
        usuario = auth_service.cambiar_estado_usuario(
            g.usuario_id,
            usuario_id,
            datos.get("activo"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": usuario.to_dict()}), 200
    except ValueError as exc:
        mensaje = str(exc)
        codigo = 404 if mensaje == "Usuario no encontrado." else 400
        return jsonify({"error": mensaje}), codigo


@usuario_bp.route("/<int:usuario_id>/rol", methods=["PUT"])
@jwt_required
@roles_required("ADMIN")
def cambiar_rol_usuario(usuario_id: int):
    """Actualiza el rol de un usuario de la cuenta ('ADMIN' <-> 'OPERADOR').

    Anti-autoedición: el actor no puede cambiar su propio rol; degradar al
    último ADMIN activo se rechaza (400). Objetivo de otra cuenta o
    inexistente → 404.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        usuario = auth_service.cambiar_rol_usuario(
            g.usuario_id,
            usuario_id,
            datos.get("rol"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": usuario.to_dict()}), 200
    except ValueError as exc:
        mensaje = str(exc)
        codigo = 404 if mensaje == "Usuario no encontrado." else 400
        return jsonify({"error": mensaje}), codigo


@usuario_bp.route("/<int:usuario_id>/reset-password", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def restablecer_clave_empleado(usuario_id: int):
    """El administrador asigna una nueva clave a un empleado de su cuenta."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    if not datos.get("new_password"):
        return jsonify({"error": "Se requiere la nueva contraseña."}), 400
    try:
        usuario = auth_service.obtener_usuario_por_id(
            usuario_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        auth_service.restablecer_clave(usuario, datos.get("new_password"))
        auditoria_service.registrar_evento(
            cuenta_id=getattr(g, "cuenta_id", None),
            entidad="usuario",
            entidad_id=usuario.id,
            accion="RESET_PASSWORD",
            usuario_id=getattr(g, "usuario_id", None),
            detalle={"objetivo_username": usuario.username},
            confirmar=True,
        )
        return jsonify({"message": "Contraseña actualizada exitosamente."}), 200
    except ValueError as exc:
        mensaje = str(exc)
        codigo = 404 if mensaje == "Usuario no encontrado." else 400
        return jsonify({"error": mensaje}), codigo
