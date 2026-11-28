"""Servicio de dominio para Contratos.

Creación transaccional: alquilar una propiedad crea el contrato en
estado 'activo' y cambia la propiedad a 'alquilada' en la misma
transacción. Finalizar o rescindir libera la propiedad a 'disponible'.
Única capa con commit() y rollback().
"""
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
import io
import logging
import mimetypes
import os
import re
import uuid
from pathlib import Path
from urllib.parse import urlparse

import requests
from flask import current_app, has_app_context
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload
from werkzeug.utils import secure_filename

try:
    import cloudinary
    import cloudinary.uploader
except ImportError:  # SDK opcional: sin él todo opera en disco local.
    cloudinary = None

from app import db
from app.models.contrato import Contrato
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.services import secuencia_service
from app.utils.errores import ConflictoError, NoEncontradoError, ValidacionError
from app.utils.fechas import hoy_local
from app.utils.validaciones import (
    bloquear_para_escritura,
    convertir_decimal,
    convertir_fecha,
    exigir_cuenta_existente,
    paginar_consulta,
    resolver_cuenta_creacion,
)

logger = logging.getLogger(__name__)

ESTADOS_CONTRATO = ("activo", "finalizado", "rescindido")
DIA_PAGO_POR_DEFECTO = 10
_FORMATO_FECHA = "YYYY-MM-DD"
# Copia digitalizada del contrato físico: extensiones y tope de 10 MB.
EXTENSIONES_ADJUNTO_PERMITIDAS = frozenset({".pdf", ".png", ".jpg", ".jpeg", ".webp"})
TAMANO_MAXIMO_ADJUNTO = 10 * 1024 * 1024
# Nube: carpeta destino y tope de seguridad al proxear descargas.
CARPETA_CLOUDINARY_CONTRATOS = "gestion_alquileres/contratos"
TAMANO_MAXIMO_DESCARGA_REMOTA = 25 * 1024 * 1024


def _convertir_monto(valor) -> Decimal:
    """Convierte un monto a Decimal(12, 2) finito sin usar float."""
    return convertir_decimal(
        valor,
        "El monto mensual",
        mensaje_obligatorio="El monto mensual es obligatorio.",
        mensaje_invalido="El monto mensual debe ser un número válido con hasta 2 decimales.",
        mensaje_rango="El monto mensual debe ser mayor a cero.",
    )


def _convertir_fecha(valor, nombre_campo: str) -> date:
    """Acepta date o cadena YYYY-MM-DD y retorna date."""
    return convertir_fecha(valor, nombre_campo)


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


TIPOS_AJUSTE_CONTRATO = ("IPC",)
FRECUENCIA_AJUSTE_POR_DEFECTO = 3


def _validar_tipo_ajuste(valor) -> str:
    """Valida el índice de actualización del canon ('IPC' por defecto)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return "IPC"
    if not isinstance(valor, str):
        raise ValueError("El tipo de ajuste debe ser texto.")
    normalizado = valor.strip().upper()
    if normalizado not in TIPOS_AJUSTE_CONTRATO:
        raise ValueError(f"Tipo de ajuste inválido. Permitidos: {', '.join(TIPOS_AJUSTE_CONTRATO)}.")
    return normalizado


def _validar_frecuencia_ajuste(valor) -> int:
    """Valida los meses entre ajustes (1-12, 3 por defecto trimestral)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return FRECUENCIA_AJUSTE_POR_DEFECTO
    try:
        frecuencia = int(valor)
    except (TypeError, ValueError):
        raise ValueError("La frecuencia de ajuste debe ser un entero entre 1 y 12.")
    if frecuencia < 1 or frecuencia > 12:
        raise ValueError("La frecuencia de ajuste debe estar entre 1 y 12 meses.")
    return frecuencia


def _validar_fecha_ultimo_ajuste(valor):
    """Valida la fecha del último ajuste aplicado (None = nunca ajustado)."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    return _convertir_fecha(valor, "La fecha del último ajuste")


def _validar_porcentaje_mora(valor) -> Decimal:
    """Valida el % **diario** de mora (0-100, 0.00 por defecto).

    El porcentaje es punitorio por cada día de atraso y admite decimales con
    2 posiciones (ej. ``0.1`` o ``0.05``). Se acepta coma o punto como
    separador decimal y nunca se usan tipos flotantes.
    """
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return Decimal("0.00")
    try:
        bruto = Decimal(str(valor).strip().replace(",", "."))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El porcentaje de mora diaria debe ser un número válido con hasta 2 decimales.")
    if not bruto.is_finite():
        raise ValueError("El porcentaje de mora diaria debe ser un número válido con hasta 2 decimales.")
    porcentaje = bruto.quantize(Decimal("0.01"))
    if porcentaje != bruto:
        raise ValueError("El porcentaje de mora diaria admite como máximo 2 decimales.")
    if porcentaje < Decimal("0.00") or porcentaje > Decimal("100.00"):
        raise ValueError("El porcentaje de mora diaria debe estar entre 0 y 100.")
    return porcentaje


def _validar_deposito_monto(valor) -> Decimal | None:
    """Valida el depósito en garantía: ausente/vacío -> None (no exigible)."""
    return convertir_decimal(
        valor,
        "El monto del depósito",
        obligatorio=False,
        permitir_cero=False,
        mensaje_invalido="El monto del depósito debe ser un número válido con hasta 2 decimales.",
        mensaje_rango="El monto del depósito debe ser mayor a cero.",
    )


_resolver_cuenta_creacion = resolver_cuenta_creacion
_exigir_cuenta_existente = exigir_cuenta_existente


def listar_contratos(
    estado: str | None = None,
    propiedad_id: int | None = None,
    inquilino_id: int | None = None,
    cuenta_id: int | None = None,
    pagina: int | None = None,
    por_pagina: int | None = None,
):
    """Lista contratos con filtros opcionales y paginación retrocompatible."""
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    consulta = Contrato.query.filter_by(cuenta_id=int(cuenta_id))
    if estado is not None:
        if estado not in ESTADOS_CONTRATO:
            raise ValidacionError(
                f"Estado inválido. Permitidos: {', '.join(ESTADOS_CONTRATO)}."
            )
        consulta = consulta.filter_by(estado=estado)
    if propiedad_id is not None:
        consulta = consulta.filter_by(propiedad_id=propiedad_id)
    if inquilino_id is not None:
        consulta = consulta.filter_by(inquilino_id=inquilino_id)
    consulta = consulta.order_by(Contrato.id.desc()).options(
        joinedload(Contrato.propiedad)
    )
    if pagina is not None or por_pagina is not None:
        items, meta = paginar_consulta(consulta, int(pagina or 1), int(por_pagina or 50))
        return {"items": items, "meta": meta}
    return consulta.all()


def obtener_contrato_por_id(contrato_id: int, cuenta_id: int | None = None) -> Contrato:
    """Obtiene un contrato por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id se rechaza (fail-closed multi-tenant).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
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
    tipo_ajuste=None,
    frecuencia_ajuste_meses=None,
    fecha_ultimo_ajuste=None,
) -> Contrato:
    """Crea un contrato activo y marca la propiedad como alquilada (atómico).

    Con `deposito_monto` mayor a cero pacta el depósito en garantía
    (deposito_estado inicial 'PENDIENTE'); ausente deja el depósito
    no exigible (monto y estado en None, neutral para listados y saldos).
    Alta y cambio de estado de la propiedad confirman en un único commit.
    """
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    propiedad = bloquear_para_escritura(
        Propiedad.query.filter_by(id=propiedad_id, cuenta_id=cuenta_resuelta)
    ).first()
    if propiedad is None:
        raise NoEncontradoError(f"Propiedad con id {propiedad_id} no encontrada.")
    if propiedad.activo is False:
        raise ValueError("La propiedad seleccionada está archivada. Reactívela antes de crear un contrato.")
    inquilino = Inquilino.query.filter_by(
        id=inquilino_id, cuenta_id=cuenta_resuelta
    ).first()
    if inquilino is None:
        raise ValueError(f"Inquilino con id {inquilino_id} no encontrado.")
    if inquilino.activo is False:
        raise ValueError("El inquilino seleccionado está archivado. Reactívelo antes de crear un contrato.")
    if propiedad.estado != "disponible":
        raise ConflictoError(
            f"La propiedad {propiedad_id} no está disponible (estado actual: {propiedad.estado})."
        )
    existente = Contrato.query.filter_by(
        propiedad_id=propiedad_id, estado="activo", cuenta_id=cuenta_resuelta
    ).first()
    if existente is not None:
        raise ConflictoError(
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
        tipo_ajuste=_validar_tipo_ajuste(tipo_ajuste),
        frecuencia_ajuste_meses=_validar_frecuencia_ajuste(frecuencia_ajuste_meses),
        fecha_ultimo_ajuste=_validar_fecha_ultimo_ajuste(fecha_ultimo_ajuste),
    )
    try:
        with db.session.begin_nested():
            contrato.numero = secuencia_service.siguiente_numero(
                cuenta_resuelta, secuencia_service.ENTIDAD_CONTRATO
            )
            db.session.add(contrato)
            propiedad.estado = "alquilada"
            propiedad.motivo_mantenimiento = None
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al crear contrato: %s", exc.orig)
        raise ConflictoError("No se pudo crear el contrato por un conflicto de datos.")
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
    Ambas mutaciones ocurren en un único bloque transaccional: ante
    cualquier falla intermedia se revierte todo (rollback integral).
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
            else hoy_local()
        )
        contrato.motivo_rescision = _normalizar_motivo_rescision(motivo_rescision)
    try:
        from app.services import auditoria_service

        with db.session.begin_nested():
            contrato.estado = nuevo_estado
            if contrato.propiedad is not None:
                contrato.propiedad.estado = "disponible"
            else:
                propiedad = db.session.get(Propiedad, contrato.propiedad_id)
                if propiedad is not None:
                    propiedad.estado = "disponible"
            auditoria_service.registrar_evento(
                cuenta_id=int(contrato.cuenta_id),
                entidad="contrato",
                entidad_id=contrato.id,
                accion="RESCINDIR" if nuevo_estado == "rescindido" else "FINALIZAR",
                detalle={
                    "motivo": contrato.motivo_rescision,
                    "fecha_rescision": contrato.fecha_rescision.isoformat() if contrato.fecha_rescision else None,
                },
                confirmar=False,
            )
            db.session.flush()
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    # Aviso de liquidación al admin si quedó depósito en custodia: se
    # dispara tras el commit y jamás revierte la finalización/rescisión.
    _notificar_liquidacion_deposito(contrato)
    return contrato


def _notificar_liquidacion_deposito(contrato: Contrato) -> None:
    """Envía el aviso de depósito en custodia al admin (best effort).

    Solo actúa si el contrato quedó con dinero en garantía sin liquidar
    (total o parcial, no DEVUELTO/RETENIDO). Cualquier fallo (sin API
    key, sin email de admin, error de Resend) se loguea con warning sin
    propagar excepciones: la transacción ya está confirmada.
    """
    from app.services import email_service
    from app.services import pago_service

    try:
        if not pago_service.requiere_liquidacion_deposito(contrato):
            return
        email_service.enviar_aviso_liquidacion_deposito(contrato)
    except Exception as exc:
        logger.warning(
            "Aviso de liquidación de depósito omitido (contrato %s): %s",
            getattr(contrato, "id", "?"),
            exc,
        )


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
        from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago

        with db.session.begin_nested():
            EnlaceCobroMercadoPago.query.filter_by(contrato_id=contrato.id).delete(
                synchronize_session=False
            )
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
                if propiedad is not None and propiedad.estado == "alquilada":
                    propiedad.estado = "disponible"
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al eliminar contrato %s: %s", contrato_id, exc.orig)
        raise ConflictoError("No se pudo eliminar el contrato por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    # El borrado es solo sin pagos; el adjunto huérfano se retira del
    # disco o de la nube en _best effort_ (nunca rompe la transacción).
    if adjunto_previo:
        _retirar_adjunto_previo(adjunto_previo, None)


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


def _credenciales_cloudinary() -> dict | None:
    """Lee CLOUDINARY_* del entorno; None si falta alguna o no hay SDK.

    Sin credenciales el sistema opera en disco local sin fallar (tests
    en tmp_path y desarrollo sin nube). Se lee en cada uso para
    respetar cambios de entorno sin reiniciar.
    """
    if cloudinary is None:
        return None
    nombre = os.getenv("CLOUDINARY_CLOUD_NAME", "").strip()
    clave = os.getenv("CLOUDINARY_API_KEY", "").strip()
    secreto = os.getenv("CLOUDINARY_API_SECRET", "").strip()
    if not (nombre and clave and secreto):
        return None
    return {"cloud_name": nombre, "api_key": clave, "api_secret": secreto}


def cloudinary_habilitado() -> bool:
    """True si la nube es el destino de guardado (SDK + tres variables)."""
    return _credenciales_cloudinary() is not None


def es_adjunto_remoto(valor) -> bool:
    """Detecta adjuntos de Cloudinary por URL http(s) persistida."""
    texto = str(valor or "").strip().lower()
    return texto.startswith("http://") or texto.startswith("https://")


def _configurar_cloudinary() -> None:
    """Aplica las credenciales al SDK o lanza ValueError si no hay nube."""
    credenciales = _credenciales_cloudinary()
    if credenciales is None:
        raise ValueError("Cloudinary no está configurado en el entorno.")
    cloudinary.config(**credenciales, secure=True)


def _public_id_desde_url_cloudinary(url: str) -> str | None:
    """Extrae el public_id de una URL de delivery para su destroy.

    De `.../raw/upload/v1234/gestion_alquileres/contratos/nombre.pdf`
    retorna `gestion_alquileres/contratos/nombre`; None si no parsea.
    """
    try:
        ruta = str(url).split("?", 1)[0].split("/upload/", 1)[1]
    except IndexError:
        return None
    segmentos = [s for s in ruta.split("/") if s and not re.fullmatch(r"v\d+", s)]
    if not segmentos:
        return None
    segmentos[-1] = os.path.splitext(segmentos[-1])[0]
    public_id = "/".join(segmentos)
    return public_id or None


def _destruir_recurso_cloudinary(url: str) -> None:
    """Elimina un recurso previo de la nube en _best effort_.

    Nunca propaga errores: sin credenciales o con fallo de red solo
    advierte en el log para no romper el guardado ni el borrado.
    """
    public_id = _public_id_desde_url_cloudinary(url)
    if not public_id:
        logger.warning("Adjunto remoto sin public_id extraíble: %s", url)
        return
    try:
        _configurar_cloudinary()
        for tipo in ("image", "raw"):
            resultado = cloudinary.uploader.destroy(public_id, resource_type=tipo, invalidate=True)
            if isinstance(resultado, dict) and resultado.get("result") == "ok":
                break
    except Exception as exc:
        logger.warning("No se pudo destruir el recurso Cloudinary '%s': %s", public_id, exc)


def _subir_a_cloudinary(contenido: bytes, base: str) -> str:
    """Sube bytes a `gestion_alquileres/contratos/` y retorna la secure_url.

    `resource_type="auto"` cubre PDFs e imágenes con el mismo llamado.
    """
    _configurar_cloudinary()
    try:
        resultado = cloudinary.uploader.upload(
            io.BytesIO(contenido),
            resource_type="auto",
            folder=CARPETA_CLOUDINARY_CONTRATOS,
            public_id=base,
            overwrite=True,
            invalidate=True,
        )
    except Exception as exc:
        raise ValueError(f"No se pudo subir el adjunto a Cloudinary: {exc}")
    url = (resultado or {}).get("secure_url")
    if not url:
        raise ValueError("Cloudinary no devolvió la URL segura del adjunto.")
    return url


def _retirar_adjunto_previo(previo, actual) -> None:
    """Retira el adjunto reemplazado o huérfano según su origen.

    Remoto → destroy en la nube; local → borrado del disco. Best effort.
    """
    if not previo or previo == actual:
        return
    if es_adjunto_remoto(previo):
        _destruir_recurso_cloudinary(previo)
    else:
        _eliminar_archivo_adjunto(previo)


def descargar_adjunto_remoto(url: str, contrato_id: int) -> tuple:
    """Descarga el adjunto de Cloudinary para servirlo tras el JWT.

    Proxear (en vez de redirigir) mantiene la autorización y entrega al
    frontend el blob con su Content-Type. Valida esquema HTTPS y dominio
    Cloudinary (anti-SSRF) y aplica tope de 25 MB por seguridad.
    """
    destino = str(url or "").strip()
    analizada = urlparse(destino)
    host = (analizada.hostname or "").lower()
    if analizada.scheme != "https" or not (
        host == "res.cloudinary.com" or host.endswith(".cloudinary.com")
    ):
        logger.warning(
            "URL de adjunto remoto rechazada por seguridad | contrato=%s host=%s",
            contrato_id,
            host or "-",
        )
        raise ValueError("La URL del adjunto remoto no pertenece a un origen permitido.")
    try:
        respuesta = requests.get(destino, timeout=20, stream=True)
        respuesta.raise_for_status()
        partes, total = [], 0
        for trozo in respuesta.iter_content(chunk_size=65536):
            if not trozo:
                continue
            total += len(trozo)
            if total > TAMANO_MAXIMO_DESCARGA_REMOTA:
                raise ValueError("El adjunto remoto supera el máximo permitido.")
            partes.append(trozo)
        contenido = b"".join(partes)
    except ValueError:
        raise
    except Exception as exc:
        logger.warning("No se pudo descargar adjunto remoto del contrato %s: %s", contrato_id, exc)
        raise ValueError(f"No se pudo descargar el adjunto remoto del contrato {contrato_id}.")
    if not contenido:
        raise ValueError(f"Archivo adjunto del contrato {contrato_id} no encontrado.")
    tipo = respuesta.headers.get("Content-Type", "") or tipo_mime_adjunto(destino)
    return contenido, tipo


def _leer_contenido_adjunto(archivo) -> bytes:
    """Lee todo el contenido dejando el stream rebobinado si es posible."""
    leer = getattr(archivo, "read", None)
    if not callable(leer):
        raise ValueError("No se pudo leer el archivo adjunto.")
    try:
        try:
            archivo.seek(0)
        except Exception:
            pass
        contenido = leer()
    except Exception:
        raise ValueError("No se pudo leer el archivo adjunto.")
    if contenido is None:
        raise ValueError("No se pudo leer el archivo adjunto.")
    try:
        archivo.seek(0)
    except Exception:
        pass
    return bytes(contenido)


def _validar_archivo_adjunto(archivo, filename=None) -> tuple:
    """Valida el upload y retorna (extensión, contenido).

    Acepta FileStorage o stream binario con filename explícito; exige
    nombre presente, extensión .pdf/.png/.jpg/.jpeg/.webp (insensible a
    mayúsculas), firma binaria acorde (magic bytes) y tamaño entre
    1 byte y 10 MB.
    """
    if archivo is None:
        raise ValueError("Debe adjuntar un archivo en el campo 'archivo'.")
    nombre = filename if filename else getattr(archivo, "filename", "")
    if not nombre:
        raise ValueError("Debe adjuntar un archivo en el campo 'archivo'.")
    extension = os.path.splitext(secure_filename(nombre))[1].lower()
    if not extension or extension not in EXTENSIONES_ADJUNTO_PERMITIDAS:
        raise ValueError(
            "Extensión no permitida. Permitidas: .pdf, .png, .jpg, .jpeg, .webp."
        )
    contenido = _leer_contenido_adjunto(archivo)
    if not contenido:
        raise ValueError("El archivo adjunto está vacío.")
    if len(contenido) > TAMANO_MAXIMO_ADJUNTO:
        raise ValueError("El archivo supera el tamaño máximo de 10 MB.")
    _exigir_firma_adjunto(extension, contenido)
    return extension, contenido


def _exigir_firma_adjunto(extension: str, contenido: bytes) -> None:
    """Exige magic bytes básicos según la extensión declarada."""
    firma_valida = False
    if extension == ".pdf":
        firma_valida = contenido.startswith(b"%PDF")
    elif extension in (".jpg", ".jpeg"):
        firma_valida = contenido.startswith(b"\xff\xd8\xff")
    elif extension == ".png":
        firma_valida = contenido.startswith(b"\x89PNG\r\n\x1a\n")
    elif extension == ".webp":
        firma_valida = (
            len(contenido) >= 12
            and contenido.startswith(b"RIFF")
            and contenido[8:12] == b"WEBP"
        )
    if not firma_valida:
        raise ValueError("El contenido del archivo no coincide con su extensión.")


def guardar_adjunto_contrato(
    contrato_id: int,
    archivo=None,
    filename=None,
    cuenta_id: int | None = None,
    archivo_stream=None,
) -> Contrato:
    """Guarda la copia digitalizada del contrato físico firmado.

    Firma flexible: `guardar(id, file_storage, cuenta_id)` (legada) o
    `guardar(id, stream, filename, cuenta_id)` / kwargs `archivo_stream=`
    y `filename=` (si el tercer posicional es int se toma como tenant).
    Con nube configurada sube a `gestion_alquileres/contratos/` con
    `resource_type="auto"` y persiste la `secure_url`; sin credenciales
    guarda en disco local con nombre único `contrato_<id>_<uuid>.<ext>`.
    Reemplazar retira el previo (destroy o borrado). Retorna el contrato.
    """
    if archivo_stream is None and isinstance(filename, int):
        cuenta_id, filename = filename, None
    stream = archivo_stream if archivo_stream is not None else archivo
    nombre_original = filename
    if nombre_original is None and stream is not None:
        nombre_original = getattr(stream, "filename", None)
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    extension, contenido = _validar_archivo_adjunto(stream, nombre_original)
    previo = contrato.archivo_adjunto
    if cloudinary_habilitado():
        base = f"contrato_{contrato.id}_{uuid.uuid4().hex}"
        url = _subir_a_cloudinary(contenido, base)
        contrato.archivo_adjunto = url
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            _destruir_recurso_cloudinary(url)
            raise
        _retirar_adjunto_previo(previo, url)
        return contrato
    directorio = obtener_directorio_adjuntos()
    nombre = f"contrato_{contrato.id}_{uuid.uuid4().hex}{extension}"
    destino = directorio / nombre
    try:
        destino.write_bytes(contenido)
    except Exception as exc:
        raise ValueError(f"No se pudo almacenar el archivo adjunto: {exc}")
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
    _retirar_adjunto_previo(previo, nombre)
    return contrato


def resolver_adjunto_contrato(contrato_id: int, cuenta_id: int | None = None) -> dict:
    """Resuelve el adjunto para servirlo tras validar titularidad.

    Retorna `{"tipo": "local", "directorio", "nombre"}` o
    `{"tipo": "remoto", "url", "nombre"}`. ValueError con "no encontrado"
    (mapea a 404) si no hay registro o el archivo local falta en disco.
    """
    contrato = obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    valor = contrato.archivo_adjunto
    if not valor:
        raise ValueError(f"Archivo adjunto del contrato {contrato_id} no encontrado.")
    if es_adjunto_remoto(valor):
        url = str(valor).strip()
        nombre = Path(url.split("?", 1)[0]).name or "adjunto"
        return {"tipo": "remoto", "url": url, "nombre": nombre}
    ruta = obtener_directorio_adjuntos() / Path(str(valor)).name
    if not ruta.is_file():
        raise ValueError(f"Archivo adjunto del contrato {contrato_id} no encontrado en el servidor.")
    return {"tipo": "local", "directorio": ruta.parent, "nombre": ruta.name}


def _normalizar_bool(valor, default: bool = False) -> bool:
    """Interpreta flags booleanos de entrada con validación explícita."""
    if valor is None:
        return default
    if isinstance(valor, bool):
        return valor
    if isinstance(valor, int) and valor in (0, 1):
        return valor == 1
    if isinstance(valor, str):
        texto = valor.strip().lower()
        if texto in ("true", "1", "si", "sí", "yes"):
            return True
        if texto in ("false", "0", "no"):
            return False
    raise ValidacionError("El campo 'transferir_deposito' debe ser booleano.")


def renovar_contrato(
    contrato_id: int,
    fecha_inicio,
    fecha_fin,
    monto_mensual,
    dia_pago=None,
    porcentaje_mora_diaria=None,
    cuenta_id: int | None = None,
    transferir_deposito=False,
    deposito_monto=None,
    tipo_ajuste=None,
    frecuencia_ajuste_meses=None,
    usuario_id: int | None = None,
) -> dict:
    """Finaliza el contrato activo y crea su renovación con manejo de depósito."""
    from app.services import auditoria_service, pago_service

    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    previo = bloquear_para_escritura(
        Contrato.query.filter_by(id=contrato_id, cuenta_id=int(cuenta_id))
    ).first()
    if previo is None:
        raise NoEncontradoError(f"Contrato con id {contrato_id} no encontrado.")
    if previo.estado != "activo":
        raise ValidacionError(
            f"Solo se puede renovar un contrato activo (estado actual: {previo.estado})."
        )
    inicio = _convertir_fecha(fecha_inicio, "La fecha de inicio")
    fin = _convertir_fecha(fecha_fin, "La fecha de fin")
    if inicio >= fin:
        raise ValidacionError("La fecha de inicio debe ser anterior a la fecha de fin.")
    monto = _convertir_monto(monto_mensual)
    dia = _validar_dia_pago(
        previo.dia_pago if dia_pago is None or dia_pago == "" else dia_pago
    )
    porcentaje = _validar_porcentaje_mora(
        previo.porcentaje_mora_diaria
        if porcentaje_mora_diaria is None or porcentaje_mora_diaria == ""
        else porcentaje_mora_diaria
    )
    tipo_final = _validar_tipo_ajuste(
        getattr(previo, "tipo_ajuste", None)
        if tipo_ajuste is None or (isinstance(tipo_ajuste, str) and not tipo_ajuste.strip())
        else tipo_ajuste
    )
    freq_final = _validar_frecuencia_ajuste(
        getattr(previo, "frecuencia_ajuste_meses", None)
        if frecuencia_ajuste_meses is None or frecuencia_ajuste_meses == ""
        else frecuencia_ajuste_meses
    )
    dep_nuevo = _validar_deposito_monto(deposito_monto)
    transferir = _normalizar_bool(transferir_deposito, default=False)

    estado_dep_final = "PENDIENTE" if dep_nuevo is not None else None
    origen_transferido = None
    monto_dep_final = dep_nuevo

    if transferir:
        estado_dep_prev = getattr(previo, "deposito_estado", None)
        if estado_dep_prev in pago_service.ESTADOS_DEPOSITO_TERMINALES:
            raise ConflictoError(
                f"El depósito del contrato previo ya fue {estado_dep_prev.lower()} y no puede transferirse."
            )
        cobrado_prev = pago_service._total_deposito_cobrado(previo.id)
        if cobrado_prev <= Decimal("0.00"):
            raise ValidacionError(
                "El contrato previo no tiene depósito cobrado para transferir."
            )
        pactado_prev = (
            Decimal(str(previo.deposito_monto))
            if getattr(previo, "deposito_monto", None) is not None
            else cobrado_prev
        )
        monto_dep_final = dep_nuevo if dep_nuevo is not None else pactado_prev
        if monto_dep_final < cobrado_prev:
            raise ValidacionError(
                f"El depósito del nuevo contrato (${monto_dep_final:,.2f}) no puede ser "
                f"menor al saldo transferido (${cobrado_prev:,.2f})."
            )
        origen_transferido = cobrado_prev
        estado_dep_final = "PAGADO" if cobrado_prev >= monto_dep_final else "PENDIENTE"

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
        deposito_monto=monto_dep_final,
        deposito_estado=estado_dep_final,
        deposito_origen_monto=origen_transferido,
        contrato_anterior_id=previo.id,
        tipo_ajuste=tipo_final,
        frecuencia_ajuste_meses=freq_final,
        fecha_ultimo_ajuste=None,
    )
    try:
        with db.session.begin_nested():
            nuevo.numero = secuencia_service.siguiente_numero(
                int(previo.cuenta_id), secuencia_service.ENTIDAD_CONTRATO
            )
            previo.estado = "finalizado"
            if transferir:
                previo.deposito_estado = "TRANSFERIDO"
                previo.deposito_fecha_liquidacion = hoy_local()
                previo.deposito_motivo_liquidacion = "Transferido a renovación"
            db.session.add(nuevo)
            db.session.flush()
            auditoria_service.registrar_evento(
                cuenta_id=int(previo.cuenta_id),
                entidad="contrato",
                entidad_id=nuevo.id,
                accion="RENOVAR",
                usuario_id=usuario_id,
                detalle={
                    "contrato_anterior_id": previo.id,
                    "monto_nuevo": str(monto),
                    "transferir_deposito": transferir,
                    "deposito_transferido": str(origen_transferido) if origen_transferido is not None else None,
                },
                confirmar=False,
            )
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al renovar contrato %s: %s", contrato_id, exc.orig)
        raise ConflictoError("No se pudo renovar el contrato por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    if not transferir:
        _notificar_liquidacion_deposito(previo)
    return {"anterior": previo, "nuevo": nuevo}


def asegurar_esquema_contratos() -> None:
    """Migración defensiva: agrega día de pago, mora, aviso, rescisión,
    cuenta, depósito en garantía y adjunto digitalizado si faltan."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    existentes = [c["name"] for c in inspector.get_columns("contratos")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "numero": "ADD COLUMN numero INTEGER"
        if es_sqlite
        else "ADD COLUMN numero INT NULL",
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
        "deposito_monto_devuelto": "ADD COLUMN deposito_monto_devuelto NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN deposito_monto_devuelto DECIMAL(12, 2) NULL",
        "deposito_monto_retenido": "ADD COLUMN deposito_monto_retenido NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN deposito_monto_retenido DECIMAL(12, 2) NULL",
        "deposito_motivo_liquidacion": "ADD COLUMN deposito_motivo_liquidacion VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN deposito_motivo_liquidacion VARCHAR(255) NULL",
        "deposito_fecha_liquidacion": "ADD COLUMN deposito_fecha_liquidacion DATE"
        if es_sqlite
        else "ADD COLUMN deposito_fecha_liquidacion DATE NULL",
        "deposito_origen_monto": "ADD COLUMN deposito_origen_monto NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN deposito_origen_monto DECIMAL(12, 2) NULL",
        "contrato_anterior_id": "ADD COLUMN contrato_anterior_id INTEGER"
        if es_sqlite
        else "ADD COLUMN contrato_anterior_id INT NULL",
        "archivo_adjunto": "ADD COLUMN archivo_adjunto VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN archivo_adjunto VARCHAR(255) NULL",
        "tipo_ajuste": "ADD COLUMN tipo_ajuste VARCHAR(20) DEFAULT 'IPC'"
        if es_sqlite
        else "ADD COLUMN tipo_ajuste VARCHAR(20) NOT NULL DEFAULT 'IPC'",
        "frecuencia_ajuste_meses": "ADD COLUMN frecuencia_ajuste_meses SMALLINT DEFAULT 3"
        if es_sqlite
        else "ADD COLUMN frecuencia_ajuste_meses SMALLINT NOT NULL DEFAULT 3",
        "fecha_ultimo_ajuste": "ADD COLUMN fecha_ultimo_ajuste DATE"
        if es_sqlite
        else "ADD COLUMN fecha_ultimo_ajuste DATE NULL",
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
    try:
        db.session.execute(text("UPDATE contratos SET tipo_ajuste = 'IPC' WHERE tipo_ajuste IS NULL"))
        db.session.execute(text("UPDATE contratos SET frecuencia_ajuste_meses = 3 WHERE frecuencia_ajuste_meses IS NULL"))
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

    hoy = hoy_local()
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
            contrato.inquilino.email if contrato.inquilino is not None else ""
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
