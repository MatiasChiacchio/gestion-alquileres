"""Servicio de dominio para Contratos.

Creación transaccional: alquilar una propiedad crea el contrato en
estado 'activo' y cambia la propiedad a 'alquilada' en la misma
transacción. Finalizar o rescindir libera la propiedad a 'disponible'.
Única capa con commit() y rollback().
"""
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation
import logging
import mimetypes
import os
import uuid
from pathlib import Path

from flask import current_app, has_app_context
from sqlalchemy.exc import IntegrityError
from werkzeug.utils import secure_filename

from app import db
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad

logger = logging.getLogger(__name__)

ESTADOS_CONTRATO = ("activo", "finalizado", "rescindido")
DIA_PAGO_POR_DEFECTO = 10
_FORMATO_FECHA = "YYYY-MM-DD"
# Copia digitalizada del contrato físico: extensiones y tope de 10 MB.
EXTENSIONES_ADJUNTO_PERMITIDAS = frozenset({".pdf", ".png", ".jpg", ".jpeg", ".webp"})
TAMANO_MAXIMO_ADJUNTO = 10 * 1024 * 1024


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


def _validar_dia_pago(valor) -> int:
    """Valida el día límite de pago mensual (1-31, 10 por defecto)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return DIA_PAGO_POR_DEFECTO
    try:
        dia = int(valor)
    except (TypeError, ValueError):
        raise ValueError("El día de pago debe ser un entero entre 1 y 31.")
    if dia < 1 or dia > 31:
        raise ValueError("El día de pago debe estar entre 1 y 31.")
    return dia


def _validar_porcentaje_mora(valor) -> Decimal:
    """Valida el % diario de mora (0-100, 0.00 por defecto) sin usar float."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return Decimal("0.00")
    try:
        porcentaje = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El porcentaje de mora diaria debe ser un número válido.")
    if porcentaje < Decimal("0.00") or porcentaje > Decimal("100.00"):
        raise ValueError("El porcentaje de mora diaria debe estar entre 0 y 100.")
    return porcentaje


def _validar_deposito_monto(valor) -> Decimal | None:
    """Valida el depósito en garantía: ausente/vacío -> None (no exigible).

    Un monto presente debe ser Decimal(12, 2) mayor a cero; el contrato
    nace entonces con deposito_estado 'PENDIENTE'.
    """
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    try:
        monto = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto del depósito debe ser un número válido con hasta 2 decimales.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto del depósito debe ser mayor a cero.")
    return monto


def _resolver_cuenta_creacion(cuenta_id) -> int:
    """Cuenta para altas: explícita, g.cuenta_id o 1 por defecto."""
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
    return 1


def _exigir_cuenta_existente(cuenta_id: int) -> None:
    """Lanza ValueError si la cuenta propietaria no existe."""
    from app.models.cuenta import Cuenta

    if db.session.get(Cuenta, int(cuenta_id)) is None:
        raise ValueError(f"Cuenta con id {cuenta_id} no encontrada.")


def listar_contratos(
    estado: str | None = None,
    propiedad_id: int | None = None,
    inquilino_id: int | None = None,
    cuenta_id: int | None = None,
) -> list[Contrato]:
    """Lista contratos con filtros opcionales por estado, propiedad, inquilino y cuenta."""
    consulta = Contrato.query
    if cuenta_id is not None:
        consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    if estado is not None:
        if estado not in ESTADOS_CONTRATO:
            raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_CONTRATO)}.")
        consulta = consulta.filter_by(estado=estado)
    if propiedad_id is not None:
        consulta = consulta.filter_by(propiedad_id=propiedad_id)
    if inquilino_id is not None:
        consulta = consulta.filter_by(inquilino_id=inquilino_id)
    return consulta.order_by(Contrato.id.desc()).all()


def obtener_contrato_por_id(contrato_id: int, cuenta_id: int | None = None) -> Contrato:
    """Obtiene un contrato por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    """
    if cuenta_id is None:
        contrato = db.session.get(Contrato, contrato_id)
    else:
        contrato = Contrato.query.filter_by(
            id=contrato_id, cuenta_id=int(cuenta_id)
        ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    return contrato


def crear_contrato(
    propiedad_id: int,
    inquilino_id: int,
    fecha_inicio,
    fecha_fin,
    monto_mensual,
    dia_pago=None,
    porcentaje_mora_diaria=None,
    cuenta_id: int | None = None,
    deposito_monto=None,
) -> Contrato:
    """Crea un contrato activo y marca la propiedad como alquilada (atómico).

    Con `deposito_monto` mayor a cero pacta el depósito en garantía
    (deposito_estado inicial 'PENDIENTE'); ausente deja el depósito
    no exigible (monto y estado en None, neutral para listados y saldos).
    """
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    propiedad = Propiedad.query.filter_by(
        id=propiedad_id, cuenta_id=cuenta_resuelta
    ).first()
    if propiedad is None:
        raise ValueError(f"Propiedad con id {propiedad_id} no encontrada.")
    inquilino = Inquilino.query.filter_by(
        id=inquilino_id, cuenta_id=cuenta_resuelta
    ).first()
    if inquilino is None:
        raise ValueError(f"Inquilino con id {inquilino_id} no encontrado.")
    if propiedad.estado != "disponible":
        raise ValueError(
            f"La propiedad {propiedad_id} no está disponible (estado actual: {propiedad.estado})."
        )
    existente = Contrato.query.filter_by(
        propiedad_id=propiedad_id, estado="activo", cuenta_id=cuenta_resuelta
    ).first()
    if existente is not None:
        raise ValueError(
            f"La propiedad {propiedad_id} ya tiene un contrato activo (id {existente.id})."
        )

    inicio = _convertir_fecha(fecha_inicio, "La fecha de inicio")
    fin = _convertir_fecha(fecha_fin, "La fecha de fin")
    if inicio >= fin:
        raise ValueError("La fecha de inicio debe ser anterior a la fecha de fin.")
    monto = _convertir_monto(monto_mensual)
    deposito = _validar_deposito_monto(deposito_monto)

    contrato = Contrato(
        cuenta_id=cuenta_resuelta,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=inicio,
        fecha_fin=fin,
        monto_mensual=monto,
        dia_pago=_validar_dia_pago(dia_pago),
        porcentaje_mora_diaria=_validar_porcentaje_mora(porcentaje_mora_diaria),
        estado="activo",
        deposito_monto=deposito,
        deposito_estado="PENDIENTE" if deposito is not None else None,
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


def _normalizar_motivo_rescision(valor):
    """Normaliza el motivo de rescisión: opcional, texto de hasta 255 (vacío -> None)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    if not isinstance(valor, str):
        raise ValueError("El motivo de rescisión debe ser texto.")
    motivo = valor.strip()
    if len(motivo) > 255:
        raise ValueError("El motivo de rescisión no puede superar 255 caracteres.")
    return motivo


def _liberar_propiedad(
    contrato: Contrato,
    nuevo_estado: str,
    fecha_rescision=None,
    motivo_rescision=None,
) -> Contrato:
    """Cambia el estado del contrato y libera su propiedad (atómico).

    En rescisión registra fecha (hoy por defecto) y motivo opcional como
    trazabilidad; la propiedad asociada siempre vuelve a 'disponible'.
    """
    if contrato.estado != "activo":
        raise ValueError(
            f"Solo se puede cambiar un contrato activo (estado actual: {contrato.estado})."
        )
    if nuevo_estado not in ("finalizado", "rescindido"):
        raise ValueError("El nuevo estado debe ser 'finalizado' o 'rescindido'.")
    if nuevo_estado == "rescindido":
        contrato.fecha_rescision = (
            _convertir_fecha(fecha_rescision, "La fecha de rescisión")
            if fecha_rescision is not None
            and not (isinstance(fecha_rescision, str) and not fecha_rescision.strip())
            else date.today()
        )
        contrato.motivo_rescision = _normalizar_motivo_rescision(motivo_rescision)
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


def finalizar_contrato(contrato_id: int, cuenta_id: int | None = None) -> Contrato:
    """Finaliza un contrato activo y libera la propiedad a 'disponible'."""
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    return _liberar_propiedad(contrato, "finalizado")


def rescindir_contrato(
    contrato_id: int, fecha_rescision=None, motivo_rescision=None, cuenta_id: int | None = None
) -> Contrato:
    """Rescinde un contrato activo registrando fecha/motivo y liberando la propiedad."""
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    return _liberar_propiedad(
        contrato, "rescindido", fecha_rescision, motivo_rescision
    )


def actualizar_estado_contrato(
    contrato_id: int, nuevo_estado: str, fecha_rescision=None, motivo_rescision=None, cuenta_id: int | None = None
) -> Contrato:
    """Actualiza activo -> finalizado/rescindido liberando propiedad (atómico)."""
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    if not isinstance(nuevo_estado, str) or not nuevo_estado.strip():
        raise ValueError("El estado es obligatorio ('finalizado' o 'rescindido').")
    normalizado = nuevo_estado.strip().lower()
    if normalizado not in ("finalizado", "rescindido"):
        raise ValueError("Estado inválido. Permitidos: finalizado, rescindido.")
    return _liberar_propiedad(contrato, normalizado, fecha_rescision, motivo_rescision)


def eliminar_contrato(contrato_id: int, cuenta_id: int | None = None) -> None:
    """Elimina un contrato no activo sin pagos; libera la propiedad (atómico)."""
    from app.models.pago import Pago

    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    if contrato.estado == "activo":
        raise ValueError(
            "No se puede eliminar un contrato activo. Finalícelo o rescándalo primero."
        )
    pago_asociado = Pago.query.filter_by(contrato_id=contrato.id).first()
    if pago_asociado is not None:
        raise ValueError(
            "No se puede eliminar: el contrato tiene pagos asociados en el historial."
        )
    propiedad_id = contrato.propiedad_id
    cuenta_contrato = getattr(contrato, "cuenta_id", cuenta_id)
    adjunto_previo = contrato.archivo_adjunto
    try:
        db.session.delete(contrato)
        db.session.flush()
        consulta_otro = Contrato.query.filter_by(
            propiedad_id=propiedad_id, estado="activo"
        )
        if cuenta_contrato is not None:
            consulta_otro = consulta_otro.filter_by(cuenta_id=int(cuenta_contrato))
        otro_activo = consulta_otro.first()
        if otro_activo is None:
            propiedad = db.session.get(Propiedad, propiedad_id)
            if propiedad is not None and propiedad.estado != "disponible":
                propiedad.estado = "disponible"
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar el contrato: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    # El borrado es solo sin pagos; el adjunto huérfano se elimina del disco
    # en _best effort_ (nunca rompe la transacción ya confirmada).
    if adjunto_previo:
        _eliminar_archivo_adjunto(adjunto_previo)


def obtener_directorio_adjuntos() -> Path:
    """Retorna backend/uploads/contratos/ creándolo si no existe.

    Acepta override vía config CARPETA_ADJUNTOS (los tests aíslan el
    disco con un directorio temporal). Única base autorizada para los
    adjuntos: jamás se escribe fuera de este directorio.
    """
    configurado = None
    if has_app_context():
        try:
            configurado = current_app.config.get("CARPETA_ADJUNTOS")
        except Exception:
            configurado = None
    base = (
        Path(configurado)
        if configurado
        else Path(__file__).resolve().parent.parent.parent / "uploads" / "contratos"
    )
    base.mkdir(parents=True, exist_ok=True)
    return base


def tipo_mime_adjunto(nombre: str) -> str:
    """Adivina el mimetype por extensión para la previsualización inline."""
    tipo, _ = mimetypes.guess_type(nombre or "")
    return tipo or "application/octet-stream"


def _eliminar_archivo_adjunto(nombre: str) -> None:
    """Borra un adjunto del disco en _best effort_ (nunca propaga errores).

    Solo opera dentro del directorio autorizado; `Path(nombre).name`
    neutraliza cualquier componente de ruta persistido.
    """
    if not nombre:
        return
    try:
        (obtener_directorio_adjuntos() / Path(str(nombre)).name).unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("No se pudo eliminar el adjunto previo '%s': %s", nombre, exc)


def _validar_archivo_adjunto(archivo) -> str:
    """Valida el upload y retorna la extensión normalizada.

    Exige campo presente con nombre, extensión .pdf/.png/.jpg/.jpeg/.webp
    (insensible a mayúsculas) y tamaño entre 1 byte y 10 MB. Deja el
    stream rebobinado para su guardado posterior.
    """
    if archivo is None or not getattr(archivo, "filename", ""):
        raise ValueError("Debe adjuntar un archivo en el campo 'archivo'.")
    extension = os.path.splitext(secure_filename(archivo.filename))[1].lower()
    if not extension or extension not in EXTENSIONES_ADJUNTO_PERMITIDAS:
        raise ValueError(
            "Extensión no permitida. Permitidas: .pdf, .png, .jpg, .jpeg, .webp."
        )
    try:
        archivo.seek(0, os.SEEK_END)
        tamano = archivo.tell()
        archivo.seek(0)
    except Exception:
        raise ValueError("No se pudo leer el archivo adjunto.")
    if tamano is None or tamano <= 0:
        raise ValueError("El archivo adjunto está vacío.")
    if tamano > TAMANO_MAXIMO_ADJUNTO:
        raise ValueError("El archivo supera el tamaño máximo de 10 MB.")
    return extension


def guardar_adjunto_contrato(contrato_id: int, archivo, cuenta_id: int | None = None) -> Contrato:
    """Guarda la copia digitalizada del contrato físico firmado.

    Nombre único `contrato_<id>_<uuid>.<ext>` (anti-colisión y sin path
    traversal: la extensión sale del nombre ya sanitizado). Reemplazar
    elimina físicamente el archivo previo. Retorna el contrato actualizado.
    """
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    extension = _validar_archivo_adjunto(archivo)
    directorio = obtener_directorio_adjuntos()
    nombre = f"contrato_{contrato.id}_{uuid.uuid4().hex}{extension}"
    destino = directorio / nombre
    try:
        archivo.save(str(destino))
    except Exception as exc:
        raise ValueError(f"No se pudo almacenar el archivo adjunto: {exc}")
    previo = contrato.archivo_adjunto
    contrato.archivo_adjunto = nombre
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        try:
            destino.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    if previo and previo != nombre:
        _eliminar_archivo_adjunto(previo)
    return contrato


def ruta_adjunto_contrato(contrato_id: int, cuenta_id: int | None = None) -> tuple:
    """Resuelve (directorio, nombre) del adjunto para servirlo inline.

    Lanza ValueError con "no encontrado" (mapea a 404) si el contrato no
    registra adjunto o el archivo falta en el disco del servidor.
    """
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    nombre = contrato.archivo_adjunto
    if not nombre:
        raise ValueError(f"Archivo adjunto del contrato {contrato_id} no encontrado.")
    ruta = obtener_directorio_adjuntos() / Path(str(nombre)).name
    if not ruta.is_file():
        raise ValueError(f"Archivo adjunto del contrato {contrato_id} no encontrado en el servidor.")
    return ruta.parent, ruta.name


def renovar_contrato(
    contrato_id: int,
    fecha_inicio,
    fecha_fin,
    monto_mensual,
    dia_pago=None,
    porcentaje_mora_diaria=None,
    cuenta_id: int | None = None,
) -> dict:
    """Finaliza el contrato activo y crea su renovación (atómico).

    El previo pasa a 'finalizado' sin liberar la propiedad; el nuevo hereda
    propiedad e inquilino y toma día de pago / mora nuevos o los vigentes.
    Retorna {"anterior": ..., "nuevo": ...}.
    """
    previo = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    if previo.estado != "activo":
        raise ValueError(
            f"Solo se puede renovar un contrato activo (estado actual: {previo.estado})."
        )
    inicio = _convertir_fecha(fecha_inicio, "La fecha de inicio")
    fin = _convertir_fecha(fecha_fin, "La fecha de fin")
    if inicio >= fin:
        raise ValueError("La fecha de inicio debe ser anterior a la fecha de fin.")
    monto = _convertir_monto(monto_mensual)
    dia = _validar_dia_pago(
        previo.dia_pago if dia_pago is None or dia_pago == "" else dia_pago
    )
    porcentaje = _validar_porcentaje_mora(
        previo.porcentaje_mora_diaria
        if porcentaje_mora_diaria is None or porcentaje_mora_diaria == ""
        else porcentaje_mora_diaria
    )
    nuevo = Contrato(
        cuenta_id=previo.cuenta_id,
        propiedad_id=previo.propiedad_id,
        inquilino_id=previo.inquilino_id,
        fecha_inicio=inicio,
        fecha_fin=fin,
        monto_mensual=monto,
        dia_pago=dia,
        porcentaje_mora_diaria=porcentaje,
        estado="activo",
    )
    try:
        previo.estado = "finalizado"
        db.session.add(nuevo)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo renovar el contrato: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return {"anterior": previo, "nuevo": nuevo}


def asegurar_esquema_contratos() -> None:
    """Migración defensiva: agrega día de pago, mora, aviso, rescisión,
    cuenta, depósito en garantía y adjunto digitalizado si faltan."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    existentes = [c["name"] for c in inspector.get_columns("contratos")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "dia_pago": "ADD COLUMN dia_pago SMALLINT DEFAULT 10"
        if es_sqlite
        else "ADD COLUMN dia_pago SMALLINT NOT NULL DEFAULT 10",
        "porcentaje_mora_diaria": "ADD COLUMN porcentaje_mora_diaria NUMERIC(5, 2) DEFAULT 0"
        if es_sqlite
        else "ADD COLUMN porcentaje_mora_diaria DECIMAL(5, 2) NOT NULL DEFAULT 0.00",
        "notificado_vencimiento_30d": "ADD COLUMN notificado_vencimiento_30d BOOLEAN DEFAULT 0"
        if es_sqlite
        else "ADD COLUMN notificado_vencimiento_30d TINYINT(1) NOT NULL DEFAULT 0",
        "fecha_rescision": "ADD COLUMN fecha_rescision DATE"
        if es_sqlite
        else "ADD COLUMN fecha_rescision DATE NULL",
        "motivo_rescision": "ADD COLUMN motivo_rescision VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN motivo_rescision VARCHAR(255) NULL",
        "cuenta_id": "ADD COLUMN cuenta_id INTEGER DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN cuenta_id INT NOT NULL DEFAULT 1",
        "deposito_monto": "ADD COLUMN deposito_monto NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN deposito_monto DECIMAL(12, 2) NULL",
        "deposito_estado": "ADD COLUMN deposito_estado VARCHAR(20)"
        if es_sqlite
        else "ADD COLUMN deposito_estado VARCHAR(20) NULL",
        "archivo_adjunto": "ADD COLUMN archivo_adjunto VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN archivo_adjunto VARCHAR(255) NULL",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE contratos {clausula}"))
    db.session.commit()
    try:
        db.session.execute(text("UPDATE contratos SET cuenta_id = 1 WHERE cuenta_id IS NULL"))
        db.session.commit()
    except Exception:
        db.session.rollback()


def procesar_vencimientos_contratos(dias_anticipacion: int = 30, cuenta_id: int | None = None) -> dict:
    """Notifica en lote los contratos activos que vencen dentro del plazo.

    Criterio: estado 'activo', flag de aviso en False, inquilino con email
    válido y fecha_fin entre hoy y hoy + días de anticipación. Cada envío
    fallido se loguea y se continúa con el resto; solo los envíos exitosos
    marcan el flag (idempotencia: jamás se reenvía a un contrato marcado).
    Sin API key de Resend o con fallos de la API, el error se registra en
    el log y se cuenta en "errores" sin interrumpir el lote ni propagar un 500.
    Retorna {"encontrados": X, "enviados": Y, "errores": Z, "notificados": [...ids]}.
    """
    from app.services import email_service

    try:
        anticipacion = int(dias_anticipacion)
    except (TypeError, ValueError):
        raise ValueError("Los días de anticipación deben ser un entero entre 1 y 365.")
    if anticipacion < 1 or anticipacion > 365:
        raise ValueError("Los días de anticipación deben ser un entero entre 1 y 365.")

    hoy = date.today()
    limite = hoy + timedelta(days=anticipacion)
    consulta = Contrato.query.filter(
        Contrato.estado == "activo",
        Contrato.notificado_vencimiento_30d.is_(False),
        Contrato.fecha_fin >= hoy,
        Contrato.fecha_fin <= limite,
    )
    if cuenta_id is not None:
        consulta = consulta.filter(Contrato.cuenta_id == int(cuenta_id))
    candidatos = consulta.order_by(Contrato.fecha_fin.asc()).all()
    encontrados = 0
    enviados = 0
    errores = 0
    notificados = []
    for contrato in candidatos:
        if not email_service.email_valido(
            (contrato.inquilino.email if contrato.inquilino is not None else "")
        ):
            continue
        encontrados += 1
        try:
            email_service.enviar_aviso_vencimiento_contrato(contrato)
        except Exception as exc:
            errores += 1
            logger.warning(
                "Aviso de vencimiento fallido (contrato %s): %s", contrato.id, exc
            )
            continue
        try:
            contrato.notificado_vencimiento_30d = True
            db.session.commit()
        except Exception as exc:
            db.session.rollback()
            errores += 1
            logger.warning(
                "No se pudo marcar el aviso (contrato %s): %s", contrato.id, exc
            )
            continue
        enviados += 1
        notificados.append(contrato.id)
    return {
        "encontrados": encontrados,
        "enviados": enviados,
        "errores": errores,
        "notificados": notificados,
    }
