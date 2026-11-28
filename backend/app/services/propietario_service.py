"""Servicio de dominio para Propietarios (beneficiarios de inmuebles).

CRUD con aislamiento estricto por cuenta (fail-closed) más la rendición
mensual de recaudación por propietario: totaliza lo cobrado en un
período YYYY-MM a través de propiedades -> contratos -> pagos.

Es la única capa que ejecuta commit() y rollback() para propietarios.
Todo el dinero interno usa Decimal; la serialización a float ocurre
solo en el borde del resumen.
"""
import logging
import re
from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from app import db
from app.models.contrato import Contrato
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.utils.errores import ConflictoError
from app.utils.fechas import ahora_utc_naive, hoy_local
from app.utils.formato import formatear_direccion_completa
from app.utils.validaciones import (
    exigir_cuenta_existente,
    paginar_consulta,
    resolver_cuenta_creacion,
)

logger = logging.getLogger(__name__)

_PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _direccion_completa(propiedad) -> str | None:
    """Dirección con unidad (piso/dpto/torre) para el resumen del propietario."""
    if propiedad is None:
        return None
    return formatear_direccion_completa(propiedad)


def _validar_texto_obligatorio(valor, nombre_campo: str, maximo: int) -> str:
    """Valida un campo de texto obligatorio y lo retorna normalizado."""
    if not isinstance(valor, str) or not valor.strip():
        raise ValueError(f"{nombre_campo} es obligatorio y debe ser texto no vacío.")
    if len(valor.strip()) > maximo:
        raise ValueError(f"{nombre_campo} no puede superar {maximo} caracteres.")
    return valor.strip()


def _validar_texto_opcional(valor, nombre_campo: str, maximo: int):
    """Normaliza un campo opcional; vacío/None retorna None."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        return None
    if not isinstance(valor, str):
        raise ValueError(f"{nombre_campo} debe ser texto.")
    texto = valor.strip()
    if len(texto) > maximo:
        raise ValueError(f"{nombre_campo} no puede superar {maximo} caracteres.")
    return texto or None


def _validar_datos(datos: dict, es_actualizacion: bool = False) -> dict:
    """Valida tipos de un propietario. Retorna datos normalizados."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del propietario deben ser un diccionario.")
    normalizados = {}

    if "nombre_completo" in datos or not es_actualizacion:
        if "nombre_completo" not in datos and not es_actualizacion:
            raise ValueError("El nombre completo es obligatorio.")
        if "nombre_completo" in datos:
            normalizados["nombre_completo"] = _validar_texto_obligatorio(
                datos.get("nombre_completo"), "El nombre completo", 150
            )

    if "dni_cuit" in datos:
        documento = datos.get("dni_cuit")
        if documento is None or (isinstance(documento, str) and not documento.strip()):
            normalizados["dni_cuit"] = None
        else:
            if not isinstance(documento, str):
                raise ValueError("El DNI/CUIT debe ser texto.")
            texto = documento.strip()
            if len(texto) > 20:
                raise ValueError("El DNI/CUIT no puede superar 20 caracteres.")
            digitos = re.sub(r"\D", "", texto)
            if len(digitos) < 7 or len(digitos) > 13:
                raise ValueError("El DNI/CUIT debe tener entre 7 y 13 dígitos.")
            normalizados["dni_cuit"] = texto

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

    if "telefono" in datos:
        normalizados["telefono"] = _validar_texto_opcional(
            datos.get("telefono"), "El teléfono", 50
        )

    if "cbu_alias" in datos:
        normalizados["cbu_alias"] = _validar_texto_opcional(
            datos.get("cbu_alias"), "El CBU/Alias", 120
        )

    if "notas" in datos:
        normalizados["notas"] = _validar_texto_opcional(
            datos.get("notas"), "Las notas", 500
        )

    return normalizados


def _exigir_documento_unico(dni_cuit: str, excluir_id: int | None = None,
                             cuenta_id: int | None = None) -> None:
    """Lanza ValueError si el documento ya pertenece a otro propietario de la cuenta."""
    if not dni_cuit:
        return
    consulta = Propietario.query.filter_by(dni_cuit=dni_cuit)
    if cuenta_id is not None:
        consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    if excluir_id is not None:
        consulta = consulta.filter(Propietario.id != excluir_id)
    if consulta.first() is not None:
        raise ValueError(f"Ya existe un propietario con DNI/CUIT {dni_cuit}.")


_resolver_cuenta_creacion = resolver_cuenta_creacion
_exigir_cuenta_existente = exigir_cuenta_existente


def _cargar_conteo_propiedades(propietarios: list[Propietario], cuenta_id: int) -> None:
    """Precarga `_cantidad_propiedades` con un único GROUP BY (evita N+1)."""
    ids = [p.id for p in propietarios]
    if not ids:
        return
    conteos = dict(
        db.session.query(Propiedad.propietario_id, func.count(Propiedad.id))
        .filter(
            Propiedad.cuenta_id == int(cuenta_id),
            Propiedad.propietario_id.in_(ids),
        )
        .group_by(Propiedad.propietario_id)
        .all()
    )
    for propietario in propietarios:
        propietario._cantidad_propiedades = int(conteos.get(propietario.id, 0))


def listar_propietarios(
    cuenta_id: int | None = None,
    incluir_inactivos: bool = False,
    pagina: int | None = None,
    por_pagina: int | None = None,
):
    """Lista propietarios de la cuenta ordenados por id descendente (paginación opcional)."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    cuenta = int(cuenta_id)
    consulta = Propietario.query.filter_by(cuenta_id=cuenta)
    if not incluir_inactivos:
        consulta = consulta.filter(
            or_(Propietario.activo.is_(True), Propietario.activo.is_(None))
        )
    consulta = consulta.order_by(Propietario.id.desc())
    if pagina is not None or por_pagina is not None:
        items, meta = paginar_consulta(consulta, int(pagina or 1), int(por_pagina or 50))
        _cargar_conteo_propiedades(items, cuenta)
        return {"items": items, "meta": meta}
    propietarios = consulta.all()
    _cargar_conteo_propiedades(propietarios, cuenta)
    return propietarios


def obtener_propietario_por_id(propietario_id: int,
                               cuenta_id: int | None = None) -> Propietario:
    """Obtiene un propietario por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id se rechaza (fail-closed multi-tenant).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    propietario = Propietario.query.filter_by(
        id=propietario_id, cuenta_id=int(cuenta_id)
    ).first()
    if propietario is None:
        raise ValueError(f"Propietario con id {propietario_id} no encontrado.")
    return propietario


def crear_propietario(datos: dict, cuenta_id: int | None = None) -> Propietario:
    """Crea un propietario validando documento único dentro de su cuenta."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del propietario deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    _exigir_cuenta_existente(cuenta_resuelta)
    normalizados = _validar_datos(datos, es_actualizacion=False)
    if normalizados.get("dni_cuit"):
        _exigir_documento_unico(normalizados["dni_cuit"], cuenta_id=cuenta_resuelta)
    propietario = Propietario(cuenta_id=cuenta_resuelta, **normalizados)
    try:
        db.session.add(propietario)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al crear propietario: %s", exc.orig)
        raise ConflictoError("No se pudo crear el propietario por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return propietario


def actualizar_propietario(propietario_id: int, datos: dict,
                           cuenta_id: int | None = None) -> Propietario:
    """Actualiza parcialmente un propietario de la cuenta."""
    if not isinstance(datos, dict):
        raise ValueError("Los datos del propietario deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    propietario = obtener_propietario_por_id(propietario_id, cuenta_id=cuenta_id)
    normalizados = _validar_datos(datos, es_actualizacion=True)
    if not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")
    if "dni_cuit" in normalizados and normalizados["dni_cuit"] != propietario.dni_cuit:
        _exigir_documento_unico(
            normalizados["dni_cuit"],
            excluir_id=propietario.id,
            cuenta_id=propietario.cuenta_id,
        )
    for campo, valor in normalizados.items():
        setattr(propietario, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al actualizar propietario %s: %s", propietario_id, exc.orig)
        raise ConflictoError("No se pudo actualizar el propietario por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return propietario


def eliminar_propietario(propietario_id: int, cuenta_id: int | None = None) -> dict:
    """Elimina un propietario si no tiene propiedades asignadas.

    Bloquea con mensaje claro (la ruta lo mapea a 409) cuando aún tiene
    inmuebles vinculados: primero deben desasignarse. Retorna
    {"eliminado": True}.
    """
    propietario = obtener_propietario_por_id(propietario_id, cuenta_id=cuenta_id)
    cuenta_filtro = cuenta_id if cuenta_id is not None else propietario.cuenta_id
    consulta = Propiedad.query.filter_by(propietario_id=propietario.id)
    if cuenta_filtro is not None:
        consulta = consulta.filter_by(cuenta_id=int(cuenta_filtro))
    vinculadas = consulta.count()
    if vinculadas > 0:
        raise ValueError(
            f"No se puede eliminar: el propietario tiene {vinculadas} "
            "propiedad(es) asignada(s). Desasignelas o archive el propietario cuando no tenga inmuebles activos."
        )
    try:
        db.session.delete(propietario)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al eliminar propietario %s: %s", propietario_id, exc.orig)
        raise ConflictoError("No se pudo eliminar el propietario por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return {"eliminado": True}


def archivar_propietario(
    propietario_id: int,
    cuenta_id: int | None = None,
    usuario_id: int | None = None,
) -> Propietario:
    """Baja lógica de propietario: bloquea solo si tiene propiedades activas."""
    propietario = obtener_propietario_por_id(propietario_id, cuenta_id=cuenta_id)
    if propietario.activo is False:
        raise ValueError("El propietario ya se encuentra archivado.")
    activas = (
        Propiedad.query.filter_by(
            propietario_id=propietario.id, cuenta_id=propietario.cuenta_id
        )
        .filter(or_(Propiedad.activo.is_(True), Propiedad.activo.is_(None)))
        .count()
    )
    if activas > 0:
        raise ValueError(
            f"No se puede archivar: el propietario tiene {activas} "
            "propiedad(es) activa(s) asignada(s). Desasignelas o archívelas primero."
        )
    propietario.activo = False
    propietario.archivado_en = ahora_utc_naive()
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(propietario.cuenta_id),
            entidad="propietario",
            entidad_id=propietario.id,
            accion="ARCHIVAR",
            usuario_id=usuario_id,
            detalle={"nombre_completo": propietario.nombre_completo},
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return propietario


def reactivar_propietario(
    propietario_id: int,
    cuenta_id: int | None = None,
    usuario_id: int | None = None,
) -> Propietario:
    """Reactiva un propietario previamente archivado."""
    propietario = obtener_propietario_por_id(propietario_id, cuenta_id=cuenta_id)
    if propietario.activo is not False:
        return propietario
    propietario.activo = True
    propietario.archivado_en = None
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(propietario.cuenta_id),
            entidad="propietario",
            entidad_id=propietario.id,
            accion="REACTIVAR",
            usuario_id=usuario_id,
            detalle={"nombre_completo": propietario.nombre_completo},
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return propietario


def _validar_mes_anio(mes, anio) -> tuple[int, int]:
    """Valida mes 1-12 y anio 2020-2100. Retorna enteros normalizados."""
    try:
        mes_entero = int(mes)
        anio_entero = int(anio)
    except (TypeError, ValueError):
        raise ValueError("Los parámetros 'mes' (1-12) y 'anio' (2020-2100) deben ser enteros.")
    if not 1 <= mes_entero <= 12 or not 2020 <= anio_entero <= 2100:
        raise ValueError("Los parámetros 'mes' (1-12) y 'anio' (2020-2100) están fuera de rango.")
    return mes_entero, anio_entero


def obtener_resumen_mensual_propietario(propietario_id: int, mes, anio,
                                       cuenta_id: int | None = None) -> dict:
    """Rendición mensual de recaudación del propietario (Decimal interno).

    Totaliza los cobros del período (toda fila en ``pagos`` es un cobro
    efectivizado; anulado = eliminado) a través de
    propiedades -> contratos -> pagos, más el canon pendiente de contratos
    activos con saldo. Desglosa base vs. mora punitoria, por concepto
    (ALQUILER/DEPOSITO) y por medio de pago.
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    mes_entero, anio_entero = _validar_mes_anio(mes, anio)
    propietario = obtener_propietario_por_id(propietario_id, cuenta_id=cuenta_id)
    cuenta = int(cuenta_id)
    periodo = f"{anio_entero:04d}-{mes_entero:02d}"

    propiedades = (
        Propiedad.query.filter_by(propietario_id=propietario.id, cuenta_id=cuenta)
        .order_by(Propiedad.id.asc())
        .all()
    )
    propiedad_por_id = {p.id: p for p in propiedades}
    propiedad_ids = list(propiedad_por_id.keys())

    contratos: list[Contrato] = []
    if propiedad_ids:
        contratos = (
            Contrato.query.filter(
                Contrato.propiedad_id.in_(propiedad_ids),
                Contrato.cuenta_id == cuenta,
            )
            .options(joinedload(Contrato.inquilino), joinedload(Contrato.propiedad))
            .order_by(Contrato.id.asc())
            .all()
        )
    contrato_por_id = {c.id: c for c in contratos}
    contrato_ids = list(contrato_por_id.keys())

    pagos: list[Pago] = []
    if contrato_ids:
        pagos = (
            Pago.query.filter(
                Pago.contrato_id.in_(contrato_ids),
                Pago.periodo == periodo,
                Pago.cuenta_id == cuenta,
                or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
            )
            .order_by(Pago.fecha_pago.asc(), Pago.id.asc())
            .all()
        )

    # Importes con Decimal: base = monto - mora (la mora no integra el canon).
    total_base = Decimal("0.00")
    total_mora = Decimal("0.00")
    por_concepto: dict[str, dict] = defaultdict(
        lambda: {"cantidad": 0, "base": Decimal("0.00"),
                 "mora": Decimal("0.00"), "total": Decimal("0.00")}
    )
    por_medio: dict[str, dict] = defaultdict(
        lambda: {"cantidad": 0, "total": Decimal("0.00")}
    )
    cobros = []
    for pago in pagos:
        contrato = contrato_por_id.get(pago.contrato_id)
        propiedad = propiedad_por_id.get(
            contrato.propiedad_id if contrato is not None else None
        )
        inquilino = contrato.inquilino if contrato is not None else None
        base = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
        mora = Decimal(str(pago.interes_mora or 0))
        total = Decimal(str(pago.monto or 0))
        total_base += base
        total_mora += mora
        concepto = (pago.concepto or "ALQUILER").upper()
        por_concepto[concepto]["cantidad"] += 1
        por_concepto[concepto]["base"] += base
        por_concepto[concepto]["mora"] += mora
        por_concepto[concepto]["total"] += total
        medio = pago.medio_pago or "sin_medio"
        por_medio[medio]["cantidad"] += 1
        por_medio[medio]["total"] += total
        cobros.append({
            "pago_id": pago.id,
            "pago_numero": getattr(pago, "numero", None),
            "fecha_pago": pago.fecha_pago.isoformat() if pago.fecha_pago else None,
            "propiedad_id": propiedad.id if propiedad is not None else (
                contrato.propiedad_id if contrato is not None else None),
            "propiedad_direccion": (
                _direccion_completa(propiedad) if propiedad is not None else None),
            "contrato_id": pago.contrato_id,
            "contrato_numero": getattr(contrato, "numero", None) if contrato is not None else None,
            "inquilino_id": contrato.inquilino_id if contrato is not None else None,
            "inquilino_nombre": (
                f"{inquilino.nombre} {inquilino.apellido}".strip()
                if inquilino is not None else None),
            "concepto": concepto,
            "medio_pago": pago.medio_pago,
            "periodo": pago.periodo,
            "base": float(base),
            "interes_mora": float(mora),
            "monto_total": float(total),
            "dias_retraso": int(pago.dias_retraso or 0),
        })

    # Canon pendiente: contratos vigentes durante el mes consultado (sin incluir
    # contratos futuros ni ocultar finalizados con deuda de ese período).
    from app.services import pago_service as servicio_pagos

    hoy = hoy_local()
    primer_dia_mes = date(anio_entero, mes_entero, 1)
    ultimo_dia_mes = date(anio_entero, mes_entero, monthrange(anio_entero, mes_entero)[1])
    pendientes = []
    total_pendiente = Decimal("0.00")
    sumas_alquiler = servicio_pagos._sumas_alquiler_por_contrato(contrato_ids, periodo)
    for contrato in contratos:
        inicio_c = contrato.fecha_inicio.date() if isinstance(contrato.fecha_inicio, datetime) else contrato.fecha_inicio
        if inicio_c and inicio_c > ultimo_dia_mes:
            continue
        fin_ref = (
            contrato.fecha_rescision
            if contrato.estado == "rescindido" and contrato.fecha_rescision
            else contrato.fecha_fin
        )
        if isinstance(fin_ref, datetime):
            fin_ref = fin_ref.date()
        if fin_ref and fin_ref < primer_dia_mes:
            continue
        pactado = servicio_pagos._canon_pactado_periodo(contrato, periodo)
        abonado = sumas_alquiler.get(contrato.id, Decimal("0.00"))
        saldo = pactado - abonado
        if saldo <= Decimal("0.00"):
            continue
        mora_info = servicio_pagos.calcular_mora(contrato, periodo, hoy)
        propiedad = propiedad_por_id.get(contrato.propiedad_id)
        inquilino = contrato.inquilino
        total_pendiente += saldo
        pendientes.append({
            "contrato_id": contrato.id,
            "contrato_numero": getattr(contrato, "numero", None),
            "propiedad_id": contrato.propiedad_id,
            "propiedad_direccion": _direccion_completa(propiedad),
            "inquilino_nombre": (
                f"{inquilino.nombre} {inquilino.apellido}".strip()
                if inquilino is not None else None),
            "canon_pactado": float(pactado),
            "abonado_base": float(abonado),
            "saldo_pendiente": float(saldo),
            "fecha_vencimiento": mora_info["fecha_vencimiento"].isoformat(),
            "dias_retraso_hoy": int(mora_info["dias_retraso"]),
        })
    pendientes.sort(key=lambda fila: fila["contrato_id"])

    datos_alquiler = por_concepto.get("ALQUILER", {})
    datos_deposito = por_concepto.get("DEPOSITO", {})
    base_alquiler = Decimal(str(datos_alquiler.get("base") or 0))
    mora_alquiler = Decimal(str(datos_alquiler.get("mora") or 0))
    depositos_custodia = Decimal(str(datos_deposito.get("total") or 0))

    return {
        "propietario": propietario.to_dict(),
        "periodo": periodo,
        "mes": mes_entero,
        "anio": anio_entero,
        "totales": {
            "total_recaudado": float(total_base + total_mora),
            "total_base": float(total_base),
            "total_mora": float(total_mora),
            "total_rendible": float(base_alquiler + mora_alquiler),
            "base_alquiler": float(base_alquiler),
            "depositos_en_custodia": float(depositos_custodia),
            "cantidad_cobros": len(cobros),
            "cantidad_propiedades": len(propiedades),
            "cantidad_contratos": len(contratos),
        },
        "desglose_por_concepto": [
            {
                "concepto": concepto,
                "cantidad": valores["cantidad"],
                "base": float(valores["base"]),
                "mora": float(valores["mora"]),
                "total": float(valores["total"]),
            }
            for concepto, valores in sorted(por_concepto.items())
        ],
        "desglose_por_medio_pago": [
            {
                "medio_pago": medio,
                "cantidad": valores["cantidad"],
                "total": float(valores["total"]),
            }
            for medio, valores in sorted(por_medio.items())
        ],
        "cobros": cobros,
        "canon_pendiente": {
            "total_pendiente": float(total_pendiente),
            "cantidad_contratos_con_saldo": len(pendientes),
            "detalle": pendientes,
        },
    }


def asegurar_esquema_propietarios() -> None:
    """Migración defensiva: crea 'propietarios' si falta (SQLite/tests)."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    if "propietarios" not in inspector.get_table_names():
        Propietario.__table__.create(db.engine, checkfirst=True)
    else:
        existentes = [c["name"] for c in inspector.get_columns("propietarios")]
        es_sqlite = db.engine.dialect.name == "sqlite"
        agregados = {
            "dni_cuit": "ADD COLUMN dni_cuit VARCHAR(20) NULL",
            "email": "ADD COLUMN email VARCHAR(120) NULL",
            "telefono": "ADD COLUMN telefono VARCHAR(50) NULL",
            "cbu_alias": "ADD COLUMN cbu_alias VARCHAR(120) NULL",
            "notas": "ADD COLUMN notas VARCHAR(500) NULL",
            "activo": "ADD COLUMN activo BOOLEAN DEFAULT 1"
            if es_sqlite
            else "ADD COLUMN activo TINYINT(1) NOT NULL DEFAULT 1",
            "archivado_en": "ADD COLUMN archivado_en DATETIME NULL",
            "actualizado_en": "ADD COLUMN actualizado_en DATETIME NULL",
        }
        for columna, clausula in agregados.items():
            if columna not in existentes:
                db.session.execute(text(f"ALTER TABLE propietarios {clausula}"))
        db.session.commit()
