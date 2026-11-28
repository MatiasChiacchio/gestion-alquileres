"""Servicio de dominio para la actualización trimestral del canon por IPC.

Reglas de negocio:
- La frecuencia de actualización es configurable por contrato
  (`frecuencia_ajuste_meses`, trimestral = 3 por defecto) basada en el IPC.
- El ajuste aplica únicamente al canon locativo (`monto_mensual` del
  contrato). Las expensas (propiedad) y otros conceptos quedan excluidos.
- La fecha del próximo ajuste se proyecta a futuro: si el contrato arrastra
  ciclos vencidos sin aplicar, la proyección avanza por periodicidad y el
  arrastre se reporta como ajuste pendiente (`estado_ajuste_contrato`).
- Fórmula compuesta por variación mensual:
    MontoNuevo = MontoBase x (1 + i1) x (1 + i2) x (1 + i3)
  con cada tasa mensual en tanto por uno. Todo en `Decimal`, sin float.
Única capa con commit() y rollback() para estos datos.
"""
import json
import logging
import os
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import requests
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from app import db
from app.models.contrato_ajuste import ContratoAjuste
from app.models.indice_economico import IndiceEconomico
from app.utils import ajustes_calendario
from app.utils.errores import (
    ConflictoError,
    NoEncontradoError,
    ReglaNegocioError,
    ValidacionError,
)
from app.utils.fechas import hoy_local, sumar_meses
from app.utils.formato import formatear_direccion_completa
from app.utils.validaciones import bloquear_para_escritura, convertir_decimal

logger = logging.getLogger(__name__)

TIPOS_INDICE = ("IPC",)
TIPOS_AJUSTE = ("IPC",)
FRECUENCIA_TRIMESTRAL = 3
# Tope de seguridad de la proyección de ciclos: 50 años de periodicidad
# mensual. Evita bucles infinitos ante datos corruptos (fecha_inicio futura
# o frecuencia inválida ya validada en otra capa).
MAX_CICLOS_PROYECCION = 600
# Serie mensual del IPC Nacional (INDEC, base dic 2016) en la API pública de
# datos argentinos. Se usa solo como fuente de niveles para derivar la
# variación mensual. El ID anterior ("..._R_33") fue dado de baja por la
# fuente y responde 400 Bad Request; el ID vigente verificado (200 OK) es
# "145.3_INGNACNAL_DICI_M_15". Se puede sobrescribir con la variable de
# entorno SERIE_IPC_ID (útil en Render sin redeploy de código).
SERIE_IPC_DATOS_ARGENTINA = "145.3_INGNACNAL_DICI_M_15"
URL_SERIES_TIEMPO = "https://apis.datos.gob.ar/series/api/series/"
# Últimas variaciones mensuales del IPC (en %) verificadas contra los
# niveles oficiales (serie M_15, INDEC base dic 2016) el 2026-10-06:
# abr-2024→mar-2025. Respaldo local cuando la fuente externa no responde.
IPC_SEMILLA = (
    ("2024-04-01", "8.83"),
    ("2024-05-01", "4.18"),
    ("2024-06-01", "4.58"),
    ("2024-07-01", "4.03"),
    ("2024-08-01", "4.17"),
    ("2024-09-01", "3.47"),
    ("2024-10-01", "2.69"),
    ("2024-11-01", "2.43"),
    ("2024-12-01", "2.70"),
    ("2025-01-01", "2.21"),
    ("2025-02-01", "2.40"),
    ("2025-03-01", "3.73"),
)


def serie_ipc_configurada() -> str:
    """ID de serie IPC vigente: `SERIE_IPC_ID` del entorno o el defecto oficial."""
    serie = (os.environ.get("SERIE_IPC_ID") or "").strip()
    return serie or SERIE_IPC_DATOS_ARGENTINA
# Timeout corto: la fuente externa es lenta o inalcanzable desde algunos
# datacenters; fallar rápido evita que el worker quede colgado y que el
# proxy (Render/Gunicorn) mate la petición con un 502 vacío.
TIMEOUT_SEGUNDOS = 10
# Por defecto se sincronizan los últimos 12 meses: la serie completa es
# pesada y solo el tramo reciente alimenta los ajustes trimestrales.
LIMITE_MESES_DEFECTO = 12
LIMITE_MESES_MAXIMO = 120
# La API devuelve, sin `limit`, solo las PRIMERAS 100 observaciones
# (2016-12 en adelante), de modo que el tramo reciente —y por lo tanto los
# meses del año en curso— nunca se sincronizaba. El máximo que acepta la
# API es 1000; con eso se obtiene la serie completa y el recorte al tramo
# reciente se hace del lado cliente.
LIMITE_OBSERVACIONES_API = 1000
# El IPC se publica con rezago (≈1-2 meses). Al pedir la ventana con
# `start_date` se agrega ese margen para que el recorte al tramo reciente
# siga devolviendo la cantidad de variaciones pedida.
MESES_MARGEN_PUBLICACION = 2


class ErrorSincronizacion(ValueError):
    """Fallo al sincronizar con la fuente externa de índices.

    Subclase de ValueError por compatibilidad; lleva el HTTP sugerido
    (502 fuente caída/formato, 504 timeout) y el detalle del driver para
    diagnóstico. La ruta la mapea a JSON sin propagar excepciones.
    """

    def __init__(self, mensaje: str, detalle: str = "", codigo_http: int = 502):
        super().__init__(mensaje)
        self.detalle = detalle
        self.codigo_http = codigo_http


_primer_dia_mes = ajustes_calendario.primer_dia_mes
_sumar_meses = sumar_meses


def _convertir_periodo(valor) -> date:
    """Acepta date o 'YYYY-MM-DD' y retorna el primer día de ese mes."""
    if isinstance(valor, datetime):
        return date(valor.year, valor.month, 1)
    if isinstance(valor, date):
        return date(valor.year, valor.month, 1)
    if isinstance(valor, str):
        try:
            parsed = datetime.strptime(valor.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("El período debe tener formato YYYY-MM-DD.")
        return date(parsed.year, parsed.month, 1)
    raise ValueError("El período debe ser una fecha con formato YYYY-MM-DD.")


def _convertir_valor_mensual(valor) -> Decimal:
    """Convierte el IPC mensual publicado a Decimal sin usar float."""
    if valor is None or (isinstance(valor, str) and not valor.strip()):
        raise ValidacionError("El valor mensual del índice es obligatorio.")
    if isinstance(valor, bool):
        raise ValidacionError("El valor mensual debe ser un número válido.")
    try:
        tasa = Decimal(str(valor).strip().replace(",", "."))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValidacionError("El valor mensual debe ser un número válido.")
    if not tasa.is_finite():
        raise ValidacionError("El valor mensual debe ser un número válido.")
    if tasa <= Decimal("-100"):
        raise ValidacionError("El valor mensual no puede ser menor o igual a -100 %.")
    if tasa > Decimal("1000"):
        raise ValidacionError("El valor mensual no puede superar 1000 %.")
    return tasa


def _validar_tipo_indice(tipo) -> str:
    """Normaliza el tipo de índice ('IPC' por defecto)."""
    if tipo is None or (isinstance(tipo, str) and not tipo.strip()):
        return "IPC"
    if not isinstance(tipo, str):
        raise ValueError("El tipo de índice debe ser texto.")
    normalizado = tipo.strip().upper()
    if normalizado not in TIPOS_INDICE:
        raise ValueError(f"Tipo de índice inválido. Permitidos: {', '.join(TIPOS_INDICE)}.")
    return normalizado


def registrar_indice(tipo="IPC", periodo=None, valor_mensual=None, fecha_publicacion=None) -> IndiceEconomico:
    """Crea o actualiza el IPC de un mes (idempotente por tipo + período).

    `periodo` se normaliza al primer día del mes medido. Re-cargar el mismo
    mes pisa el valor (corrección de dato provisorio del INDEC).
    """
    tipo_normalizado = _validar_tipo_indice(tipo)
    mes = _convertir_periodo(periodo)
    tasa = _convertir_valor_mensual(valor_mensual)
    publicacion = None
    if fecha_publicacion is not None and not (
        isinstance(fecha_publicacion, str) and not fecha_publicacion.strip()
    ):
        if isinstance(fecha_publicacion, datetime):
            publicacion = fecha_publicacion.date()
        elif isinstance(fecha_publicacion, date):
            publicacion = fecha_publicacion
        elif isinstance(fecha_publicacion, str):
            try:
                publicacion = datetime.strptime(fecha_publicacion.strip()[:10], "%Y-%m-%d").date()
            except ValueError:
                raise ValueError("La fecha de publicación debe tener formato YYYY-MM-DD.")
        else:
            raise ValueError("La fecha de publicación debe tener formato YYYY-MM-DD.")
    existente = IndiceEconomico.query.filter_by(tipo=tipo_normalizado, periodo=mes).first()
    try:
        if existente is not None:
            existente.valor_mensual = tasa
            existente.fecha_publicacion = publicacion
            db.session.commit()
            return existente
        indice = IndiceEconomico(
            tipo=tipo_normalizado,
            periodo=mes,
            valor_mensual=tasa,
            fecha_publicacion=publicacion,
        )
        db.session.add(indice)
        db.session.commit()
        return indice
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al registrar índice %s/%s: %s", tipo_normalizado, mes, exc.orig)
        raise ConflictoError("No se pudo registrar el índice por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise


def listar_indices(tipo="IPC") -> list[IndiceEconomico]:
    """Lista los índices de un tipo ordenados por período ascendente."""
    tipo_normalizado = _validar_tipo_indice(tipo)
    return (
        IndiceEconomico.query.filter_by(tipo=tipo_normalizado)
        .order_by(IndiceEconomico.periodo.asc())
        .all()
    )


def obtener_indice(tipo: str, periodo_mes: date) -> IndiceEconomico | None:
    """Retorna el índice de un mes o None si aún no fue publicado."""
    return IndiceEconomico.query.filter_by(tipo=tipo, periodo=periodo_mes).first()


def _validar_limite_meses(limite_meses) -> int | None:
    """Valida el recorte de la sincronización: None (serie completa) o 1..120."""
    if limite_meses is None:
        return None
    if isinstance(limite_meses, bool) or not isinstance(limite_meses, int):
        raise ValueError("El límite de meses debe ser un entero entre 1 y 120 (o null para la serie completa).")
    if limite_meses < 1 or limite_meses > LIMITE_MESES_MAXIMO:
        raise ValueError(
            f"El límite de meses debe estar entre 1 y {LIMITE_MESES_MAXIMO} (o null para la serie completa)."
        )
    return limite_meses


def cargar_ipc_semilla() -> dict:
    """Carga idempotente de las últimas variaciones oficiales (respaldo local).

    Usa `IPC_SEMILLA` cuando Datos Argentina no responde (400/500/caída):
    permite calcular ajustes trimestrales sin depender del servidor estatal.
    Re-ejecutable: `registrar_indice` pisa el mes si ya existe (mismo valor).
    """
    for periodo, valor in IPC_SEMILLA:
        registrar_indice(tipo="IPC", periodo=periodo, valor_mensual=valor)
    logger.info("IPC semilla cargado: %s meses.", len(IPC_SEMILLA))
    return {
        "cargados": len(IPC_SEMILLA),
        "fuente": "semilla-local",
        "desde": IPC_SEMILLA[0][0],
        "hasta": IPC_SEMILLA[-1][0],
    }


def sincronizar_ipc_datos_argentina(
    serie_id: str | None = None,
    limite_meses: int | None = LIMITE_MESES_DEFECTO,
) -> dict:
    """Sincroniza el IPC desde la API pública de datos argentinos.

    La serie trae niveles mensuales; la variación de cada mes se deriva como
    (nivel_t / nivel_{t-1} - 1) x 100 y se registra como `valor_mensual`.
    `serie_id` en None usa `serie_ipc_configurada()` (entorno SERIE_IPC_ID
    o el ID oficial vigente). Se pide `limit=1000` (máximo de la API) porque
    sin ese parámetro la API solo devuelve las primeras 100 observaciones y
    el tramo reciente nunca llegaba; además, con `limite_meses` se acota la
    consulta con `start_date` a la ventana reciente (+ margen de publicación),
    que es la única que alimenta el ajuste. El recorte final se hace del lado
    cliente. `None` sincroniza la serie completa (sin `start_date`). Best
    effort de red: timeouts y fallos de conexión propagan ErrorSincronizacion
    (504/502) sin tocar lo ya persistido; jamás deja escapar excepciones
    crudas del driver HTTP. Si la fuente falla de forma sostenida, usar
    `cargar_ipc_semilla()`.
    """
    serie = (serie_id or "").strip() if serie_id else serie_ipc_configurada()
    limite = _validar_limite_meses(limite_meses)
    parametros = {
        "ids": serie,
        "format": "json",
        "limit": LIMITE_OBSERVACIONES_API,
    }
    if limite is not None:
        # La historia lejana de la serie trae huecos; el ajuste solo depende
        # del tramo reciente, así que se acota la consulta con `start_date`
        # (más eficiente y con datos vigentes completos).
        desde = _sumar_meses(
            _primer_dia_mes(hoy_local()),
            -(limite + MESES_MARGEN_PUBLICACION),
        )
        parametros["start_date"] = desde.isoformat()
    try:
        respuesta = requests.get(
            URL_SERIES_TIEMPO,
            params=parametros,
            timeout=TIMEOUT_SEGUNDOS,
        )
        respuesta.raise_for_status()
    except requests.exceptions.Timeout as exc:
        logger.exception(
            "Timeout de %ss sincronizando IPC (serie %s)", TIMEOUT_SEGUNDOS, serie
        )
        raise ErrorSincronizacion(
            "La API de Datos Argentina no respondió a tiempo.",
            detalle=str(exc),
            codigo_http=504,
        )
    except requests.exceptions.RequestException as exc:
        logger.exception("Fallo de red sincronizando IPC (serie %s)", serie)
        raise ErrorSincronizacion(
            "No se pudo conectar con la API de Datos Argentina.",
            detalle=str(exc),
            codigo_http=502,
        )
    except Exception as exc:
        logger.exception("Fallo inesperado consultando IPC (serie %s)", serie)
        raise ErrorSincronizacion(
            "No se pudo consultar la serie del IPC.",
            detalle=str(exc),
            codigo_http=502,
        )
    try:
        cuerpo = respuesta.json()
    except Exception as exc:
        logger.exception("Respuesta no JSON de Datos Argentina (serie %s)", serie)
        raise ErrorSincronizacion(
            "La API de Datos Argentina devolvió una respuesta inválida.",
            detalle=str(exc),
            codigo_http=502,
        )
    observaciones = cuerpo.get("data") if isinstance(cuerpo, dict) else None
    if not isinstance(observaciones, list) or not observaciones:
        logger.warning("La serie del IPC no devolvió observaciones (serie %s).", serie)
        raise ValueError("La serie del IPC no devolvió observaciones.")
    niveles = []
    for fila in observaciones:
        try:
            fecha = datetime.strptime(str(fila[0])[:10], "%Y-%m-%d").date()
            nivel = Decimal(str(fila[1]))
        except (IndexError, TypeError, ValueError, InvalidOperation):
            continue
        if nivel <= 0:
            continue
        niveles.append((date(fecha.year, fecha.month, 1), nivel))
    niveles.sort(key=lambda item: item[0])
    if len(niveles) < 2:
        logger.warning("Serie del IPC sin niveles suficientes (serie %s).", serie)
        raise ValueError("La serie del IPC no trae niveles suficientes para derivar la variación.")
    if limite is not None:
        # N + 1 niveles para derivar las últimas N variaciones mensuales.
        niveles = niveles[-(limite + 1):]
    sincronizados = 0
    periodos = []
    for anterior, actual in zip(niveles, niveles[1:]):
        variacion = (actual[1] / anterior[1] - Decimal("1")) * Decimal("100")
        registrar_indice(tipo="IPC", periodo=actual[0], valor_mensual=variacion)
        sincronizados += 1
        periodos.append(actual[0])
    logger.info(
        "IPC sincronizado (serie %s): %s meses%s.",
        serie,
        sincronizados,
        f" (últimos {limite})" if limite is not None else " (serie completa)",
    )
    return {
        "serie": serie,
        "sincronizados": sincronizados,
        "limite_meses": limite,
        "desde": periodos[0].isoformat() if periodos else None,
        "hasta": periodos[-1].isoformat() if periodos else None,
    }


_base_ajuste = ajustes_calendario.base_ajuste
_frecuencia_ajuste = ajustes_calendario.frecuencia_ajuste


def meses_trimestre(contrato) -> list[date]:
    """Primeros días de los meses del trimestre a evaluar (los transcurridos)."""
    base = _primer_dia_mes(_base_ajuste(contrato))
    frecuencia = _frecuencia_ajuste(contrato)
    return [_sumar_meses(base, desplazamiento) for desplazamiento in range(frecuencia)]


_normalizar_fecha_referencia = ajustes_calendario.normalizar_fecha_referencia
fecha_ajuste_pendiente = ajustes_calendario.fecha_ajuste_pendiente
fecha_proximo_ajuste = ajustes_calendario.fecha_proximo_ajuste
estado_ajuste_contrato = ajustes_calendario.estado_ajuste_contrato


def _expensas_vigentes(contrato) -> Decimal:
    """Expensas de la propiedad (0 si no hay); solo lectura para el desglose."""
    try:
        bruto = getattr(getattr(contrato, "propiedad", None), "expensas", None)
        if bruto is None:
            return Decimal("0.00")
        return Decimal(str(bruto))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        return Decimal("0.00")


def calcular_ajuste_contrato(
    contrato_id: int,
    cuenta_id: int | None = None,
    fecha_referencia=None,
) -> dict:
    """Simula el ajuste trimestral por IPC de un contrato (solo lectura).

    Retorna el período evaluado (los 3 meses transcurridos), la inflación
    acumulada compuesta, el canon anterior y el nuevo canon sugerido
    (redondeado a 2 decimales). Las expensas se informan sin modificar.
    Si faltan índices oficiales, el resultado trae `estado` en
    'pendiente_datos' con el aviso de espera y la lista de meses faltantes.
    """
    from app.services import contrato_service

    contrato = contrato_service.obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    tipo = (getattr(contrato, "tipo_ajuste", None) or "IPC").strip().upper()
    if tipo not in TIPOS_AJUSTE:
        raise ValueError(f"Tipo de ajuste inválido. Permitidos: {', '.join(TIPOS_AJUSTE)}.")
    meses = meses_trimestre(contrato)
    # Frontera del ciclo que corresponde aplicar ahora (puede estar vencida:
    # el contrato arrastra uno o más ajustes sin aplicar).
    proxima = fecha_ajuste_pendiente(contrato)
    hoy = _normalizar_fecha_referencia(fecha_referencia)
    estado = estado_ajuste_contrato(contrato, fecha_referencia=hoy)
    trimestre_cumplido = proxima is not None and hoy >= proxima
    tasas = []
    faltantes = []
    for mes in meses:
        indice = obtener_indice(tipo, mes)
        if indice is None:
            faltantes.append(mes.isoformat())
        else:
            tasas.append((mes.isoformat(), Decimal(str(indice.valor_mensual))))
    canon_base = Decimal(str(contrato.monto_mensual)).quantize(Decimal("0.01"))
    expensas = _expensas_vigentes(contrato).quantize(Decimal("0.01"))
    resultado = {
        "contrato_id": contrato.id,
        "tipo_ajuste": tipo,
        "frecuencia_ajuste_meses": _frecuencia_ajuste(contrato),
        "fecha_base": _base_ajuste(contrato).isoformat(),
        # Frontera del ciclo que corresponde aplicar (puede estar vencida).
        "fecha_proximo_ajuste": proxima.isoformat(),
        # Proyección a futuro (nunca en el pasado) y arrastre de ajustes.
        "fecha_proximo_ajuste_proyectado": estado["fecha_proximo_ajuste"],
        "fecha_ajuste_pendiente": estado["fecha_ajuste_pendiente"],
        "ajuste_pendiente": estado["ajuste_pendiente"],
        "periodos_pendientes": estado["periodos_pendientes"],
        "trimestre_cumplido": trimestre_cumplido,
        "periodo_evaluado": {
            "desde": meses[0].isoformat(),
            "hasta": meses[-1].isoformat(),
            "meses": [m.isoformat() for m in meses],
            "tasas_mensuales": [{"periodo": periodo, "valor_mensual": float(tasa)} for periodo, tasa in tasas],
        },
        "monto_anterior": float(canon_base),
        "expensas_mensuales": float(expensas),
    }
    if faltantes:
        resultado.update({
            "estado": "pendiente_datos",
            "datos_completos": False,
            "listo_para_aplicar": False,
            "meses_faltantes": faltantes,
            "aviso": (
                "Ajuste en espera: aún no se publicaron los índices oficiales "
                f"de {', '.join(faltantes)}. El canon se mantiene sin cambios."
            ),
        })
        return resultado
    factor = Decimal("1")
    for _, tasa in tasas:
        factor = factor * (Decimal("1") + tasa / Decimal("100"))
    inflacion = ((factor - Decimal("1")) * Decimal("100")).quantize(Decimal("0.01"))
    nuevo_canon = (canon_base * factor).quantize(Decimal("0.01"))
    total_estimado = (nuevo_canon + expensas).quantize(Decimal("0.01"))
    resultado.update({
        "estado": "listo" if trimestre_cumplido else "vigente",
        "datos_completos": True,
        "listo_para_aplicar": bool(trimestre_cumplido),
        "factor_compuesto": float(factor),
        "inflacion_acumulada_pct": float(inflacion),
        "monto_nuevo": float(nuevo_canon),
        "monto_total_estimado": float(total_estimado),
        "aviso": (
            "Las expensas no sufren modificaciones por este índice: "
            f"se mantienen en {float(expensas):.2f}."
        ),
    })
    return resultado


def aplicar_ajuste_contrato(
    contrato_id: int,
    nuevo_monto=None,
    cuenta_id: int | None = None,
    fecha_referencia=None,
    usuario_id: int | None = None,
):
    """Aplica el ajuste trimestral confirmado al canon locativo e historial.

    Persiste el registro en `contrato_ajustes` para preservar los cánones
    vigentes por período histórico sin retroactividad destructiva.
    """
    from app.models.contrato import Contrato

    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    contrato = bloquear_para_escritura(
        Contrato.query.filter_by(id=contrato_id, cuenta_id=int(cuenta_id))
    ).first()
    if contrato is None:
        raise NoEncontradoError(f"Contrato con id {contrato_id} no encontrado.")
    if contrato.estado != "activo":
        raise ReglaNegocioError(
            f"Solo se puede ajustar un contrato activo (estado actual: {contrato.estado})."
        )
    simulacion = calcular_ajuste_contrato(
        contrato_id, cuenta_id=cuenta_id, fecha_referencia=fecha_referencia
    )
    if not simulacion.get("datos_completos"):
        faltantes = ", ".join(simulacion.get("meses_faltantes", []))
        raise ReglaNegocioError(
            "Ajuste en espera: faltan los índices oficiales de "
            f"{faltantes}. Reintentá cuando el INDEC los publique."
        )
    if not simulacion.get("trimestre_cumplido"):
        raise ReglaNegocioError(
            "El contrato aún no cumplió el ciclo trimestral "
            f"(próximo ajuste: {simulacion.get('fecha_proximo_ajuste')})."
        )
    sugerido = Decimal(str(simulacion["monto_nuevo"])).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    if nuevo_monto is None or (isinstance(nuevo_monto, str) and not nuevo_monto.strip()):
        monto = sugerido
    else:
        monto = convertir_decimal(
            nuevo_monto,
            "El nuevo monto",
            mensaje_invalido="El nuevo monto debe ser un número válido con hasta 2 decimales.",
            mensaje_rango="El nuevo monto debe ser mayor a cero.",
        )
        if abs(monto - sugerido) > Decimal("0.01"):
            raise ReglaNegocioError(
                f"El monto confirmado ({monto:.2f}) no coincide con el ajuste calculado "
                f"({sugerido:.2f}). Simulá nuevamente el ajuste."
            )
    monto_anterior = Decimal(str(contrato.monto_mensual)).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    fecha_vigencia = datetime.strptime(
        simulacion["fecha_proximo_ajuste"], "%Y-%m-%d"
    ).date()
    try:
        from app.services import auditoria_service

        contrato.monto_mensual = monto
        contrato.fecha_ultimo_ajuste = fecha_vigencia
        registro_ajuste = ContratoAjuste(
            cuenta_id=int(contrato.cuenta_id),
            contrato_id=contrato.id,
            fecha_vigencia=fecha_vigencia,
            monto_anterior=monto_anterior,
            monto_nuevo=monto,
            tipo_indice=simulacion["tipo_ajuste"],
            factor_compuesto=Decimal(str(simulacion["factor_compuesto"])).quantize(
                Decimal("0.000001"), rounding=ROUND_HALF_UP
            ),
            inflacion_acumulada_pct=Decimal(
                str(simulacion["inflacion_acumulada_pct"])
            ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
            meses_evaluados_json=json.dumps(simulacion["periodo_evaluado"]["meses"]),
            aplicado_por_id=usuario_id,
        )
        db.session.add(registro_ajuste)
        auditoria_service.registrar_evento(
            cuenta_id=int(contrato.cuenta_id),
            entidad="contrato",
            entidad_id=contrato.id,
            accion="APLICAR_AJUSTE_IPC",
            usuario_id=usuario_id,
            detalle={
                "monto_anterior": str(monto_anterior),
                "monto_nuevo": str(monto),
                "fecha_vigencia": fecha_vigencia.isoformat(),
                "inflacion_pct": simulacion.get("inflacion_acumulada_pct"),
            },
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    logger.info(
        "Ajuste IPC aplicado (contrato %s): %s -> %s",
        contrato.id, simulacion["monto_anterior"], float(monto),
    )
    return contrato


def listar_ajustes_contrato(
    contrato_id: int, cuenta_id: int | None = None
) -> list[ContratoAjuste]:
    """Lista el historial cronológico de ajustes IPC aplicados a un contrato."""
    from app.services import contrato_service

    contrato = contrato_service.obtener_contrato_por_id(contrato_id, cuenta_id=cuenta_id)
    return (
        ContratoAjuste.query.filter_by(
            contrato_id=contrato.id, cuenta_id=int(contrato.cuenta_id)
        )
        .order_by(ContratoAjuste.fecha_vigencia.asc(), ContratoAjuste.id.asc())
        .all()
    )


def cargar_ajustes_por_contratos(ids_contratos: list[int]) -> dict[int, list[ContratoAjuste]]:
    """Precarga el historial de ajustes IPC por contrato en una sola consulta."""
    ids = sorted({int(cid) for cid in ids_contratos if cid is not None})
    if not ids:
        return {}
    filas = (
        ContratoAjuste.query.filter(ContratoAjuste.contrato_id.in_(ids))
        .order_by(ContratoAjuste.fecha_vigencia.asc(), ContratoAjuste.id.asc())
        .all()
    )
    mapa: dict[int, list[ContratoAjuste]] = {}
    for ajuste in filas:
        mapa.setdefault(int(ajuste.contrato_id), []).append(ajuste)
    return mapa


def canon_vigente_para_periodo(
    contrato,
    periodo: str,
    ajustes_precargados: list | None = None,
) -> Decimal:
    """Retorna el canon vigente aplicable al período YYYY-MM según el historial IPC."""
    canon_actual = Decimal(str(getattr(contrato, "monto_mensual", 0) or 0))
    contrato_id = getattr(contrato, "id", None)
    if contrato_id is None or not periodo or len(str(periodo)) < 7:
        return canon_actual
    try:
        anio, mes = int(str(periodo)[:4]), int(str(periodo)[5:7])
        fecha_periodo = date(anio, mes, 1)
    except (TypeError, ValueError):
        return canon_actual
    if ajustes_precargados is not None:
        ajustes = ajustes_precargados
    else:
        ajustes = (
            ContratoAjuste.query.filter_by(contrato_id=int(contrato_id))
            .order_by(ContratoAjuste.fecha_vigencia.asc(), ContratoAjuste.id.asc())
            .all()
        )
    for ajuste in ajustes:
        if ajuste.fecha_vigencia > fecha_periodo:
            return Decimal(str(ajuste.monto_anterior))
    return canon_actual


def contratos_con_ajuste_pendiente(cuenta_id: int | None = None, fecha_referencia=None) -> list[dict]:
    """Contratos activos que cumplieron el trimestre (para alertas).

    Multi-tenant fail-closed: exige cuenta de sesión resuelta. Sin
    ``cuenta_id`` lanza ValueError (nunca recorre contratos de todos los
    tenants). Incluye tanto los listos para aplicar (índices completos)
    como los que aguardan publicación oficial. Solo lectura: jamás
    modifica montos.
    """
    from app.models.contrato import Contrato

    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    hoy = _normalizar_fecha_referencia(fecha_referencia)
    # Serie de índices en memoria: chequear los meses faltantes de cada
    # contrato no debe costar un SELECT por mes (antes: hasta 3 por contrato).
    periodos_por_tipo: dict[str, set] = {}
    for tipo_indice, periodo_indice in db.session.query(
        IndiceEconomico.tipo, IndiceEconomico.periodo
    ).all():
        periodos_por_tipo.setdefault(
            (tipo_indice or "").strip().upper(), set()
        ).add(periodo_indice)
    consulta = Contrato.query.filter_by(estado="activo", cuenta_id=int(cuenta_id)).options(
        joinedload(Contrato.propiedad), joinedload(Contrato.inquilino)
    )
    pendientes = []
    for contrato in consulta.order_by(Contrato.id.asc()).all():
        try:
            tipo = (getattr(contrato, "tipo_ajuste", None) or "IPC").strip().upper()
            # Frontera del ciclo vencido: si ya pasó, el ajuste está pendiente
            # aunque la proyección a futuro muestre una fecha posterior.
            cursor = estado_ajuste_contrato(contrato, fecha_referencia=hoy)
            if not cursor["ajuste_pendiente"] or cursor["fecha_ajuste_pendiente"] is None:
                continue
            proxima = datetime.strptime(
                cursor["fecha_ajuste_pendiente"], "%Y-%m-%d"
            ).date()
            meses = meses_trimestre(contrato)
            periodos_disponibles = periodos_por_tipo.get(tipo, set())
            faltantes = [
                mes.isoformat()
                for mes in meses
                if mes not in periodos_disponibles
            ]
            propiedad = getattr(contrato, "propiedad", None)
            inquilino = getattr(contrato, "inquilino", None)
            pendientes.append({
                "contrato_id": contrato.id,
                "propiedad_id": contrato.propiedad_id,
                "propiedad_direccion": (
                    formatear_direccion_completa(propiedad)
                    if propiedad is not None
                    else f"Propiedad {contrato.propiedad_id}"
                ),
                "inquilino_id": contrato.inquilino_id,
                "inquilino_nombre": (
                    f"{inquilino.nombre} {inquilino.apellido}".strip()
                    if inquilino is not None
                    else f"ID {contrato.inquilino_id}"
                ),
                "tipo_ajuste": tipo,
                "fecha_base": _base_ajuste(contrato).isoformat(),
                "fecha_proximo_ajuste": proxima.isoformat(),
                "fecha_proximo_ajuste_proyectado": cursor["fecha_proximo_ajuste"],
                "periodos_pendientes": cursor["periodos_pendientes"],
                "periodo_evaluado": [m.isoformat() for m in meses],
                "monto_actual": float(Decimal(str(contrato.monto_mensual))),
                "listo_para_aplicar": not faltantes,
                "meses_faltantes": faltantes,
                "severidad": "amarilla" if faltantes else "roja",
            })
        except ValueError:
            continue
    return pendientes
