"""Servicio de dominio para Inquilinos.

CRUD con validación de DNI único y control de bajas: no se permite
eliminar un inquilino con contratos activos. Única capa con
commit() y rollback().
"""
import logging
import re

from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.utils.errores import ConflictoError
from app.utils.fechas import ahora_utc_naive
from app.utils.validaciones import exigir_cuenta_existente, resolver_cuenta_creacion

logger = logging.getLogger(__name__)

_PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validar_texto_obligatorio(valor, nombre_campo: str, maximo: int) -> str:
    """Valida un campo de texto obligatorio y lo retorna normalizado."""
    if not isinstance(valor, str) or not valor.strip():
        raise ValueError(f"{nombre_campo} es obligatorio y debe ser texto no vacío.")
    if len(valor.strip()) > maximo:
        raise ValueError(f"{nombre_campo} no puede superar {maximo} caracteres.")
    return valor.strip()


def _validar_datos(datos: dict, es_actualizacion: bool = False) -> dict:
    """Valida tipos de un inquilino. Retorna datos normalizados."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del inquilino deben ser un diccionario.")
    normalizados = {}

    if "nombre" in datos or not es_actualizacion:
        if "nombre" not in datos and not es_actualizacion:
            raise ValueError("El nombre es obligatorio.")
        if "nombre" in datos:
            normalizados["nombre"] = _validar_texto_obligatorio(datos.get("nombre"), "El nombre", 100)

    if "apellido" in datos or not es_actualizacion:
        if "apellido" not in datos and not es_actualizacion:
            raise ValueError("El apellido es obligatorio.")
        if "apellido" in datos:
            normalizados["apellido"] = _validar_texto_obligatorio(
                datos.get("apellido"), "El apellido", 100
            )

    if "dni" in datos or not es_actualizacion:
        if "dni" not in datos and not es_actualizacion:
            raise ValueError("El DNI es obligatorio.")
        if "dni" in datos:
            normalizados["dni"] = _validar_texto_obligatorio(datos.get("dni"), "El DNI", 20)

    if "telefono" in datos:
        telefono = datos.get("telefono")
        if telefono is not None:
            if not isinstance(telefono, str):
                raise ValueError("El teléfono debe ser texto.")
            if len(telefono.strip()) > 50:
                raise ValueError("El teléfono no puede superar 50 caracteres.")
            normalizados["telefono"] = telefono.strip() or None
        else:
            normalizados["telefono"] = None

    if "email" in datos:
        email = datos.get("email")
        if email is not None and str(email).strip() != "":
            if not isinstance(email, str):
                raise ValueError("El email debe ser texto.")
            email_normalizado = email.strip()
            if len(email_normalizado) > 120:
                raise ValueError("El email no puede superar 120 caracteres.")
            if not _PATRON_EMAIL.match(email_normalizado):
                raise ValueError("El email no tiene un formato válido.")
            normalizados["email"] = email_normalizado
        else:
            normalizados["email"] = None

    return normalizados


def _exigir_dni_unico(dni: str, excluir_id: int | None = None, cuenta_id: int | None = None) -> None:
    """Lanza ValueError si el DNI ya pertenece a otro inquilino de la cuenta."""
    consulta = Inquilino.query.filter_by(dni=dni)
    if cuenta_id is not None:
        consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    if excluir_id is not None:
        consulta = consulta.filter(Inquilino.id != excluir_id)
    if consulta.first() is not None:
        raise ValueError(f"Ya existe un inquilino con DNI {dni}.")


_resolver_cuenta_creacion = resolver_cuenta_creacion
_exigir_cuenta_existente = exigir_cuenta_existente


def listar_inquilinos(
    cuenta_id: int | None = None,
    incluir_inactivos: bool = False,
    pagina: int | None = None,
    por_pagina: int | None = None,
):
    """Lista inquilinos de la cuenta ordenados por id descendente."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    consulta = Inquilino.query.filter_by(cuenta_id=int(cuenta_id))
    if not incluir_inactivos:
        consulta = consulta.filter(
            or_(Inquilino.activo.is_(True), Inquilino.activo.is_(None))
        )
    consulta = consulta.order_by(Inquilino.id.desc())
    if pagina is not None or por_pagina is not None:
        from app.utils.validaciones import paginar_consulta

        items, meta = paginar_consulta(consulta, int(pagina or 1), int(por_pagina or 50))
        return {"items": items, "meta": meta}
    return consulta.all()


def obtener_inquilino_por_id(inquilino_id: int, cuenta_id: int | None = None) -> Inquilino:
    """Obtiene un inquilino por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id se rechaza (fail-closed multi-tenant).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    inquilino = Inquilino.query.filter_by(
        id=inquilino_id, cuenta_id=int(cuenta_id)
    ).first()
    if inquilino is None:
        raise ValueError(f"Inquilino con id {inquilino_id} no encontrado.")
    return inquilino


def crear_inquilino(datos: dict, cuenta_id: int | None = None) -> Inquilino:
    """Crea un inquilino validando DNI único dentro de su cuenta."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del inquilino deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    normalizados = _validar_datos(datos, es_actualizacion=False)
    _exigir_dni_unico(normalizados["dni"], cuenta_id=cuenta_resuelta)
    inquilino = Inquilino(cuenta_id=cuenta_resuelta, **normalizados)
    try:
        db.session.add(inquilino)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al crear inquilino: %s", exc.orig)
        raise ConflictoError("No se pudo crear el inquilino por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return inquilino


def actualizar_inquilino(inquilino_id: int, datos: dict, cuenta_id: int | None = None) -> Inquilino:
    """Actualiza parcialmente un inquilino validando DNI único en su cuenta."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del inquilino deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    inquilino = obtener_inquilino_por_id(inquilino_id, cuenta_id=cuenta_id)
    normalizados = _validar_datos(datos, es_actualizacion=True)
    if not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")
    if "dni" in normalizados and normalizados["dni"] != inquilino.dni:
        _exigir_dni_unico(
            normalizados["dni"],
            excluir_id=inquilino.id,
            cuenta_id=inquilino.cuenta_id,
        )
    for campo, valor in normalizados.items():
        setattr(inquilino, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al actualizar inquilino %s: %s", inquilino_id, exc.orig)
        raise ConflictoError("No se pudo actualizar el inquilino por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return inquilino


def eliminar_inquilino(inquilino_id: int, cuenta_id: int | None = None) -> dict:
    """Da de baja un inquilino eliminando en cascada sus contratos vacíos.

    Los contratos no activos SIN pagos se eliminan junto al inquilino
    (liberando cada propiedad a 'disponible'). Se bloquea con mensaje
    claro si tiene un contrato activo o si algún contrato tiene pagos
    registrados (integridad contable). Retorna {"eliminado": True,
    "contratos_eliminados": [...ids]}. Con cuenta_id, el inquilino y sus
    contratos deben pertenecer a esa cuenta (404 multi-tenant).

    Operación atómica única: borrado de contratos, liberación de
    propiedades y borrado del inquilino confirman en un solo commit;
    ante cualquier falla intermedia se revierte todo. Los adjuntos
    huérfanos se retiran del disco post-commit en best effort.
    """
    from app.models.pago import Pago
    from app.models.propiedad import Propiedad

    inquilino = obtener_inquilino_por_id(inquilino_id, cuenta_id=cuenta_id)
    cuenta_filtro = cuenta_id if cuenta_id is not None else getattr(inquilino, "cuenta_id", None)
    consulta_contratos = Contrato.query.filter_by(inquilino_id=inquilino.id)
    if cuenta_filtro is not None:
        consulta_contratos = consulta_contratos.filter_by(cuenta_id=int(cuenta_filtro))
    activo = consulta_contratos.filter_by(estado="activo").first()
    if activo is not None:
        raise ValueError(
            "No se puede dar de baja: el inquilino tiene un contrato activo."
        )
    contratos = (
        consulta_contratos
        .order_by(Contrato.id.asc())
        .all()
    )
    con_pagos = [
        contrato
        for contrato in contratos
        if Pago.query.filter_by(contrato_id=contrato.id).first() is not None
    ]
    if con_pagos:
        ids = ", ".join(f"#{contrato.id}" for contrato in con_pagos)
        raise ValueError(
            f"No se puede eliminar: el inquilino tiene contratos con pagos "
            f"registrados ({ids}). Solo pueden eliminarse contratos sin pagos; podés archivarlo en su lugar."
        )
    adjuntos_huerfanos = [
        contrato.archivo_adjunto for contrato in contratos
        if contrato.archivo_adjunto
    ]
    propiedades_tocadas = {(contrato.propiedad_id, getattr(contrato, "cuenta_id", cuenta_filtro)) for contrato in contratos}
    eliminados = [contrato.id for contrato in contratos]
    try:
        from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago

        with db.session.begin_nested():
            if eliminados:
                EnlaceCobroMercadoPago.query.filter(
                    EnlaceCobroMercadoPago.contrato_id.in_(eliminados)
                ).delete(synchronize_session=False)
            for contrato in contratos:
                db.session.delete(contrato)
            db.session.flush()
            for propiedad_id, cuenta_contrato in propiedades_tocadas:
                consulta_otro = Contrato.query.filter_by(
                    propiedad_id=propiedad_id, estado="activo"
                )
                if cuenta_contrato is not None:
                    consulta_otro = consulta_otro.filter_by(cuenta_id=int(cuenta_contrato))
                if consulta_otro.first() is None:
                    propiedad = db.session.get(Propiedad, propiedad_id)
                    if propiedad is not None and propiedad.estado == "alquilada":
                        propiedad.estado = "disponible"
            db.session.delete(inquilino)
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al eliminar inquilino %s: %s", inquilino_id, exc.orig)
        raise ConflictoError("No se pudo eliminar el inquilino por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    if adjuntos_huerfanos:
        from app.services.contrato_service import _retirar_adjunto_previo

        for adjunto in adjuntos_huerfanos:
            try:
                _retirar_adjunto_previo(adjunto, None)
            except Exception:
                pass
    return {"eliminado": True, "contratos_eliminados": eliminados}


def archivar_inquilino(
    inquilino_id: int,
    cuenta_id: int | None = None,
    usuario_id: int | None = None,
) -> Inquilino:
    """Baja lógica de inquilino: bloquea si tiene contrato activo; admite historial."""
    inquilino = obtener_inquilino_por_id(inquilino_id, cuenta_id=cuenta_id)
    if inquilino.activo is False:
        raise ValueError("El inquilino ya se encuentra archivado.")
    activo = Contrato.query.filter_by(
        inquilino_id=inquilino.id,
        cuenta_id=inquilino.cuenta_id,
        estado="activo",
    ).first()
    if activo is not None:
        raise ValueError(
            "No se puede archivar: el inquilino tiene un contrato activo."
        )
    inquilino.activo = False
    inquilino.archivado_en = ahora_utc_naive()
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(inquilino.cuenta_id),
            entidad="inquilino",
            entidad_id=inquilino.id,
            accion="ARCHIVAR",
            usuario_id=usuario_id,
            detalle={"nombre": f"{inquilino.nombre} {inquilino.apellido}", "dni": inquilino.dni},
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return inquilino


def reactivar_inquilino(
    inquilino_id: int,
    cuenta_id: int | None = None,
    usuario_id: int | None = None,
) -> Inquilino:
    """Reactiva un inquilino previamente archivado."""
    inquilino = obtener_inquilino_por_id(inquilino_id, cuenta_id=cuenta_id)
    if inquilino.activo is not False:
        return inquilino
    inquilino.activo = True
    inquilino.archivado_en = None
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(inquilino.cuenta_id),
            entidad="inquilino",
            entidad_id=inquilino.id,
            accion="REACTIVAR",
            usuario_id=usuario_id,
            detalle={"nombre": f"{inquilino.nombre} {inquilino.apellido}", "dni": inquilino.dni},
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return inquilino


def asegurar_esquema_inquilinos() -> None:
    """Migración defensiva: agrega columnas de archivado lógico si faltan."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    if "inquilinos" not in inspector.get_table_names():
        return
    existentes = [c["name"] for c in inspector.get_columns("inquilinos")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "activo": "ADD COLUMN activo BOOLEAN DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN activo TINYINT(1) NOT NULL DEFAULT 1",
        "archivado_en": "ADD COLUMN archivado_en DATETIME"
        if es_sqlite
        else "ADD COLUMN archivado_en DATETIME NULL",
        "actualizado_en": "ADD COLUMN actualizado_en DATETIME"
        if es_sqlite
        else "ADD COLUMN actualizado_en DATETIME NULL",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE inquilinos {clausula}"))
    db.session.commit()
