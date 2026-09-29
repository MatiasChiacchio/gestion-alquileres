"""Lógica de negocio de cuentas (tenants): consulta y baja de propietarios."""
from app import db
from app.models.cuenta import Cuenta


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


def eliminar_cuenta(cuenta_id: int) -> bool:
    """Elimina la cuenta y todos sus datos dependientes en una transacción.

    La cascada ORM de Cuenta (delete-orphan hacia usuarios, propiedades,
    inquilinos, contratos y pagos, más la cascada Contrato -> pagos) borra
    el grafo completo del tenant sin requerir ON DELETE CASCADE en la base
    existente. Ante cualquier fallo hace rollback y relanza la excepción.
    Retorna True si la cuenta fue eliminada.
    """
    try:
        identificador = int(cuenta_id)
    except (TypeError, ValueError):
        raise ValueError("No existe la cuenta solicitada.")
    if identificador == 1:
        raise ValueError("No se puede eliminar la cuenta principal del sistema (id=1).")
    cuenta = obtener_cuenta(identificador)
    try:
        db.session.delete(cuenta)
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return True
