"""Lógica de negocio de autenticación (login, tokens y seeder inicial)."""
import os
import re
from datetime import timedelta

import jwt
from flask import current_app
from werkzeug.security import check_password_hash, generate_password_hash

from app import db
from app.extensions import security_logger
from app.models.usuario import Usuario
from app.utils.fechas import ahora_utc

MINUTOS_VIGENCIA_SESION = 480
MINUTOS_VIGENCIA_RECUPERACION = 15
PROPOSITO_SESION = "sesion"
PROPOSITO_RECUPERACION = "recuperacion-clave"
PROPOSITO_RECIBO = "recibo-pago"
# Vigencia corta por defecto: el enlace público expone datos personales del
# comprobante (aunque el DNI se enmascara). Configurable por RECIBO_TOKEN_EXP_DAYS.
DIAS_VIGENCIA_RECIBO = 30
LONGITUD_MINIMA_CLAVE = 8
LONGITUD_MINIMA_CLAVE_ADMIN = 12
LONGITUD_MAXIMA_CLAVE = 128
PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _exigir_longitud_clave(clave: str, rol: str = "OPERADOR") -> None:
    """Valida la longitud mínima y máxima según el rol (12 ADMIN, 8 OPERADOR, máx. 128)."""
    rol_norm = str(rol or "OPERADOR").strip().upper()
    minimo = LONGITUD_MINIMA_CLAVE_ADMIN if rol_norm == "ADMIN" else LONGITUD_MINIMA_CLAVE
    etiqueta = " del administrador" if rol_norm == "ADMIN" else ""
    if not isinstance(clave, str) or len(clave) < minimo:
        raise ValueError(
            f"La contraseña{etiqueta} debe tener al menos {minimo} caracteres."
        )
    if len(clave) > LONGITUD_MAXIMA_CLAVE:
        raise ValueError(
            f"La contraseña{etiqueta} no puede superar los {LONGITUD_MAXIMA_CLAVE} caracteres."
        )


def generar_token(usuario: Usuario) -> str:
    """Genera un JWT de sesión firmado con SECRET_KEY vigente por 8 horas.

    Lee la vigencia de ``JWT_ACCESS_TOKEN_EXPIRES`` (timedelta, por defecto
    8 horas para operativa continua); ante valores inválidos o sin contexto
    de app, usa MINUTOS_VIGENCIA_SESION. Se usa tanto en el login como en la
    renovación silenciosa (sesión deslizante) de una sesión vigente.
    """
    expiracion = _obtener_expiracion_sesion()
    datos = {
        "sub": str(usuario.id),
        "proposito": PROPOSITO_SESION,
        "username": usuario.username,
        "cuenta_id": getattr(usuario, "cuenta_id", None),
        "token_version": usuario.token_version or 1,
        "exp": ahora_utc() + expiracion,
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def _obtener_expiracion_sesion() -> timedelta:
    """Resuelve la vigencia del JWT de sesión desde la configuración."""
    por_defecto = timedelta(minutes=MINUTOS_VIGENCIA_SESION)
    try:
        configurada = current_app.config.get(
            "JWT_ACCESS_TOKEN_EXPIRES", por_defecto
        )
    except RuntimeError:
        return por_defecto
    if isinstance(configurada, timedelta):
        return configurada
    if isinstance(configurada, (int, float)):
        return timedelta(seconds=configurada)
    return por_defecto


def autenticar_usuario(username: str, password: str) -> Usuario:
    """Valida credenciales por nombre de usuario o correo y cuenta activa; lanza ValueError si fallan."""
    if not username or not password:
        raise ValueError("Se requieren usuario y contraseña.")
    identificador = username.strip() if isinstance(username, str) else ""
    if not identificador or not isinstance(password, str) or not password:
        raise ValueError("Se requieren usuario y contraseña.")
    if len(password) > LONGITUD_MAXIMA_CLAVE:
        raise ValueError("Credenciales inválidas.")
    usuario = Usuario.query.filter_by(username=identificador).first()
    if usuario is None:
        usuario = Usuario.query.filter(
            db.func.lower(Usuario.email) == identificador.lower()
        ).first()
    if usuario is None or not check_password_hash(usuario.password_hash, password):
        raise ValueError("Credenciales inválidas.")
    if not usuario.activo:
        raise ValueError("Cuenta deshabilitada. Contacte al administrador.")
    cuenta = getattr(usuario, "cuenta", None)
    if cuenta is None or not cuenta.activo:
        raise ValueError("Cuenta deshabilitada. Contacte al administrador.")
    return usuario


def verificar_clave(usuario: Usuario, password: str) -> bool:
    """Confirma la contraseña actual de un usuario para acciones sensibles.

    No autentica ni emite tokens: solo compara el hash. Se usa como
    confirmación explícita en la baja de cuenta (derecho de supresión).
    """
    if (
        usuario is None
        or not isinstance(password, str)
        or not password
        or len(password) > LONGITUD_MAXIMA_CLAVE
    ):
        return False
    try:
        return check_password_hash(usuario.password_hash, password)
    except (TypeError, ValueError):
        return False


def obtener_usuario_por_id(usuario_id: int, cuenta_id: int | None = None) -> Usuario:
    """Retorna el usuario por id; lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id retorna por id (compatibilidad con cron y recibo público).
    """
    if cuenta_id is None:
        usuario = db.session.get(Usuario, usuario_id)
    else:
        try:
            cuenta = int(cuenta_id)
        except (TypeError, ValueError):
            raise ValueError("Usuario no encontrado.")
        usuario = Usuario.query.filter_by(id=usuario_id, cuenta_id=cuenta).first()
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
    """Genera un token de recuperación firmado, vigente por 15 minutos.

    Ata el token a la versión vigente de credenciales: cualquier cambio de
    clave o deshabilitación posterior lo invalida automáticamente.
    """
    datos = {
        "sub": str(usuario.id),
        "proposito": PROPOSITO_RECUPERACION,
        "token_version": usuario.token_version or 1,
        "exp": ahora_utc() + timedelta(minutes=MINUTOS_VIGENCIA_RECUPERACION),
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def verificar_token_recuperacion(token: str) -> Usuario | None:
    """Valida firma, propósito, expiración, cuenta activa y versión vigente.

    Retorna el usuario o None. El uso exitoso (vía restablecer_clave) incrementa
    la versión, por lo que cada token es de un solo uso.
    """
    try:
        datos = jwt.decode(token, current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    if datos.get("proposito") != PROPOSITO_RECUPERACION:
        return None
    try:
        usuario = obtener_usuario_por_id(int(datos.get("sub")))
    except (TypeError, ValueError):
        return None
    if not usuario.activo:
        return None
    if datos.get("token_version") != (usuario.token_version or 1):
        return None
    return usuario


def _obtener_dias_vigencia_recibo() -> int:
    """Resuelve la vigencia del token de recibo desde la configuración.

    Default 30 días; ante valores ausentes, inválidos o no positivos cae al
    valor seguro. La lectura es tolerante a contextos sin app (tests/CLI).
    """
    try:
        configurados = current_app.config.get(
            "RECIBO_TOKEN_EXP_DAYS", DIAS_VIGENCIA_RECIBO
        )
    except RuntimeError:
        return DIAS_VIGENCIA_RECIBO
    try:
        dias = int(configurados)
    except (TypeError, ValueError):
        return DIAS_VIGENCIA_RECIBO
    return dias if dias > 0 else DIAS_VIGENCIA_RECIBO


def generar_token_recibo(pago_id: int) -> str:
    """Genera un token firmado de un solo propósito para compartir un recibo.

    Alcance mínimo: solo identifica el pago (sin usuario ni privilegios), por
    lo que puede viajar en un enlace de WhatsApp sin exponer la sesión (nunca
    compartir el JWT de sesión en una URL: otorga acceso total hasta su expiración).
    No se ata a token_version para que el enlace sobreviva a cambios de
    clave; la revocación es la anulación del pago (el token deja de
    resolver y la ruta responde 404). La vigencia se limita a 30 días por
    defecto (RECIBO_TOKEN_EXP_DAYS) para reducir la exposición del recibo.
    """
    try:
        identificador = int(pago_id)
    except (TypeError, ValueError):
        raise ValueError("El id de pago debe ser un entero.")
    datos = {
        "proposito": PROPOSITO_RECIBO,
        "pago_id": identificador,
        "exp": ahora_utc() + timedelta(days=_obtener_dias_vigencia_recibo()),
    }
    return jwt.encode(datos, current_app.config["SECRET_KEY"], algorithm="HS256")


def verificar_token_recibo(token: str) -> int | None:
    """Valida firma, propósito y expiración del token de recibo.

    Retorna el id del pago o None. No consulta la BD: la existencia del pago
    la verifica la ruta (pago anulado → 404, revocando el enlace).
    """
    if not token or not isinstance(token, str):
        return None
    try:
        datos = jwt.decode(token.strip(), current_app.config["SECRET_KEY"], algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    if datos.get("proposito") != PROPOSITO_RECIBO:
        return None
    try:
        return int(datos.get("pago_id"))
    except (TypeError, ValueError):
        return None


def restablecer_clave(usuario: Usuario, nueva_clave: str) -> Usuario:
    """Aplica generate_password_hash y revoca sesiones/recuperos previos.

    Incrementa token_version: los JWT en vuelo y cualquier token de
    recuperación pendiente quedan invalidados de inmediato.
    """
    _exigir_longitud_clave(nueva_clave, getattr(usuario, "rol", "OPERADOR"))
    usuario.password_hash = generate_password_hash(nueva_clave)
    usuario.token_version = (usuario.token_version or 1) + 1
    db.session.commit()
    return usuario


def revocar_sesion(usuario: Usuario) -> None:
    """Revoca la sesión activa del usuario incrementando token_version."""
    if usuario is None:
        return
    usuario.token_version = (usuario.token_version or 1) + 1
    db.session.commit()


def cambiar_clave(usuario: Usuario, clave_actual: str, nueva_clave: str) -> Usuario:
    """Cambia la contraseña propia tras confirmar la actual.

    La rotación incrementa ``token_version`` y revoca los JWT en vuelo; la
    ruta emite un token nuevo para que la sesión no se corte. La clave
    actual nunca se registra en logs.
    """
    if not verificar_clave(usuario, clave_actual):
        raise ValueError("La contraseña actual no es correcta.")
    return restablecer_clave(usuario, nueva_clave)


def registrar_usuario(username: str, password: str, nombre: str, email: str, rol: str = "OPERADOR", cuenta_id: int | None = None) -> Usuario:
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
    if rol_normalizado not in ROLES_VALIDOS:
        raise ValueError("Rol inválido. Permitidos: ADMIN, OPERADOR.")
    _exigir_longitud_clave(password, rol_normalizado)
    if Usuario.query.filter_by(username=nombre_usuario).first() is not None:
        raise ValueError("El nombre de usuario ya está en uso.")
    if Usuario.query.filter(db.func.lower(Usuario.email) == correo.lower()).first() is not None:
        raise ValueError("El correo ya está en uso.")
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    usuario = Usuario(
        cuenta_id=cuenta_resuelta,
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


def _resolver_cuenta_creacion(cuenta_id: int | None = None) -> int:
    """Resuelve la cuenta para altas: explícita o g.cuenta_id (fail-closed)."""
    if cuenta_id is not None:
        try:
            return int(cuenta_id)
        except (TypeError, ValueError):
            raise ValueError("La cuenta es inválida.")
    try:
        from flask import g, has_app_context

        if has_app_context():
            valor = getattr(g, "cuenta_id", None)
            if valor is not None:
                return int(valor)
    except (TypeError, ValueError, RuntimeError):
        pass
    raise ValueError("Cuenta de sesión no resuelta.")


def _exigir_cuenta_existente(cuenta_id: int) -> None:
    """Lanza ValueError si la cuenta propietaria no existe."""
    from app.models.cuenta import Cuenta

    if db.session.get(Cuenta, int(cuenta_id)) is None:
        raise ValueError(f"Cuenta con id {cuenta_id} no encontrada.")


def listar_usuarios(cuenta_id: int | None = None) -> list:
    """Retorna usuarios ordenados por id, filtrados por cuenta si se indica."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    consulta = Usuario.query
    consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    return consulta.order_by(Usuario.id).all()


def cambiar_estado_usuario(admin_id: int, usuario_id: int, activo: bool, cuenta_id: int | None = None) -> Usuario:
    """Conmuta la baja lógica; impide que el admin se desactive a sí mismo.

    Al deshabilitar incrementa token_version para revocar sesiones en vuelo
    y tokens de recupero pendientes de inmediato. Rechaza desactivar al único
    administrador activo del sistema. Con cuenta_id, el objetivo debe
    pertenecer a esa cuenta (404 multi-tenant).
    """
    if int(admin_id) == int(usuario_id) and not activo:
        raise ValueError("No puede desactivar su propia cuenta.")
    usuario = obtener_usuario_por_id(usuario_id, cuenta_id=cuenta_id)
    if not bool(activo) and _es_unico_admin_activo(usuario):
        raise ValueError("No es posible degradar ni desactivar al único administrador activo del sistema.")
    usuario.activo = bool(activo)
    if not usuario.activo:
        usuario.token_version = (usuario.token_version or 1) + 1
    if getattr(usuario, "cuenta_id", None) is not None:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(usuario.cuenta_id),
            entidad="usuario",
            entidad_id=usuario.id,
            accion="ACTIVAR" if usuario.activo else "DESACTIVAR",
            usuario_id=admin_id,
            detalle={"username": usuario.username, "activo": usuario.activo},
            confirmar=False,
        )
    db.session.commit()
    return usuario


def _es_unico_admin_activo(usuario: Usuario) -> bool:
    """Indica si el usuario es el único ADMIN activo de su cuenta (anti-bloqueo)."""
    if str(usuario.rol or "").upper() != "ADMIN" or not usuario.activo:
        return False
    consulta = Usuario.query.filter_by(rol="ADMIN", activo=True)
    cuenta = getattr(usuario, "cuenta_id", None)
    if cuenta is not None:
        consulta = consulta.filter_by(cuenta_id=cuenta)
    return consulta.count() <= 1


def cambiar_rol_usuario(actor_id: int, usuario_id: int, rol: str, cuenta_id: int | None = None) -> Usuario:
    """Actualiza el rol del usuario; lanza ValueError si el rol es inválido.

    Anti-autoedición: el actor no puede cambiar su propio rol (anti-bloqueo
    y anti-escalada). Rechaza degradar al único administrador activo del
    sistema. Con cuenta_id, el objetivo debe pertenecer a esa cuenta
    (404 multi-tenant).
    """
    from app.models.usuario import ROLES_VALIDOS

    rol_normalizado = (rol or "").strip().upper()
    if rol_normalizado not in ROLES_VALIDOS:
        raise ValueError("Rol inválido. Permitidos: ADMIN, OPERADOR.")
    usuario = obtener_usuario_por_id(usuario_id, cuenta_id=cuenta_id)
    rol_anterior = str(usuario.rol or "").upper()
    if int(actor_id) == int(usuario.id) and rol_normalizado != rol_anterior:
        raise ValueError("No podés modificar tu propio rol.")
    if rol_normalizado != "ADMIN" and _es_unico_admin_activo(usuario):
        raise ValueError("No es posible degradar ni desactivar al único administrador activo del sistema.")
    if rol_normalizado != rol_anterior:
        usuario.rol = rol_normalizado
        # Revoca sesiones vigentes tras el cambio de privilegios.
        usuario.token_version = (usuario.token_version or 1) + 1
        if getattr(usuario, "cuenta_id", None) is not None:
            from app.services import auditoria_service

            auditoria_service.registrar_evento(
                cuenta_id=int(usuario.cuenta_id),
                entidad="usuario",
                entidad_id=usuario.id,
                accion="CAMBIAR_ROL",
                usuario_id=actor_id,
                detalle={
                    "username": usuario.username,
                    "rol_anterior": rol_anterior,
                    "rol_nuevo": rol_normalizado,
                },
                confirmar=False,
            )
    db.session.commit()
    return usuario


def actualizar_usuario(
    usuario_id: int,
    nombre: str | None = None,
    username: str | None = None,
    email: str | None = None,
    cuenta_id: int | None = None,
) -> Usuario:
    """Actualiza los datos personales de un usuario (nombre, username, email).

    Sanitiza con .strip() (email además en minúsculas) y rechaza valores
    vacíos. Control de colisión excluyendo al propio usuario: username
    exacto y email insensible a mayúsculas (409 en la ruta). Con
    cuenta_id, el objetivo debe pertenecer a esa cuenta (404 multi-tenant).
    Solo persiste los campos provistos (no None); sin cambios lanza
    ValueError. No toca rol, clave ni estado (rutas dedicadas).
    """
    usuario = obtener_usuario_por_id(usuario_id, cuenta_id=cuenta_id)
    cambios = {}
    if nombre is not None:
        nombre_limpio = (nombre or "").strip()
        if not nombre_limpio:
            raise ValueError("El nombre no puede estar vacío.")
        cambios["nombre"] = nombre_limpio
    if username is not None:
        alias = (username or "").strip()
        if not alias:
            raise ValueError("El nombre de usuario no puede estar vacío.")
        duplicado = Usuario.query.filter(
            Usuario.username == alias, Usuario.id != usuario.id
        ).first()
        if duplicado is not None:
            raise ValueError("El nombre de usuario ya está en uso.")
        cambios["username"] = alias
    if email is not None:
        correo = (email or "").strip().lower()
        if not correo:
            raise ValueError("El correo no puede estar vacío.")
        if not PATRON_EMAIL.match(correo):
            raise ValueError("El correo electrónico no tiene un formato válido.")
        duplicado = Usuario.query.filter(
            db.func.lower(Usuario.email) == correo, Usuario.id != usuario.id
        ).first()
        if duplicado is not None:
            raise ValueError("El correo ya está registrado.")
        cambios["email"] = correo
    if not cambios:
        raise ValueError("No hay datos para actualizar.")
    for campo, valor in cambios.items():
        setattr(usuario, campo, valor)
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
        "token_version": "ADD COLUMN token_version INTEGER DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN token_version INT NOT NULL DEFAULT 1",
        "cuenta_id": "ADD COLUMN cuenta_id INTEGER DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN cuenta_id INT NOT NULL DEFAULT 1",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE usuarios {clausula}"))
    db.session.commit()


def asegurar_esquema_cuentas() -> None:
    """Migración defensiva multi-tenant: crea 'cuentas' y backfillea cuenta_id.

    Idempotente en SQLite y MySQL/TiDB: agrega cuenta_id INT donde falte en
    usuarios, propiedades, inquilinos, contratos y pagos, crea la cuenta
    inicial id=1 y asigna cuenta_id=1 a los NULL históricos.
    """
    from sqlalchemy import inspect, text

    # Las tablas nuevas se crean vía db.create_all() del factory; aquí solo
    # se asegura la columna y el backfill para bases preexistentes.
    inspector = inspect(db.engine)
    tablas = set(inspector.get_table_names())
    es_sqlite = db.engine.dialect.name == "sqlite"
    for tabla in ("usuarios", "propiedades", "inquilinos", "contratos", "pagos"):
        if tabla not in tablas:
            continue
        existentes = [c["name"] for c in inspector.get_columns(tabla)]
        if "cuenta_id" not in existentes:
            clausula = (
                "ADD COLUMN cuenta_id INTEGER DEFAULT 1"
                if es_sqlite
                else "ADD COLUMN cuenta_id INT NOT NULL DEFAULT 1"
            )
            db.session.execute(text(f"ALTER TABLE {tabla} {clausula}"))
    db.session.commit()
    if "cuentas" in set(inspect(db.engine).get_table_names()):
        existentes_cuentas = [c["name"] for c in inspect(db.engine).get_columns("cuentas")]
        agregados_cuentas = {
            "transfer_banco": "ADD COLUMN transfer_banco VARCHAR(100) NULL",
            "transfer_cbu": "ADD COLUMN transfer_cbu VARCHAR(50) NULL",
            "transfer_alias": "ADD COLUMN transfer_alias VARCHAR(100) NULL",
            "transfer_titular": "ADD COLUMN transfer_titular VARCHAR(150) NULL",
        }
        for col, clausula in agregados_cuentas.items():
            if col not in existentes_cuentas:
                db.session.execute(text(f"ALTER TABLE cuentas {clausula}"))
        db.session.commit()
        db.session.execute(
            text(
                "INSERT OR IGNORE INTO cuentas (id, nombre, activo) VALUES (1, 'Propietario Principal', 1)"
                if es_sqlite
                else "INSERT IGNORE INTO cuentas (id, nombre, activo) VALUES (1, 'Propietario Principal', TRUE)"
            )
        )
        # Ante duplicado se ignora silenciosamente.
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
        sentencias_backfill = (
            "UPDATE usuarios SET cuenta_id = 1 WHERE cuenta_id IS NULL",
            "UPDATE propiedades SET cuenta_id = 1 WHERE cuenta_id IS NULL",
            "UPDATE inquilinos SET cuenta_id = 1 WHERE cuenta_id IS NULL",
            "UPDATE contratos SET cuenta_id = 1 WHERE cuenta_id IS NULL",
            "UPDATE pagos SET cuenta_id = 1 WHERE cuenta_id IS NULL",
        )
        for sentencia_sql in sentencias_backfill:
            try:
                db.session.execute(text(sentencia_sql))
                db.session.commit()
            except Exception:
                db.session.rollback()


def asegurar_usuario_inicial() -> Usuario | None:
    """Seeder fail-closed: crea el admin inicial solo con credenciales del entorno.

    Si 'usuarios' está vacía exige ADMIN_USERNAME, ADMIN_EMAIL y ADMIN_PASSWORD;
    ante cualquier faltante, correo inválido o clave menor a 12 caracteres registra
    la advertencia y no crea ningún usuario (sin credenciales por defecto).
    """
    from app.models.cuenta import Cuenta

    # La cuenta inicial debe existir antes que cualquier usuario.
    if db.session.get(Cuenta, 1) is None:
        db.session.add(Cuenta(id=1, nombre="Propietario Principal", activo=True))
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
    email_entorno = (os.getenv("ADMIN_EMAIL") or "").strip()
    existente = Usuario.query.first()
    if existente is not None:
        cambios = False
        if getattr(existente, "cuenta_id", None) is None:
            existente.cuenta_id = 1
            cambios = True
        if not existente.email and email_entorno:
            existente.email = email_entorno
            cambios = True
        if not existente.rol:
            existente.rol = "ADMIN" if existente.id == 1 else "OPERADOR"
            cambios = True
        if existente.activo is None:
            existente.activo = True
            cambios = True
        if existente.token_version is None:
            existente.token_version = 1
            cambios = True
        if cambios:
            db.session.commit()
        return None
    nombre_usuario = (os.getenv("ADMIN_USERNAME") or "").strip()
    clave_admin = os.getenv("ADMIN_PASSWORD") or ""
    if not nombre_usuario or not email_entorno or not clave_admin:
        security_logger.warning(
            "Seeder admin omitido: faltan ADMIN_USERNAME, ADMIN_EMAIL o ADMIN_PASSWORD en el entorno."
        )
        return None
    if not PATRON_EMAIL.match(email_entorno):
        security_logger.warning("Seeder admin omitido: ADMIN_EMAIL no tiene un formato válido.")
        return None
    if len(clave_admin) < LONGITUD_MINIMA_CLAVE_ADMIN:
        security_logger.warning("Seeder admin omitido: ADMIN_PASSWORD debe tener al menos 12 caracteres.")
        return None
    usuario = Usuario(
        cuenta_id=1,
        username=nombre_usuario,
        password_hash=generate_password_hash(clave_admin),
        nombre=(os.getenv("ADMIN_NOMBRE") or "").strip() or nombre_usuario,
        email=email_entorno,
        rol="ADMIN",
        activo=True,
    )
    db.session.add(usuario)
    db.session.commit()
    return usuario
