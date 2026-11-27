"""Lógica de negocio de cuentas (tenants): alta, consulta y baja de propietarios."""
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from app import db
from app.models.cuenta import Cuenta
from app.utils.fechas import ahora_utc_naive


def crear_cuenta_con_admin(
    nombre: str,
    email: str,
    nombre_admin: str,
    username: str,
    password: str,
) -> tuple:
    """Crea un tenant nuevo con su usuario ADMIN inicial en una transacción.

    Onboarding de clientes: la cuenta nace limpia (sin propiedades, contratos
    ni pagos) y el admin queda vinculado estrictamente a su cuenta_id. Si la
    creación del usuario falla, se hace rollback para no dejar una cuenta
    huérfana sin administrador. Lanza ValueError con el detalle validado.
    """
    from werkzeug.security import generate_password_hash

    from app.models.usuario import Usuario
    from app.services import auth_service

    nombre_cuenta = (nombre or "").strip()
    correo = (email or "").strip()
    nombre_completo = (nombre_admin or "").strip()
    alias = (username or "").strip()
    if not nombre_cuenta:
        raise ValueError("Se requiere el nombre de la organización.")
    if not correo or not auth_service.PATRON_EMAIL.match(correo):
        raise ValueError("El correo electrónico no tiene un formato válido.")
    if not nombre_completo:
        raise ValueError("Se requiere el nombre completo del administrador.")
    if not alias:
        raise ValueError("Se requiere el nombre de usuario.")
    minimo = auth_service.LONGITUD_MINIMA_CLAVE_ADMIN
    if not password or len(password) < minimo:
        raise ValueError(
            f"La contraseña del administrador debe tener al menos {minimo} caracteres."
        )
    if Usuario.query.filter_by(username=alias).first() is not None:
        raise ValueError("El nombre de usuario ya está en uso.")
    if (
        Usuario.query.filter(db.func.lower(Usuario.email) == correo.lower()).first()
        is not None
    ):
        raise ValueError("El correo ya está en uso.")
    cuenta = Cuenta(nombre=nombre_cuenta, activo=True)
    db.session.add(cuenta)
    try:
        db.session.flush()
        usuario = Usuario(
            cuenta_id=cuenta.id,
            username=alias,
            password_hash=generate_password_hash(password),
            nombre=nombre_completo,
            email=correo,
            rol="ADMIN",
            activo=True,
        )
        db.session.add(usuario)
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise ValueError("El correo o nombre de usuario ya está en uso.")
    except Exception:
        db.session.rollback()
        raise
    return cuenta, usuario


def obtener_cuenta(cuenta_id: int) -> Cuenta:
    """Retorna la cuenta por id; lanza ValueError si no existe."""
    try:
        identificador = int(cuenta_id)
    except (TypeError, ValueError):
        raise ValueError("No existe la cuenta solicitada.")
    cuenta = db.session.get(Cuenta, identificador)
    if cuenta is None:
        raise ValueError("No existe la cuenta solicitada.")
    return cuenta


def exportar_datos_cuenta(cuenta_id: int) -> dict:
    """Retorna un snapshot JSON de todos los datos de la cuenta (derecho de acceso).

    Incluye cuenta, usuarios (sin credenciales), propiedades, propietarios,
    inquilinos, contratos y pagos del tenant. Es de solo lectura y ordena por
    id para que la descarga sea determinística.
    """
    from app.models.contrato import Contrato
    from app.models.inquilino import Inquilino
    from app.models.pago import Pago
    from app.models.propiedad import Propiedad
    from app.models.propietario import Propietario
    from app.models.usuario import Usuario

    cuenta = obtener_cuenta(cuenta_id)
    identificador = cuenta.id

    def _listar(modelo, opciones=()):
        consulta = modelo.query.filter_by(cuenta_id=identificador).order_by(
            modelo.id.asc()
        )
        if opciones:
            consulta = consulta.options(*opciones)
        return consulta.all()

    return {
        "generado_en": ahora_utc_naive().isoformat() + "Z",
        "cuenta": cuenta.to_dict(),
        "usuarios": [usuario.to_dict() for usuario in _listar(Usuario)],
        "propiedades": [
            propiedad.to_dict()
            for propiedad in _listar(
                Propiedad, (joinedload(Propiedad.propietario),)
            )
        ],
        "propietarios": [
            propietario.to_dict() for propietario in _listar(Propietario)
        ],
        "inquilinos": [inquilino.to_dict() for inquilino in _listar(Inquilino)],
        "contratos": [
            contrato.to_dict()
            for contrato in _listar(
                Contrato, (joinedload(Contrato.propiedad),)
            )
        ],
        "pagos": [pago.to_dict() for pago in _listar(Pago)],
    }


def actualizar_datos_bancarios(cuenta_id: int, datos: dict) -> Cuenta:
    """Actualiza los datos bancarios de transferencia del tenant."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos bancarios deben ser un diccionario.")
    cuenta = obtener_cuenta(cuenta_id)
    limites = {
        "transfer_banco": ("El banco", 100),
        "transfer_cbu": ("El CBU/CVU", 50),
        "transfer_alias": ("El alias", 100),
        "transfer_titular": ("El titular", 150),
    }
    cambios = False
    for campo, (etiqueta, maximo) in limites.items():
        if campo not in datos:
            continue
        valor = datos.get(campo)
        if valor is None or (isinstance(valor, str) and not valor.strip()):
            setattr(cuenta, campo, None)
        else:
            if not isinstance(valor, str):
                raise ValueError(f"{etiqueta} debe ser texto.")
            limpio = valor.strip()
            if len(limpio) > maximo:
                raise ValueError(f"{etiqueta} no puede superar {maximo} caracteres.")
            setattr(cuenta, campo, limpio)
        cambios = True
    if not cambios:
        raise ValueError("Debe enviar al menos un campo bancario para actualizar.")
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return cuenta


def eliminar_cuenta(cuenta_id: int) -> bool:
    """Elimina la cuenta y todos sus datos dependientes en una transacción.

    La cascada ORM de Cuenta (delete-orphan hacia usuarios, propiedades,
    inquilinos, contratos, pagos y auditoría) borra el grafo completo del
    tenant sin requerir ON DELETE CASCADE en la base existente. Además
    retira adjuntos digitales en disco/nube post-commit en best effort.
    """
    from app.models.contrato import Contrato

    try:
        identificador = int(cuenta_id)
    except (TypeError, ValueError):
        raise ValueError("No existe la cuenta solicitada.")
    if identificador == 1:
        raise ValueError("No se puede eliminar la cuenta principal del sistema (id=1).")
    cuenta = obtener_cuenta(identificador)
    adjuntos = [
        fila[0]
        for fila in db.session.query(Contrato.archivo_adjunto)
        .filter(Contrato.cuenta_id == identificador, Contrato.archivo_adjunto.isnot(None))
        .all()
        if fila[0]
    ]
    try:
        db.session.delete(cuenta)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    if adjuntos:
        from app.services.contrato_service import _retirar_adjunto_previo

        for adjunto in adjuntos:
            try:
                _retirar_adjunto_previo(adjunto, None)
            except Exception:
                pass
    return True
