"""Lógica de negocio de autenticación (login, tokens y seeder inicial)."""
import os
import re
from datetime import datetime, timedelta

import jwt
from flask import current_app
from werkzeug.security import check_password_hash, generate_password_hash

from app import db
from app.models.usuario import Usuario

HORAS_VIGENCIA_TOKEN = 12
MINUTOS_VIGENCIA_RECUPERACION = 15
PROPOSITO_RECUPERACION = "recuperacion-clave"
LONGITUD_MINIMA_CLAVE = 6
PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def generar_token(usuario: Usuario) -> str:
    """Genera un JWT firmado con SECRET_KEY vigente por 12 horas."""
    datos = {
        "sub": str(usuario.id),
        "username": usuario.username,
        "exp": datetime.utcnow() + timedelta(hours=HORAS_VIGENCIA_TOKEN),
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def autenticar_usuario(username: str, password: str) -> Usuario:
    """Valida credenciales y cuenta activa; lanza ValueError si fallan."""
    if not username or not password:
        raise ValueError("Se requieren usuario y contraseña.")
    usuario = Usuario.query.filter_by(username=username.strip()).first()
    if usuario is None or not check_password_hash(usuario.password_hash, password):
        raise ValueError("Credenciales inválidas.")
    if not usuario.activo:
        raise ValueError("Cuenta deshabilitada. Contacte al administrador.")
    return usuario


def obtener_usuario_por_id(usuario_id: int) -> Usuario:
    """Retorna el usuario por id; lanza ValueError si no existe."""
    usuario = Usuario.query.get(usuario_id)
    if usuario is None:
        raise ValueError("Usuario no encontrado.")
    return usuario


def obtener_usuario_por_email(email: str) -> Usuario:
    """Retorna el usuario por email (insensible a mayúsculas); ValueError si no existe."""
    correo = (email or "").strip()
    if not correo:
        raise ValueError("Se requiere el correo electrónico.")
    usuario = Usuario.query.filter(db.func.lower(Usuario.email) == correo.lower()).first()
    if usuario is None:
        raise ValueError("Usuario no encontrado.")
    return usuario


def generar_token_recuperacion(usuario: Usuario) -> str:
    """Genera un token de recuperación firmado, vigente por 15 minutos."""
    datos = {
        "sub": str(usuario.id),
        "proposito": PROPOSITO_RECUPERACION,
        "exp": datetime.utcnow() + timedelta(minutes=MINUTOS_VIGENCIA_RECUPERACION),
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def verificar_token_recuperacion(token: str) -> Usuario | None:
    """Valida firma, propósito y expiración; retorna el usuario o None."""
    try:
        datos = jwt.decode(token, current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    if datos.get("proposito") != PROPOSITO_RECUPERACION:
        return None
    try:
        return obtener_usuario_por_id(int(datos.get("sub")))
    except (TypeError, ValueError):
        return None


def restablecer_clave(usuario: Usuario, nueva_clave: str) -> Usuario:
    """Aplica generate_password_hash a la nueva clave y la persiste."""
    if not nueva_clave or len(nueva_clave) < LONGITUD_MINIMA_CLAVE:
        raise ValueError("La nueva contraseña debe tener al menos 6 caracteres.")
    usuario.password_hash = generate_password_hash(nueva_clave)
    db.session.commit()
    return usuario


def registrar_usuario(username: str, password: str, nombre: str, email: str, rol: str = "OPERADOR") -> Usuario:
    """Valida y crea un usuario nuevo; lanza ValueError con el detalle."""
    from app.models.usuario import ROLES_VALIDOS

    nombre_usuario = (username or "").strip()
    nombre_completo = (nombre or "").strip()
    correo = (email or "").strip()
    rol_normalizado = (rol or "OPERADOR").strip().upper()
    if not nombre_usuario or not password or not nombre_completo or not correo:
        raise ValueError("Se requieren nombre, correo, usuario y contraseña.")
    if not PATRON_EMAIL.match(correo):
        raise ValueError("El correo electrónico no tiene un formato válido.")
    if len(password) < LONGITUD_MINIMA_CLAVE:
        raise ValueError("La contraseña debe tener al menos 6 caracteres.")
    if rol_normalizado not in ROLES_VALIDOS:
        raise ValueError("Rol inválido. Permitidos: ADMIN, OPERADOR.")
    if Usuario.query.filter_by(username=nombre_usuario).first() is not None:
        raise ValueError("El nombre de usuario ya está en uso.")
    if Usuario.query.filter(db.func.lower(Usuario.email) == correo.lower()).first() is not None:
        raise ValueError("El correo ya está en uso.")
    usuario = Usuario(
        username=nombre_usuario,
        password_hash=generate_password_hash(password),
        nombre=nombre_completo,
        email=correo,
        rol=rol_normalizado,
        activo=True,
    )
    db.session.add(usuario)
    db.session.commit()
    return usuario


def listar_usuarios() -> list:
    """Retorna todos los usuarios ordenados por id."""
    return Usuario.query.order_by(Usuario.id).all()


def cambiar_estado_usuario(admin_id: int, usuario_id: int, activo: bool) -> Usuario:
    """Conmuta la baja lógica; impide que el admin se desactive a sí mismo."""
    if int(admin_id) == int(usuario_id) and not activo:
        raise ValueError("No puede desactivar su propia cuenta.")
    usuario = obtener_usuario_por_id(usuario_id)
    usuario.activo = bool(activo)
    db.session.commit()
    return usuario


def cambiar_rol_usuario(usuario_id: int, rol: str) -> Usuario:
    """Actualiza el rol del usuario; lanza ValueError si el rol es inválido."""
    from app.models.usuario import ROLES_VALIDOS

    rol_normalizado = (rol or "").strip().upper()
    if rol_normalizado not in ROLES_VALIDOS:
        raise ValueError("Rol inválido. Permitidos: ADMIN, OPERADOR.")
    usuario = obtener_usuario_por_id(usuario_id)
    usuario.rol = rol_normalizado
    db.session.commit()
    return usuario


def asegurar_esquema_usuarios() -> None:
    """Migración defensiva: agrega columnas faltantes a 'usuarios' si no existen."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    existentes = [c["name"] for c in inspector.get_columns("usuarios")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "email": "ADD COLUMN email VARCHAR(120)" if es_sqlite else "ADD COLUMN email VARCHAR(120) NULL UNIQUE",
        "rol": "ADD COLUMN rol VARCHAR(20) DEFAULT 'OPERADOR'"
        if es_sqlite
        else "ADD COLUMN rol VARCHAR(20) NOT NULL DEFAULT 'OPERADOR'",
        "activo": "ADD COLUMN activo TINYINT(1) DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN activo TINYINT(1) NOT NULL DEFAULT 1",
        "creado_en": "ADD COLUMN creado_en DATETIME",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE usuarios {clausula}"))
    db.session.commit()


def asegurar_columna_email() -> bool:
    """Compatibilidad: delega en la migración general del esquema de usuarios."""
    asegurar_esquema_usuarios()
    return True


def asegurar_usuario_inicial() -> Usuario | None:
    """Seeder defensivo: crea el admin inicial solo si 'usuarios' está vacía."""
    email_admin = os.getenv("ADMIN_EMAIL", "admin@example.com")
    existente = Usuario.query.first()
    if existente is not None:
        cambios = False
        if not existente.email and email_admin:
            existente.email = email_admin
            cambios = True
        if not existente.rol:
            existente.rol = "ADMIN" if existente.id == 1 else "OPERADOR"
            cambios = True
        if existente.id == 1 and existente.rol != "ADMIN":
            existente.rol = "ADMIN"
            cambios = True
        if existente.activo is None:
            existente.activo = True
            cambios = True
        if cambios:
            db.session.commit()
        return None
    usuario = Usuario(
        username=os.getenv("ADMIN_USERNAME", "admin"),
        password_hash=generate_password_hash(os.getenv("ADMIN_PASSWORD", "adminpassword123")),
        nombre=os.getenv("ADMIN_NOMBRE", "Administrador"),
        email=email_admin,
        rol="ADMIN",
        activo=True,
    )
    db.session.add(usuario)
    db.session.commit()
    return usuario
