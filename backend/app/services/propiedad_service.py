"""Servicio de dominio para Propiedades.

Encapsula toda la lógica de negocio y persistencia de propiedades:
validación de tipos, conversión monetaria a Decimal y control de
contratos activos antes de eliminar. Es la única capa que ejecuta
commit() y rollback().
"""
from decimal import Decimal, InvalidOperation

from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.propiedad import Propiedad

ESTADOS_PROPIEDAD = ("disponible", "alquilada", "mantenimiento")


def _convertir_precio(valor) -> Decimal:
    """Convierte un valor monetario a Decimal(12, 2) sin usar float."""
    if valor is None:
        raise ValueError("El precio base es obligatorio.")
    try:
        precio = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El precio base debe ser un número válido con hasta 2 decimales.")
    if precio < Decimal("0.00"):
        raise ValueError("El precio base no puede ser negativo.")
    return precio


def _validar_datos(datos: dict, es_actualizacion: bool = False) -> dict:
    """Valida tipos y valores de una propiedad. Retorna datos normalizados."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos de la propiedad deben ser un diccionario.")
    normalizados = {}

    if "direccion" in datos or not es_actualizacion:
        direccion = datos.get("direccion")
        if not isinstance(direccion, str) or not direccion.strip():
            raise ValueError("La dirección es obligatoria y debe ser texto no vacío.")
        if len(direccion.strip()) > 255:
            raise ValueError("La dirección no puede superar 255 caracteres.")
        normalizados["direccion"] = direccion.strip()

    if "tipo" in datos:
        tipo = datos.get("tipo")
        if tipo is not None:
            if not isinstance(tipo, str):
                raise ValueError("El tipo debe ser texto.")
            if len(tipo.strip()) > 50:
                raise ValueError("El tipo no puede superar 50 caracteres.")
            normalizados["tipo"] = tipo.strip() or None
        else:
            normalizados["tipo"] = None

    if "precio_base" in datos or not es_actualizacion:
        if "precio_base" not in datos and not es_actualizacion:
            raise ValueError("El precio base es obligatorio.")
        if "precio_base" in datos:
            normalizados["precio_base"] = _convertir_precio(datos.get("precio_base"))

    if "estado" in datos:
        estado = datos.get("estado")
        if estado not in ESTADOS_PROPIEDAD:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_PROPIEDAD)}.")
        normalizados["estado"] = estado

    return normalizados


def listar_propiedades(estado: str | None = None) -> list[Propiedad]:
    """Lista propiedades, opcionalmente filtradas por estado."""
    consulta = Propiedad.query
    if estado is not None:
        if estado not in ESTADOS_PROPIEDAD:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_PROPIEDAD)}.")
        consulta = consulta.filter_by(estado=estado)
    return consulta.order_by(Propiedad.id.asc()).all()


def obtener_propiedad_por_id(propiedad_id: int) -> Propiedad:
    """Obtiene una propiedad por id o lanza ValueError si no existe."""
    propiedad = db.session.get(Propiedad, propiedad_id)
    if propiedad is None:
        raise ValueError(f"Propiedad con id {propiedad_id} no encontrada.")
    return propiedad


def crear_propiedad(datos: dict) -> Propiedad:
    """Crea una propiedad validada con precio en Decimal."""
    normalizados = _validar_datos(datos, es_actualizacion=False)
    propiedad = Propiedad(
        direccion=normalizados["direccion"],
        tipo=normalizados.get("tipo"),
        precio_base=normalizados["precio_base"],
        estado=normalizados.get("estado", "disponible"),
    )
    try:
        db.session.add(propiedad)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo crear la propiedad: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return propiedad


def actualizar_propiedad(propiedad_id: int, datos: dict) -> Propiedad:
    """Actualiza parcialmente una propiedad existente."""
    propiedad = obtener_propiedad_por_id(propiedad_id)
    normalizados = _validar_datos(datos, es_actualizacion=True)
    if not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")
    # Impedir marcar como disponible una propiedad con contrato activo.
    if normalizados.get("estado") == "disponible":
        activo = Contrato.query.filter_by(propiedad_id=propiedad.id, estado="activo").first()
        if activo is not None:
            raise ValueError(
                "No se puede marcar como disponible: la propiedad tiene un contrato activo."
            )
    for campo, valor in normalizados.items():
        setattr(propiedad, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo actualizar la propiedad: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return propiedad


def eliminar_propiedad(propiedad_id: int) -> None:
    """Elimina una propiedad si no tiene contratos activos ni historial."""
    propiedad = obtener_propiedad_por_id(propiedad_id)
    activo = Contrato.query.filter_by(propiedad_id=propiedad.id, estado="activo").first()
    if activo is not None:
        raise ValueError(
            "No se puede eliminar: la propiedad tiene un contrato activo."
        )
    historial = Contrato.query.filter_by(propiedad_id=propiedad.id).first()
    if historial is not None:
        raise ValueError(
            "No se puede eliminar: la propiedad tiene contratos asociados en el historial."
        )
    try:
        db.session.delete(propiedad)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar la propiedad: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
