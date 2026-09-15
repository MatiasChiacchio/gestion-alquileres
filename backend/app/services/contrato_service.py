"""Servicio de dominio para Contratos.

Creación transaccional: alquilar una propiedad crea el contrato en
estado 'activo' y cambia la propiedad a 'alquilada' en la misma
transacción. Finalizar o rescindir libera la propiedad a 'disponible'.
Única capa con commit() y rollback().
"""
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad

ESTADOS_CONTRATO = ("activo", "finalizado", "rescindido")
_FORMATO_FECHA = "YYYY-MM-DD"


def _convertir_monto(valor) -> Decimal:
    """Convierte un monto a Decimal(12, 2) sin usar float."""
    if valor is None:
        raise ValueError("El monto mensual es obligatorio.")
    try:
        monto = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto mensual debe ser un número válido con hasta 2 decimales.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto mensual debe ser mayor a cero.")
    return monto


def _convertir_fecha(valor, nombre_campo: str) -> date:
    """Acepta date o cadena YYYY-MM-DD y retorna date."""
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return valor
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, str):
        try:
            return datetime.strptime(valor.strip(), "%Y-%m-%d").date()
        except ValueError:
            raise ValueError(f"{nombre_campo} debe tener formato {_FORMATO_FECHA}.")
    raise ValueError(f"{nombre_campo} debe ser una fecha con formato {_FORMATO_FECHA}.")


def listar_contratos(
    estado: str | None = None,
    propiedad_id: int | None = None,
    inquilino_id: int | None = None,
) -> list[Contrato]:
    """Lista contratos con filtros opcionales por estado, propiedad e inquilino."""
    consulta = Contrato.query
    if estado is not None:
        if estado not in ESTADOS_CONTRATO:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_CONTRATO)}.")
        consulta = consulta.filter_by(estado=estado)
    if propiedad_id is not None:
        consulta = consulta.filter_by(propiedad_id=propiedad_id)
    if inquilino_id is not None:
        consulta = consulta.filter_by(inquilino_id=inquilino_id)
    return consulta.order_by(Contrato.id.asc()).all()


def obtener_contrato_por_id(contrato_id: int) -> Contrato:
    """Obtiene un contrato por id o lanza ValueError si no existe."""
    contrato = db.session.get(Contrato, contrato_id)
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    return contrato


def crear_contrato(
    propiedad_id: int,
    inquilino_id: int,
    fecha_inicio,
    fecha_fin,
    monto_mensual,
) -> Contrato:
    """Crea un contrato activo y marca la propiedad como alquilada (atómico)."""
    propiedad = db.session.get(Propiedad, propiedad_id)
    if propiedad is None:
        raise ValueError(f"Propiedad con id {propiedad_id} no encontrada.")
    inquilino = db.session.get(Inquilino, inquilino_id)
    if inquilino is None:
        raise ValueError(f"Inquilino con id {inquilino_id} no encontrado.")
    if propiedad.estado != "disponible":
        raise ValueError(
            f"La propiedad {propiedad_id} no está disponible (estado actual: {propiedad.estado})."
        )
    existente = Contrato.query.filter_by(propiedad_id=propiedad_id, estado="activo").first()
    if existente is not None:
        raise ValueError(
            f"La propiedad {propiedad_id} ya tiene un contrato activo (id {existente.id})."
        )

    inicio = _convertir_fecha(fecha_inicio, "La fecha de inicio")
    fin = _convertir_fecha(fecha_fin, "La fecha de fin")
    if inicio >= fin:
        raise ValueError("La fecha de inicio debe ser anterior a la fecha de fin.")
    monto = _convertir_monto(monto_mensual)

    contrato = Contrato(
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio,
        fecha_fin=fin,
        monto_mensual=monto,
        estado="activo",
    )
    try:
        db.session.add(contrato)
        propiedad.estado = "alquilada"
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo crear el contrato: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return contrato


def _liberar_propiedad(contrato: Contrato, nuevo_estado: str) -> Contrato:
    """Cambia el estado del contrato y libera su propiedad (atómico)."""
    if contrato.estado != "activo":
        raise ValueError(
            f"Solo se puede cambiar un contrato activo (estado actual: {contrato.estado})."
        )
    if nuevo_estado not in ("finalizado", "rescindido"):
        raise ValueError("El nuevo estado debe ser 'finalizado' o 'rescindido'.")
    try:
        contrato.estado = nuevo_estado
        if contrato.propiedad is not None:
            contrato.propiedad.estado = "disponible"
        else:
            propiedad = db.session.get(Propiedad, contrato.propiedad_id)
            if propiedad is not None:
                propiedad.estado = "disponible"
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return contrato


def finalizar_contrato(contrato_id: int) -> Contrato:
    """Finaliza un contrato activo y libera la propiedad a 'disponible'."""
    contrato = obtener_contrato_por_id(contrato_id)
    return _liberar_propiedad(contrato, "finalizado")


def rescindir_contrato(contrato_id: int) -> Contrato:
    """Rescinde un contrato activo y libera la propiedad a 'disponible'."""
    contrato = obtener_contrato_por_id(contrato_id)
    return _liberar_propiedad(contrato, "rescindido")


def eliminar_contrato(contrato_id: int) -> None:
    """Elimina un contrato solo si no está activo (preserva historial vigente)."""
    contrato = obtener_contrato_por_id(contrato_id)
    if contrato.estado == "activo":
        raise ValueError(
            "No se puede eliminar un contrato activo. Finalícelo o rescándalo primero."
        )
    try:
        db.session.delete(contrato)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar el contrato: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
