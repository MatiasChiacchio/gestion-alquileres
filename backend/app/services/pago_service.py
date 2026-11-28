"""Servicio de dominio para Pagos.

Registra pagos en Decimal asociados exclusivamente a contratos activos,
con validación de período YYYY-MM y medio de pago. Única capa con
commit() y rollback().
"""
import logging
import re
from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from app import db
from app.models.contrato import Contrato
from app.models.pago import Pago
from app.services import secuencia_service
from app.utils import cache_ttl
from app.utils.errores import ConflictoError, NoEncontradoError, ValidacionError
from app.utils.fechas import (
    ahora_utc_naive,
    fecha_local_desde_utc,
    hoy_local,
    periodo_corriente_local,
)
from app.utils.formato import formatear_direccion_completa
from app.utils.validaciones import (
    bloquear_para_escritura,
    convertir_decimal,
    convertir_fecha,
    exigir_cuenta_existente,
    paginar_consulta,
    resolver_cuenta_creacion,
)

logger = logging.getLogger(__name__)

MEDIOS_PAGO = ("efectivo", "transferencia", "deposito", "mercadopago")
CONCEPTOS_PAGO = ("ALQUILER", "DEPOSITO")
ESTADOS_DEPOSITO_TERMINALES = ("DEVUELTO", "RETENIDO", "LIQUIDADO_PARCIAL", "TRANSFERIDO")
_PATRON_PERIODO = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")

# Anti-duplicados manuales (doble click / reintento de red): ventana corta
# en la que un pago idéntico se considera reintento y no cobro nuevo.
VENTANA_ANTIDUPLICADO_MINUTOS = 10
MARCA_PAGO_DUPLICADO = "DUPLICADO"


def _es_vigente(consulta):
    """Restringe una consulta a pagos no anulados (VIGENTE o NULL legacy)."""
    return consulta.filter(or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)))


def _normalizar_clave_idempotencia(clave_idempotencia: str | None) -> str | None:
    """Normaliza X-Idempotency-Key (None si vacía, acotada a 100 caracteres)."""
    if not isinstance(clave_idempotencia, str):
        return None
    limpia = clave_idempotencia.strip()
    return limpia[:100] if limpia else None


def _buscar_por_idempotencia(cuenta_id: int, clave: str | None) -> Pago | None:
    """Busca un pago previamente registrado con la misma clave de idempotencia."""
    if not clave:
        return None
    return Pago.query.filter_by(cuenta_id=int(cuenta_id), idempotency_key=clave).first()


def buscar_pago_duplicado(
    contrato_id: int,
    periodo: str,
    monto_total,
    fecha_pago,
    medio_pago: str,
    cuenta_id: int | None,
    concepto: str = "ALQUILER",
    solo_sin_clave: bool = False,
) -> Pago | None:
    """Retorna el pago idéntico vigente reciente o None (anti doble-click).

    Coincidencia exacta en cuenta, contrato, período, monto total,
    fecha, medio y concepto, creado dentro de VENTANA_ANTIDUPLICADO_MINUTOS.
    Ante parámetros inválidos retorna None (fail-open: no bloquea el cobro).
    """
    try:
        cuenta = int(cuenta_id)
        contrato = int(contrato_id)
        total = Decimal(str(monto_total)).quantize(Decimal("0.01"))
    except (TypeError, ValueError, InvalidOperation, AttributeError):
        return None
    if (
        not isinstance(periodo, str)
        or not _PATRON_PERIODO.match(periodo.strip())
        or not isinstance(fecha_pago, date)
        or isinstance(fecha_pago, datetime)
        or medio_pago not in MEDIOS_PAGO
    ):
        return None
    concepto_normalizado = _validar_concepto(concepto) if concepto else "ALQUILER"
    corte = ahora_utc_naive() - timedelta(minutes=VENTANA_ANTIDUPLICADO_MINUTOS)
    consulta = _es_vigente(
        Pago.query.filter(
            Pago.cuenta_id == cuenta,
            Pago.contrato_id == contrato,
            Pago.periodo == periodo.strip(),
            Pago.monto == total,
            Pago.fecha_pago == fecha_pago,
            Pago.medio_pago == medio_pago,
            Pago.fecha_creacion >= corte,
        )
    )
    if solo_sin_clave:
        consulta = consulta.filter(Pago.idempotency_key.is_(None))
    if concepto_normalizado == "DEPOSITO":
        consulta = consulta.filter(Pago.concepto == "DEPOSITO")
    else:
        # Filas históricas sin concepto (NULL) cuentan como ALQUILER.
        consulta = consulta.filter(or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)))
    return consulta.order_by(Pago.id.asc()).first()


def _exigir_sin_duplicado(
    contrato_id: int,
    periodo: str,
    monto_total: Decimal,
    fecha_pago: date,
    medio_pago: str,
    cuenta_id: int,
    concepto: str,
    clave_idempotencia: str | None,
) -> Pago | None:
    """Aplica la política anti-duplicados: replay idempotente o 409.

    Con `clave_idempotencia` (header X-Idempotency-Key):
    1) Busca coincidencia exacta por `(cuenta_id, idempotency_key)`.
    2) Si no existe aún, tolera el fallback a pagos recientes sin clave
       (compatibilidad con doble-click previo sin header) marcando `_es_replay`.
    Dos pagos distintos con claves de idempotencia diferentes no colisionan.
    Sin clave lanza ValueError con marca DUPLICADO (la ruta lo mapea a 409).
    """
    clave = _normalizar_clave_idempotencia(clave_idempotencia)
    if clave:
        previo_clave = _buscar_por_idempotencia(cuenta_id, clave)
        if previo_clave is not None:
            previo_clave._es_replay = True
            return previo_clave
        duplicado_legacy = buscar_pago_duplicado(
            contrato_id, periodo, monto_total, fecha_pago,
            medio_pago, cuenta_id, concepto, solo_sin_clave=True,
        )
        if duplicado_legacy is not None:
            duplicado_legacy._es_replay = True
            return duplicado_legacy
        return None

    duplicado = buscar_pago_duplicado(
        contrato_id, periodo, monto_total, fecha_pago,
        medio_pago, cuenta_id, concepto, solo_sin_clave=False,
    )
    if duplicado is None:
        return None
    raise ValueError(
        f"{MARCA_PAGO_DUPLICADO}: ya existe el pago #{duplicado.id} para el "
        f"contrato {contrato_id} en {periodo} con el mismo monto y fecha. "
        f"Si fue un doble click, el cobro ya quedó registrado."
    )


def _convertir_monto(valor) -> Decimal:
    """Convierte un monto a Decimal(12, 2) finito sin usar float."""
    return convertir_decimal(
        valor,
        "El monto",
        mensaje_obligatorio="El monto es obligatorio.",
        mensaje_invalido="El monto debe ser un número válido con hasta 2 decimales.",
        mensaje_rango="El monto debe ser mayor a cero.",
    )


def _convertir_fecha_pago(valor) -> date:
    """Acepta date o cadena YYYY-MM-DD y retorna date."""
    return convertir_fecha(valor, "La fecha de pago")


def _validar_periodo(periodo) -> str:
    """Valida el período de facturación con formato YYYY-MM."""
    if not isinstance(periodo, str) or not _PATRON_PERIODO.match(periodo.strip()):
        raise ValueError("El período debe tener formato YYYY-MM (ej. 2026-09).")
    return periodo.strip()


def _validar_medio_pago(medio_pago) -> str:
    """Valida que el medio de pago sea uno de los permitidos."""
    if medio_pago not in MEDIOS_PAGO:
        raise ValueError(f"Medio de pago inválido. Permitidos: {', '.join(MEDIOS_PAGO)}.")
    return medio_pago


def _validar_concepto(concepto) -> str:
    """Normaliza el concepto del cobro (default ALQUILER).

    ALQUILER: canon mensual con mora por día de vencimiento.
    DEPOSITO: garantía sin mora ni devengamiento por período.
    """
    if concepto is None or (isinstance(concepto, str) and not concepto.strip()):
        return "ALQUILER"
    if isinstance(concepto, str) and concepto.strip().upper() in CONCEPTOS_PAGO:
        return concepto.strip().upper()
    raise ValueError(f"Concepto inválido. Permitidos: {', '.join(CONCEPTOS_PAGO)}.")


def _es_alquiler(consulta):
    """Restringe una consulta de pagos al canon mensual.

    Los cobros de depósito (concepto DEPOSITO) nunca integran saldos,
    mora ni bandejas de alquiler. Las filas históricas sin concepto
    (NULL, previas a la migración) se tratan como ALQUILER.
    """
    return consulta.filter(or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)))


def _normalizar_incluir_mora(valor) -> bool:
    """Normaliza el flag opt-in del recargo por mora (default True).

    Acepta bool, enteros 0/1 y cadenas true/false/si/no/1/0; ausente o
    None conserva el comportamiento histórico (mora incluida).
    """
    if valor is None:
        return True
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
    raise ValueError("El campo 'incluir_mora' debe ser verdadero o falso.")


_resolver_cuenta_creacion = resolver_cuenta_creacion
_exigir_cuenta_existente = exigir_cuenta_existente


def _exigir_contrato_para_cobro(
    contrato_id: int,
    cuenta_id: int | None = None,
    periodo_normalizado: str | None = None,
    *,
    permitir_cerrado_en_vigencia: bool = False,
    bloquear: bool = True,
) -> Contrato:
    """Valida pertenencia, vigencia del período y bloqueo transaccional del contrato."""
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    consulta = Contrato.query.filter_by(id=contrato_id, cuenta_id=int(cuenta_id))
    if bloquear:
        consulta = bloquear_para_escritura(consulta)
    contrato = consulta.first()
    if contrato is None:
        raise NoEncontradoError(f"Contrato con id {contrato_id} no encontrado.")

    inicio = _fecha_inicio_contrato(contrato)
    if contrato.estado == "activo":
        if periodo_normalizado and inicio is not None and periodo_normalizado < inicio.strftime("%Y-%m"):
            raise ValidacionError(
                f"No se pueden registrar pagos para el período {periodo_normalizado}: "
                f"es anterior al inicio del contrato ({inicio.strftime('%Y-%m')})."
            )
        return contrato

    if permitir_cerrado_en_vigencia and contrato.estado in ("finalizado", "rescindido"):
        if not periodo_normalizado:
            raise ValidacionError("El período es obligatorio para cobrar deudas atrasadas.")
        if inicio is not None and periodo_normalizado < inicio.strftime("%Y-%m"):
            raise ValidacionError(
                f"El período {periodo_normalizado} es anterior al inicio del contrato "
                f"({inicio.strftime('%Y-%m')})."
            )
        fin_ref = (
            contrato.fecha_rescision
            if contrato.estado == "rescindido" and getattr(contrato, "fecha_rescision", None)
            else getattr(contrato, "fecha_fin", None)
        )
        if isinstance(fin_ref, datetime):
            fin_ref = fin_ref.date()
        elif isinstance(fin_ref, str):
            try:
                fin_ref = datetime.strptime(fin_ref.strip()[:10], "%Y-%m-%d").date()
            except ValueError:
                fin_ref = None
        if fin_ref is not None and periodo_normalizado > fin_ref.strftime("%Y-%m"):
            raise ValidacionError(
                f"Solo se pueden cobrar períodos dentro de la vigencia del contrato "
                f"(hasta {fin_ref.strftime('%Y-%m')})."
            )
        return contrato

    raise ValidacionError(
        f"Solo se pueden registrar pagos en contratos activos "
        f"(estado actual: {contrato.estado})."
    )


def _exigir_contrato_activo(contrato_id: int, cuenta_id: int | None = None) -> Contrato:
    """Retorna el contrato si existe, pertenece a la cuenta y está activo."""
    return _exigir_contrato_para_cobro(
        contrato_id,
        cuenta_id=cuenta_id,
        permitir_cerrado_en_vigencia=False,
        bloquear=True,
    )


def fecha_vencimiento_periodo(periodo: str, dia_pago) -> date:
    """Vencimiento año-mes-día_pago (recortado al último día del mes)."""
    anio, mes = int(periodo[:4]), int(periodo[5:7])
    try:
        dia = int(dia_pago or 10)
    except (TypeError, ValueError):
        dia = 10
    return date(anio, mes, min(max(dia, 1), monthrange(anio, mes)[1]))


def _fecha_inicio_contrato(contrato) -> date | None:
    """Normaliza la fecha_inicio del contrato a date (sin desfases de zona).

    Acepta date, datetime o cadena YYYY-MM-DD; retorna None si no hay
    un valor interpretable.
    """
    inicio = getattr(contrato, "fecha_inicio", None)
    if inicio is None:
        return None
    if isinstance(inicio, datetime):
        return inicio.date()
    if isinstance(inicio, date):
        return inicio
    if isinstance(inicio, str):
        try:
            return datetime.strptime(inicio.strip(), "%Y-%m-%d").date()
        except ValueError:
            return None
    return None


def _fecha_creacion_contrato(contrato) -> date | None:
    """Fecha (día) en que el contrato se registró en el sistema.

    Es la referencia del onboarding: permite no devengar mora por días
    previos a la carga del contrato. Normaliza datetime/date/str y retorna
    None cuando no hay un valor interpretable.
    """
    creado = getattr(contrato, "fecha_creacion", None)
    if creado is None:
        return None
    if isinstance(creado, datetime):
        return fecha_local_desde_utc(creado)
    if isinstance(creado, date):
        return creado
    if isinstance(creado, str):
        try:
            return datetime.strptime(creado.strip()[:10], "%Y-%m-%d").date()
        except ValueError:
            return None
    return None


def _direccion_propiedad(propiedad, propiedad_id) -> str:
    """Dirección legible con unidad (piso/dpto/torre) o fallback por id."""
    if propiedad is None:
        return f"Propiedad {propiedad_id}"
    return formatear_direccion_completa(propiedad) or f"Propiedad {propiedad_id}"


def _dia_pago_normalizado(contrato) -> int:
    """Día de pago pactado como entero >= 1 (fallback 10)."""
    try:
        return max(int(getattr(contrato, "dia_pago", None) or 10), 1)
    except (TypeError, ValueError):
        return 10


def _ultimo_dia_mes(periodo: str) -> date:
    """Último día calendario del mes del período (gracia de alta)."""
    anio, mes = int(periodo[:4]), int(periodo[5:7])
    return date(anio, mes, monthrange(anio, mes)[1])


def _es_mes_alta_con_gracia(contrato, periodo: str, inicio: date | None) -> bool:
    """Detecta el mes de alta con cobro proporcional y gracia hasta fin de mes.

    El ciclo formal con día de corte rige desde el mes siguiente; todo mes
    de alta con inicio posterior al día 1 (`inicio.day > 1`) se liquida
    proporcional por días ocupados y goza de gracia hasta fin de mes (el
    contrato no puede vencer pocos días después de la firma ni generar
    mora anticipada si el ingreso cae cerca o después del día pactado).
    Pasado ese vencimiento de gracia, la mora se computa de forma
    estándar contra el último día del mes.
    """
    if inicio is None:
        return False
    if periodo != inicio.strftime("%Y-%m"):
        return False
    return inicio.day > 1


def _expensas_mensuales(contrato) -> Decimal:
    """Expensas a cargo del inquilino según la propiedad del contrato.

    Lee `contrato.propiedad.expensas` (None/ausente → $0.00) con fallback
    a consulta por `propiedad_id` cuando la relación no está cargada.
    Siempre retorna Decimal(12, 2) no negativo, sin usar float.
    """
    bruto = None
    try:
        propiedad = getattr(contrato, "propiedad", None)
        bruto = getattr(propiedad, "expensas", None) if propiedad is not None else None
    except Exception:
        bruto = None
    if bruto is None:
        try:
            from app.models.propiedad import Propiedad

            propiedad_id = getattr(contrato, "propiedad_id", None)
            if propiedad_id is not None:
                prop = db.session.get(Propiedad, int(propiedad_id))
                bruto = getattr(prop, "expensas", None) if prop is not None else None
        except Exception:
            bruto = None
    if bruto is None:
        return Decimal("0.00")
    try:
        expensas = Decimal(str(bruto)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        return Decimal("0.00")
    if expensas < Decimal("0.00"):
        return Decimal("0.00")
    return expensas


def _cargar_snapshots_por_contratos(
    ids_contratos: list[int],
    periodos: list[str] | None = None,
) -> dict[tuple[int, str], Pago]:
    """Precarga el primer snapshot contable vigente por (contrato_id, periodo)."""
    ids = sorted({int(cid) for cid in ids_contratos if cid is not None})
    if not ids:
        return {}
    consulta = _es_vigente(
        _es_alquiler(
            Pago.query.filter(
                Pago.contrato_id.in_(ids),
                Pago.total_pactado_snapshot.isnot(None),
            )
        )
    )
    if periodos is not None:
        lista_periodos = sorted({str(p) for p in periodos if p})
        if not lista_periodos:
            return {}
        consulta = consulta.filter(Pago.periodo.in_(lista_periodos))
    filas = consulta.order_by(Pago.id.asc()).all()
    mapa: dict[tuple[int, str], Pago] = {}
    for pago in filas:
        clave = (int(pago.contrato_id), str(pago.periodo))
        mapa.setdefault(clave, pago)
    return mapa


def _desglose_pactado_periodo(
    contrato,
    periodo: str,
    *,
    usar_snapshot_vigente: bool = True,
    snapshots_mapa: dict[tuple[int, str], Pago] | None = None,
    ajustes_mapa: dict[int, list] | None = None,
) -> dict:
    """Desglose exigible del período: snapshot -> canon histórico + expensas.

    Cuando existe al menos un pago VIGENTE en el período con snapshot contable
    guardado, respeta esos montos pactados congelados (inmutabilidad frente a
    aumentos posteriores de expensas o ajustes IPC). Si aún no hay snapshot,
    consulta el canon vigente histórico según `contrato_ajustes`.
    """
    from app.services import ajuste_service

    contrato_id = getattr(contrato, "id", None)
    ajustes_precargados = (
        ajustes_mapa.get(int(contrato_id), [])
        if ajustes_mapa is not None and contrato_id is not None
        else None
    )
    if usar_snapshot_vigente and contrato_id is not None:
        if snapshots_mapa is not None:
            snap = snapshots_mapa.get((int(contrato_id), periodo))
        else:
            try:
                snap = (
                    _es_vigente(
                        _es_alquiler(
                            Pago.query.filter(
                                Pago.contrato_id == int(contrato_id),
                                Pago.periodo == periodo,
                                Pago.total_pactado_snapshot.isnot(None),
                            )
                        )
                    )
                    .order_by(Pago.id.asc())
                    .first()
                )
            except Exception:
                snap = None
        if snap is not None:
            canon_snap = Decimal(str(snap.canon_pactado_snapshot or 0)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            exp_snap = Decimal(str(snap.expensas_snapshot or 0)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            total_snap = Decimal(str(snap.total_pactado_snapshot)).quantize(
                Decimal("0.01"), rounding=ROUND_HALF_UP
            )
            es_prop = bool(snap.es_proporcional_snapshot)
            canon_mensual = (
                ajuste_service.canon_vigente_para_periodo(
                    contrato, periodo, ajustes_precargados=ajustes_precargados
                )
                if es_prop
                else canon_snap
            )
            return {
                "canon_mensual": canon_mensual,
                "expensas_mensuales": exp_snap if not es_prop else _expensas_mensuales(contrato),
                "monto_canon": canon_snap,
                "monto_expensas": exp_snap,
                "total": total_snap,
                "es_proporcional": es_prop,
                "dias_mes": None,
                "dias_ocupados": None,
            }

    canon_mensual = ajuste_service.canon_vigente_para_periodo(
        contrato, periodo, ajustes_precargados=ajustes_precargados
    )
    expensas_mensuales = _expensas_mensuales(contrato)
    inicio = _fecha_inicio_contrato(contrato)
    if inicio is None or periodo != inicio.strftime("%Y-%m"):
        total = canon_mensual + expensas_mensuales
        return {
            "canon_mensual": canon_mensual,
            "expensas_mensuales": expensas_mensuales,
            "monto_canon": canon_mensual,
            "monto_expensas": expensas_mensuales,
            "total": total,
            "es_proporcional": False,
            "dias_mes": None,
            "dias_ocupados": None,
        }
    if inicio.day <= 1:
        total = canon_mensual + expensas_mensuales
        return {
            "canon_mensual": canon_mensual,
            "expensas_mensuales": expensas_mensuales,
            "monto_canon": canon_mensual,
            "monto_expensas": expensas_mensuales,
            "total": total,
            "es_proporcional": False,
            "dias_mes": monthrange(inicio.year, inicio.month)[1],
            "dias_ocupados": monthrange(inicio.year, inicio.month)[1],
        }
    dias_mes = monthrange(inicio.year, inicio.month)[1]
    dias_ocupados = (dias_mes - inicio.day) + 1
    canon_prop = (canon_mensual / dias_mes * dias_ocupados).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    if expensas_mensuales > Decimal("0.00"):
        expensas_prop = (expensas_mensuales / dias_mes * dias_ocupados).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
    else:
        expensas_prop = Decimal("0.00")
    return {
        "canon_mensual": canon_mensual,
        "expensas_mensuales": expensas_mensuales,
        "monto_canon": canon_prop,
        "monto_expensas": expensas_prop,
        "total": canon_prop + expensas_prop,
        "es_proporcional": True,
        "dias_mes": dias_mes,
        "dias_ocupados": dias_ocupados,
    }


def _canon_pactado_periodo(
    contrato,
    periodo: str,
    snapshots_mapa: dict[tuple[int, str], Pago] | None = None,
    ajustes_mapa: dict[int, list] | None = None,
) -> Decimal:
    """Total exigible del período: canon + expensas, proporcional si es alta.

    Si el contrato inicia después del día 1 dentro de su mes de alta,
    el primer período solo exige los días ocupados incluyendo el día de
    inicio (`dias_ocupados = dias_mes - fecha_inicio.day + 1`):
    total_proporcional = canon_proporcional + expensas_proporcionales,
    donde cada componente es `round(componente_mensual / dias_mes *
    dias_ocupados, 2)`. En cualquier otro caso rige el total mensual
    completo (canon + expensas). Sin expensas equivale al canon histórico.
    """
    return _desglose_pactado_periodo(
        contrato,
        periodo,
        snapshots_mapa=snapshots_mapa,
        ajustes_mapa=ajustes_mapa,
    )["total"]


def calcular_mora(contrato: Contrato, periodo: str, fecha_liquidacion: date) -> dict:
    """Días de atraso e interés punitorio del período a la fecha dada.

    interes = base * (tasa / 100) * días, con Decimal y redondeo bancario.

    Si el contrato inicia después del día 1 en el mes del período
    evaluado, el primer período formal arranca el mes siguiente: el mes
    de alta tiene gracia hasta fin de mes (vencimiento = último día del
    mes), de modo que un ingreso cercano o posterior al día pactado no
    genera mora anticipada. Los días de retraso se computan de forma
    estándar contra ese vencimiento: liquidar en o antes de la fecha de
    gracia da 0 días; liquidar después computa exactamente los días de
    exceso. El vencimiento regular con día de corte pactado rige desde
    el primer mes completo posterior.

    Onboarding / migración: si el contrato se registró en el sistema
    (``fecha_creacion``) durante el mismo período evaluado y **después**
    del vencimiento pactado, la mora no se devenga por los días previos
    al alta (``mora_desde`` = fecha de carga). Así un contrato cargado
    fuera de término no nace con días de mora retroactivos ni recargos
    masivos: comienza a devengar de forma normal desde el alta.
    """
    inicio = _fecha_inicio_contrato(contrato)
    if _es_mes_alta_con_gracia(contrato, periodo, inicio):
        vencimiento = _ultimo_dia_mes(periodo)
    else:
        vencimiento = fecha_vencimiento_periodo(
            periodo, _dia_pago_normalizado(contrato)
        )
        if inicio is not None and vencimiento < inicio:
            vencimiento = inicio
    creado = _fecha_creacion_contrato(contrato)
    mora_desde = vencimiento
    exento_alta = False
    if (
        creado is not None
        and periodo == creado.strftime("%Y-%m")
        and creado > vencimiento
        and fecha_liquidacion >= creado
    ):
        mora_desde = creado
        exento_alta = True
    dias_retraso = max(0, (fecha_liquidacion - mora_desde).days)
    tasa = Decimal(str(getattr(contrato, "porcentaje_mora_diaria", 0) or 0))
    return {
        "fecha_vencimiento": vencimiento,
        "mora_desde": mora_desde,
        "dias_retraso": dias_retraso,
        "tasa_mora_diaria": tasa,
        # True cuando la mora arrancó en el alta por onboarding (nunca por
        # días previos a la carga del contrato).
        "exento_mora_retroactiva": exento_alta,
    }


def _interes_mora(monto_base: Decimal, tasa_diaria: Decimal, dias: int) -> Decimal:
    """Aplica la fórmula de punitorios con precisión Decimal(12, 2).

    Si el saldo base es menor o igual a cero, la mora es $0.00 aunque
    haya días de atraso (cuota totalmente saldada en fecha).
    """
    if dias <= 0 or tasa_diaria <= Decimal("0") or monto_base <= Decimal("0"):
        return Decimal("0.00")
    return (monto_base * tasa_diaria / Decimal("100") * dias).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )


def _saldo_base_mora(
    contrato: Contrato, periodo: str, excluir_pago_id: int | None = None
) -> Decimal:
    """Saldo de capital sobre el que se devenga la mora del período.

    Saldo Base = max(0.00, total_pactado - pagos_base_acreditados), donde
    el total pactado es canon + expensas del período (proporcional si es
    el mes de alta). Solo las bases cubren el total; el interés punitorio
    es un extra que no integra el saldo. Si el período está totalmente
    saldado, retorna Decimal("0.00") y la mora resultante es $0.
    """
    canon = _canon_pactado_periodo(contrato, periodo)
    abonado = _total_abonado_periodo(contrato.id, periodo, excluir_pago_id)
    saldo = canon - abonado
    if saldo < Decimal("0.00"):
        saldo = Decimal("0.00")
    return saldo


def listar_pagos(
    contrato_id: int | None = None,
    periodo: str | None = None,
    cuenta_id: int | None = None,
    concepto: str | None = None,
    incluir_anulados: bool = False,
    pagina: int | None = None,
    por_pagina: int | None = None,
):
    """Lista pagos de la cuenta; por defecto excluye los anulados."""
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    consulta = Pago.query
    cuenta = int(cuenta_id)
    if contrato_id is not None:
        contrato = Contrato.query.filter_by(id=contrato_id, cuenta_id=cuenta).first()
        if contrato is None:
            raise NoEncontradoError(f"Contrato con id {contrato_id} no encontrado.")
    consulta = consulta.filter_by(cuenta_id=cuenta)
    if not incluir_anulados:
        consulta = _es_vigente(consulta)
    if contrato_id is not None:
        consulta = consulta.filter_by(contrato_id=contrato_id)
    if periodo is not None:
        consulta = consulta.filter_by(periodo=_validar_periodo(periodo))
    if concepto is not None and (isinstance(concepto, str) and concepto.strip()):
        consulta = consulta.filter_by(concepto=_validar_concepto(concepto))
    consulta = consulta.order_by(Pago.fecha_pago.desc(), Pago.id.desc())
    if pagina is not None or por_pagina is not None:
        items, meta = paginar_consulta(consulta, int(pagina or 1), int(por_pagina or 50))
        return {"items": items, "meta": meta}
    return consulta.all()


def _total_abonado_periodo(
    contrato_id: int, periodo: str, excluir_pago_id: int | None = None
) -> Decimal:
    """Suma las bases de ALQUILER vigentes (monto menos interés) de contrato+período."""
    consulta = _es_vigente(
        _es_alquiler(
            db.session.query(
                func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0)
            ).filter(
                Pago.contrato_id == contrato_id,
                Pago.periodo == periodo,
            )
        )
    )
    if excluir_pago_id is not None:
        consulta = consulta.filter(Pago.id != excluir_pago_id)
    return Decimal(str(consulta.scalar() or 0))


def _sumas_alquiler_por_contrato(contrato_ids, periodo: str) -> dict[int, Decimal]:
    """Batch de `_total_abonado_periodo`: bases vigentes de ALQUILER por contrato."""
    ids = [int(c) for c in contrato_ids]
    if not ids:
        return {}
    consulta = _es_vigente(
        _es_alquiler(
            db.session.query(
                Pago.contrato_id,
                func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0),
            ).filter(
                Pago.contrato_id.in_(ids),
                Pago.periodo == periodo,
            )
        )
    ).group_by(Pago.contrato_id)
    return {int(cid): Decimal(str(total or 0)) for cid, total in consulta.all()}


def _sumas_deposito_por_contrato(contrato_ids) -> dict[int, Decimal]:
    """Batch de `_total_deposito_cobrado`: bases vigentes + custodia transferida."""
    ids = [int(c) for c in contrato_ids]
    if not ids:
        return {}
    consulta = _es_vigente(
        db.session.query(
            Pago.contrato_id,
            func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0),
        ).filter(
            Pago.contrato_id.in_(ids),
            Pago.concepto == "DEPOSITO",
        )
    ).group_by(Pago.contrato_id)
    totales = {int(cid): Decimal(str(total or 0)) for cid, total in consulta.all()}
    transferidos = (
        db.session.query(Contrato.id, Contrato.deposito_origen_monto)
        .filter(
            Contrato.id.in_(ids),
            Contrato.deposito_origen_monto.isnot(None),
        )
        .all()
    )
    for cid, origen in transferidos:
        if origen is not None:
            totales[int(cid)] = totales.get(int(cid), Decimal("0.00")) + Decimal(
                str(origen)
            )
    return totales


def _validar_saldo_disponible(
    contrato: Contrato,
    periodo: str,
    nuevo_monto: Decimal,
    excluir_pago_id: int | None = None,
) -> None:
    """Exige que el período no esté saldado y que el monto no exceda el saldo.

    El saldo es el total pactado (canon + expensas, proporcional si es el
    mes de alta) menos las bases ya acreditadas.
    """
    canon_pactado = _canon_pactado_periodo(contrato, periodo)
    total_previo = _total_abonado_periodo(contrato.id, periodo, excluir_pago_id)
    saldo_pendiente = canon_pactado - total_previo
    if saldo_pendiente <= Decimal("0.00"):
        raise ValueError(
            f"El período {periodo} ya se encuentra totalmente saldado "
            f"(Monto pactado: ${canon_pactado:,.2f})."
        )
    if nuevo_monto > saldo_pendiente:
        raise ValueError(
            f"El monto ingresado (${nuevo_monto:,.2f}) excede el saldo "
            f"pendiente (${saldo_pendiente:,.2f}) para el período {periodo}."
        )


def obtener_estado_saldo(
    contrato_id: int,
    periodo: str,
    cuenta_id: int | None = None,
    fecha_liquidacion: date | str | None = None,
) -> dict:
    """Retorna total, acumulado, saldo, vencimiento y mora estimada (RF05).

    El total pactado es canon + expensas (proporcional si es el mes de
    alta). La mora se devenga exclusivamente sobre el saldo de capital
    pendiente (total menos bases acreditadas), nunca sobre el nominal
    original: los parciales pagados en fecha reducen la base punible.
    `fecha_liquidacion` permite liquidar a una fecha dada (default: hoy)
    y acepta date o cadena YYYY-MM-DD.
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    contrato = Contrato.query.filter_by(
        id=contrato_id, cuenta_id=int(cuenta_id)
    ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    periodo_normalizado = _validar_periodo(periodo)
    if fecha_liquidacion is None:
        fecha_corte = hoy_local()
    elif isinstance(fecha_liquidacion, str):
        fecha_corte = _convertir_fecha_pago(fecha_liquidacion)
    elif isinstance(fecha_liquidacion, datetime):
        fecha_corte = fecha_liquidacion.date()
    elif isinstance(fecha_liquidacion, date):
        fecha_corte = fecha_liquidacion
    else:
        raise ValueError("La fecha de liquidación debe tener formato YYYY-MM-DD.")
    canon_pactado = _canon_pactado_periodo(contrato, periodo_normalizado)
    desglose = _desglose_pactado_periodo(contrato, periodo_normalizado)
    total_abonado = _total_abonado_periodo(contrato.id, periodo_normalizado)
    saldo_restante = _saldo_base_mora(contrato, periodo_normalizado)
    mora = calcular_mora(contrato, periodo_normalizado, fecha_corte)
    interes_estimado = _interes_mora(saldo_restante, mora["tasa_mora_diaria"], mora["dias_retraso"])
    return {
        "contrato_id": contrato.id,
        "periodo": periodo_normalizado,
        "canon_pactado": float(canon_pactado),
        "total_abonado": float(total_abonado),
        "saldo_restante": float(saldo_restante),
        "estado_periodo": "completo" if saldo_restante == Decimal("0.00") else "parcial",
        "dia_pago": int(contrato.dia_pago or 10),
        "porcentaje_mora_diaria": float(contrato.porcentaje_mora_diaria or 0),
        "fecha_vencimiento": mora["fecha_vencimiento"].isoformat(),
        "mora_desde": mora["mora_desde"].isoformat(),
        "exento_mora_retroactiva": bool(mora["exento_mora_retroactiva"]),
        "dias_retraso": mora["dias_retraso"],
        "interes_estimado": float(interes_estimado),
        "total_estimado": float(saldo_restante + interes_estimado),
        # Desglose de liquidación sobre saldo insoluto.
        "monto_original": float(canon_pactado),
        "total_pagado": float(total_abonado),
        "saldo_capital_pendiente": float(saldo_restante),
        "mora_calculada": float(interes_estimado),
        "total_a_pagar": float(saldo_restante + interes_estimado),
        # Desglose canon vs expensas (proporcional si es el mes de alta).
        "canon_mensual": float(desglose["canon_mensual"]),
        "expensas_mensuales": float(desglose["expensas_mensuales"]),
        "monto_canon": float(desglose["monto_canon"]),
        "monto_expensas": float(desglose["monto_expensas"]),
        "monto_total_sugerido": float(saldo_restante + interes_estimado),
        "es_proporcional": bool(desglose["es_proporcional"]),
        "dias_mes": desglose["dias_mes"],
        "dias_ocupados": desglose["dias_ocupados"],
    }


def periodo_corriente() -> str:
    """Retorna el período actual en formato YYYY-MM según la zona horaria local."""
    return periodo_corriente_local()


def listar_cobros_pendientes(periodo: str | None = None, cuenta_id: int | None = None) -> dict:
    """Bandeja operativa de cobranzas del período (contratos activos con saldo).

    Para cada contrato activo calcula el total base (canon + expensas,
    proporcional si es el mes de alta), pagos base ya registrados,
    saldo_pendiente = max(0, total - pagos_base) y, si hay saldo, estima
    días de mora e interés punitorio a la fecha actual. Solo retorna filas
    con saldo_pendiente > 0. Además incluye una fila por depósito en
    garantía con saldo (concepto DEPOSITO, sin período ni mora) para que
    el operador lo impute desde Cobros. No persiste nada; reutiliza RF05
    y mora Decimal. Con cuenta_id solo considera contratos de esa cuenta.

    Cada fila ALQUILER trae el desglose `monto_canon`, `monto_expensas`
    y `monto_total_sugerido` (saldo + mora) además de los históricos
    `canon_base` (total pactado) y `total_estimado` por compatibilidad.
    Cada fila trae `concepto` ("ALQUILER" o "DEPOSITO") para diferenciar
    el canon mensual de la garantía en la interfaz.
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    periodo_normalizado = _validar_periodo(periodo) if periodo else periodo_corriente()
    # Bandeja agregada de toda la cartera: se cachea el resultado serializado
    # (TTL corto, invalidado en cada commit).
    clave_cache = ("cobros", int(cuenta_id), periodo_normalizado)
    memo = cache_ttl.obtener(clave_cache)
    if memo is not None:
        return memo
    hoy = hoy_local()
    consulta = Contrato.query.filter_by(estado="activo")
    consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    # Carga anticipada de las relaciones usadas por fila (inquilino/propiedad)
    # para no disparar un SELECT por contrato al serializar la bandeja.
    contratos = (
        consulta.order_by(Contrato.id.asc())
        .options(joinedload(Contrato.inquilino), joinedload(Contrato.propiedad))
        .all()
    )
    # Batch de agregados y snapshots: evita N+1 en bandejas de cobros grandes.
    from app.services import ajuste_service

    ids_contratos = [contrato.id for contrato in contratos]
    sumas_alquiler = _sumas_alquiler_por_contrato(ids_contratos, periodo_normalizado)
    sumas_deposito = _sumas_deposito_por_contrato(ids_contratos)
    snapshots_mapa = _cargar_snapshots_por_contratos(ids_contratos, [periodo_normalizado])
    ajustes_mapa = ajuste_service.cargar_ajustes_por_contratos(ids_contratos)
    pendientes = []
    for contrato in contratos:
        # El contrato aún no existía en el período evaluado: no genera cobro.
        inicio = _fecha_inicio_contrato(contrato)
        if inicio is not None and periodo_normalizado < inicio.strftime("%Y-%m"):
            continue
        inquilino = contrato.inquilino
        propiedad = contrato.propiedad
        nombre_inquilino = (
            f"{inquilino.nombre} {inquilino.apellido}".strip()
            if inquilino is not None
            else f"Inquilino {contrato.inquilino_id}"
        )
        base_fila = {
            "contrato_id": contrato.id,
            "contrato_numero": getattr(contrato, "numero", None),
            "inquilino_id": contrato.inquilino_id,
            "inquilino_nombre": nombre_inquilino,
            "inquilino_telefono": inquilino.telefono if inquilino is not None else None,
            "inquilino_email": (inquilino.email or "").strip() if inquilino is not None else "",
            "propiedad_id": contrato.propiedad_id,
            # Dirección con la unidad (piso/dpto/torre): cada unidad de un
            # mismo domicilio base (ej. "Moreno 1090") queda identificable.
            "propiedad_direccion": _direccion_propiedad(propiedad, contrato.propiedad_id),
            "propiedad_piso": getattr(propiedad, "piso", None) if propiedad is not None else None,
            "propiedad_numero_depto": (
                getattr(propiedad, "numero_depto", None) if propiedad is not None else None
            ),
            "propiedad_torre": getattr(propiedad, "torre", None) if propiedad is not None else None,
            "propiedad_tipo": getattr(propiedad, "tipo", None) if propiedad is not None else None,
        }
        # 1) Total mensual del período: canon + expensas (con mora a hoy).
        desglose = _desglose_pactado_periodo(
            contrato,
            periodo_normalizado,
            snapshots_mapa=snapshots_mapa,
            ajustes_mapa=ajustes_mapa,
        )
        canon_base = desglose["total"]
        pagos_base = sumas_alquiler.get(contrato.id, Decimal("0.00"))
        saldo_pendiente = canon_base - pagos_base
        if saldo_pendiente > Decimal("0.00"):
            mora = calcular_mora(contrato, periodo_normalizado, hoy)
            interes_estimado = _interes_mora(
                saldo_pendiente, mora["tasa_mora_diaria"], mora["dias_retraso"]
            )
            pendientes.append(
                {
                    **base_fila,
                    "concepto": "ALQUILER",
                    "periodo": periodo_normalizado,
                    "dia_pago": int(contrato.dia_pago or 10),
                    "fecha_vencimiento": mora["fecha_vencimiento"].isoformat(),
                    "mora_desde": mora["mora_desde"].isoformat(),
                    "exento_mora_retroactiva": bool(mora["exento_mora_retroactiva"]),
                    "canon_base": float(canon_base),
                    "total_abonado_base": float(pagos_base),
                    "saldo_pendiente": float(saldo_pendiente),
                    "dias_retraso": mora["dias_retraso"],
                    "porcentaje_mora_diaria": float(mora["tasa_mora_diaria"]),
                    "interes_mora_estimado": float(interes_estimado),
                    "total_estimado": float(saldo_pendiente + interes_estimado),
                    # Desglose canon vs expensas para la UI de cobros.
                    "canon_mensual": float(desglose["canon_mensual"]),
                    "expensas_mensuales": float(desglose["expensas_mensuales"]),
                    "monto_canon": float(desglose["monto_canon"]),
                    "monto_expensas": float(desglose["monto_expensas"]),
                    "monto_total_sugerido": float(saldo_pendiente + interes_estimado),
                    "es_proporcional": bool(desglose["es_proporcional"]),
                    "dias_mes": desglose["dias_mes"],
                    "dias_ocupados": desglose["dias_ocupados"],
                }
            )
        # 2) Depósito en garantía con saldo (sin período ni mora): se cobra
        # desde la misma bandeja con concepto DEPOSITO. Los estados
        # terminales no admiten más cobros.
        if getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES:
            continue
        try:
            deposito_exigible = _monto_deposito_exigible(contrato)
        except ValueError:
            continue
        deposito_cobrado = sumas_deposito.get(contrato.id, Decimal("0.00"))
        saldo_deposito = deposito_exigible - deposito_cobrado
        if saldo_deposito > Decimal("0.00"):
            pendientes.append(
                {
                    **base_fila,
                    "concepto": "DEPOSITO",
                    "periodo": None,
                    "dia_pago": None,
                    "fecha_vencimiento": None,
                    "canon_base": float(deposito_exigible),
                    "total_abonado_base": float(deposito_cobrado),
                    "saldo_pendiente": float(saldo_deposito),
                    "dias_retraso": 0,
                    "porcentaje_mora_diaria": 0.0,
                    "interes_mora_estimado": 0.0,
                    "total_estimado": float(saldo_deposito),
                    "deposito_monto": float(deposito_exigible),
                    "deposito_estado": contrato.deposito_estado,
                }
            )
    resultado = {"periodo": periodo_normalizado, "pendientes": pendientes}
    cache_ttl.guardar(clave_cache, resultado)
    return resultado


def obtener_pago_por_id(
    pago_id: int,
    cuenta_id: int | None = None,
    incluir_anulados: bool = False,
) -> Pago:
    """Obtiene un pago por id o lanza ValueError si no existe o fue anulado.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id retorna por id (excepción de recibo público por token).
    """
    if cuenta_id is None:
        pago = db.session.get(Pago, pago_id)
    else:
        pago = Pago.query.filter_by(id=pago_id, cuenta_id=int(cuenta_id)).first()
    if pago is None:
        raise ValueError(f"Pago con id {pago_id} no encontrado.")
    if not incluir_anulados and (pago.estado or "VIGENTE") == "ANULADO":
        raise ValueError(f"Pago con id {pago_id} no encontrado.")
    return pago


def obtener_pago_por_mp_payment_id(mp_payment_id: str | None) -> Pago | None:
    """Retorna el pago conciliado con ese payment_id de Mercado Pago o None.

    Clave de idempotencia del webhook: ante reintentos se responde 200 sin
    duplicar el recibo.
    """
    identificador = (mp_payment_id or "").strip() if isinstance(mp_payment_id, str) else ""
    if not identificador:
        return None
    return Pago.query.filter_by(mp_payment_id=identificador).first()


def _resolver_usuario_actor(usuario_id: int | None = None) -> int | None:
    """Resuelve el id del usuario autenticado en contexto (o None si es sistema)."""
    if usuario_id is not None:
        try:
            return int(usuario_id)
        except (TypeError, ValueError):
            return None
    try:
        from flask import g, has_app_context

        if has_app_context():
            valor = getattr(g, "usuario_id", None)
            if valor is not None:
                return int(valor)
    except (TypeError, ValueError, RuntimeError):
        pass
    return None


def registrar_pago(
    contrato_id: int,
    monto,
    fecha_pago,
    periodo: str,
    medio_pago: str,
    incluir_mora=True,
    cuenta_id: int | None = None,
    concepto: str | None = None,
    mp_payment_id: str | None = None,
    clave_idempotencia: str | None = None,
    monto_total=None,
    confirmar: bool = True,
    usuario_id: int | None = None,
) -> Pago:
    """Registra un pago calculando mora por día de vencimiento (RF05 + mora).

    Soporta idempotencia persistida (`idempotency_key` vía `X-Idempotency-Key`)
    y replay anti doble-click (`_es_replay`). Con `confirmar=False` hace
    `flush()` dejando el commit al orquestador (ej. conciliación MP).
    """
    if _validar_concepto(concepto) == "DEPOSITO":
        return registrar_cobro_deposito(
            contrato_id,
            monto if monto is not None else monto_total,
            fecha_pago,
            medio_pago,
            cuenta_id=cuenta_id,
            clave_idempotencia=clave_idempotencia,
            confirmar=confirmar,
            usuario_id=usuario_id,
        )
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    clave_normalizada = _normalizar_clave_idempotencia(clave_idempotencia)
    previo_clave = _buscar_por_idempotencia(cuenta_resuelta, clave_normalizada)
    if previo_clave is not None:
        previo_clave._es_replay = True
        return previo_clave

    fecha = _convertir_fecha_pago(fecha_pago)
    periodo_normalizado = _validar_periodo(periodo)
    _validar_medio_pago(medio_pago)
    con_mora = _normalizar_incluir_mora(incluir_mora)
    contrato = _exigir_contrato_para_cobro(
        contrato_id,
        cuenta_id=cuenta_resuelta,
        periodo_normalizado=periodo_normalizado,
        permitir_cerrado_en_vigencia=True,
        bloquear=True,
    )
    _exigir_cuenta_existente(cuenta_resuelta)
    mora = calcular_mora(contrato, periodo_normalizado, fecha)
    saldo_previo = _saldo_base_mora(contrato, periodo_normalizado)
    interes = (
        _interes_mora(saldo_previo, mora["tasa_mora_diaria"], mora["dias_retraso"])
        if con_mora
        else Decimal("0.00")
    )
    if monto_total is not None:
        total_solicitado = _convertir_monto(monto_total)
        if interes > Decimal("0.00"):
            if total_solicitado > interes:
                base = total_solicitado - interes
            elif mp_payment_id:
                logger.warning(
                    "Conciliación MP contrato %s período %s con importe %s <= mora %s: se imputa a capital.",
                    contrato.id,
                    periodo_normalizado,
                    total_solicitado,
                    interes,
                )
                base = total_solicitado
                interes = Decimal("0.00")
            else:
                raise ValidacionError(
                    f"El importe ingresado (${total_solicitado:,.2f}) no alcanza a cubrir "
                    f"el recargo por mora (${interes:,.2f}). Bonificá la mora explícitamente "
                    f"(incluir_mora=false) o ingresá un monto mayor."
                )
        else:
            base = total_solicitado
    else:
        base = _convertir_monto(monto)
    total = base + interes
    replay = _exigir_sin_duplicado(
        contrato.id, periodo_normalizado, total, fecha, medio_pago,
        cuenta_resuelta, "ALQUILER", clave_normalizada,
    )
    if replay is not None:
        return replay
    _validar_saldo_disponible(contrato, periodo_normalizado, base)
    desglose_snapshot = _desglose_pactado_periodo(contrato, periodo_normalizado)

    pago = Pago(
        cuenta_id=contrato.cuenta_id,
        contrato_id=contrato.id,
        monto=total,
        fecha_pago=fecha,
        periodo=periodo_normalizado,
        medio_pago=medio_pago,
        dias_retraso=mora["dias_retraso"],
        interes_mora=interes,
        concepto="ALQUILER",
        estado="VIGENTE",
        creado_por_id=_resolver_usuario_actor(usuario_id),
        idempotency_key=clave_normalizada,
        mp_payment_id=(mp_payment_id.strip() if isinstance(mp_payment_id, str) and mp_payment_id.strip() else None),
        canon_pactado_snapshot=desglose_snapshot["monto_canon"],
        expensas_snapshot=desglose_snapshot["monto_expensas"],
        total_pactado_snapshot=desglose_snapshot["total"],
        es_proporcional_snapshot=bool(desglose_snapshot["es_proporcional"]),
    )
    pago._es_replay = False
    try:
        pago.numero = secuencia_service.siguiente_numero(
            contrato.cuenta_id, secuencia_service.ENTIDAD_PAGO
        )
        db.session.add(pago)
        if confirmar:
            db.session.commit()
        else:
            db.session.flush()
    except IntegrityError as exc:
        if confirmar:
            db.session.rollback()
            if clave_normalizada:
                existente = _buscar_por_idempotencia(cuenta_resuelta, clave_normalizada)
                if existente is not None:
                    existente._es_replay = True
                    return existente
            if pago.mp_payment_id:
                existente_mp = obtener_pago_por_mp_payment_id(pago.mp_payment_id)
                if existente_mp is not None and int(existente_mp.cuenta_id) == int(cuenta_resuelta):
                    existente_mp._es_replay = True
                    return existente_mp
        logger.warning(
            "Conflicto de integridad al registrar pago (contrato=%s): %s",
            contrato.id,
            exc.orig,
        )
        raise ConflictoError("No se pudo registrar el pago por un conflicto de datos.")
    except Exception:
        if confirmar:
            db.session.rollback()
        raise
    return pago


def actualizar_pago(
    pago_id: int,
    datos: dict,
    cuenta_id: int | None = None,
    usuario_id: int | None = None,
) -> Pago:
    """Actualiza solo `medio_pago` de un pago vigente manual (inmutabilidad contable).

    Por integridad contable, `monto`, `fecha_pago`, `periodo`, `concepto` y
    mora de un recibo emitido son inmutables: ante un error de carga debe
    anularse lógicamente con motivo y registrarse el pago correcto. También
    rechaza pagos anulados, conciliados con Mercado Pago, contratos inactivos
    o depósitos ya liquidados.
    """
    if not isinstance(datos, dict):
        raise ValueError("Los datos del pago deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    pago = obtener_pago_por_id(pago_id, cuenta_id=cuenta_id, incluir_anulados=True)
    if (pago.estado or "VIGENTE") == "ANULADO":
        raise ValueError("No se puede editar un pago anulado.")
    if pago.mp_payment_id:
        raise ValueError("No se puede editar un pago conciliado automáticamente con Mercado Pago.")
    contrato = pago.contrato or db.session.get(Contrato, pago.contrato_id)
    if contrato is not None and contrato.estado != "activo":
        raise ValueError("No se puede editar un pago de un contrato no activo.")
    concepto_actual = pago.concepto or "ALQUILER"
    if concepto_actual == "DEPOSITO" and contrato is not None and getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES:
        raise ConflictoError("No se puede editar un cobro de depósito ya liquidado.")
    if "concepto" in datos and _validar_concepto(datos.get("concepto")) != concepto_actual:
        raise ValueError("No se puede cambiar el concepto de un pago registrado.")

    if concepto_actual == "DEPOSITO" and "periodo" in datos and str(datos.get("periodo") or "").strip() != pago.periodo:
        raise ValueError("No se puede cambiar el período de un cobro de depósito.")

    mensaje_inmutable = (
        "Los pagos registrados son inmutables en monto, fecha y período. "
        "Para corregirlo, anule el pago con motivo y registre uno nuevo."
    )
    if "monto" in datos:
        monto_in = _convertir_monto(datos.get("monto"))
        monto_actual = Decimal(str(pago.monto or 0)).quantize(Decimal("0.01"))
        base_actual = (monto_actual - Decimal(str(pago.interes_mora or 0))).quantize(Decimal("0.01"))
        if monto_in != monto_actual and monto_in != base_actual:
            raise ValueError(mensaje_inmutable)
    if "fecha_pago" in datos and _convertir_fecha_pago(datos.get("fecha_pago")) != pago.fecha_pago:
        raise ValueError(mensaje_inmutable)
    if concepto_actual != "DEPOSITO" and "periodo" in datos and _validar_periodo(datos.get("periodo")) != pago.periodo:
        raise ValueError(mensaje_inmutable)
    if "incluir_mora" in datos and int(getattr(pago, "dias_retraso", 0) or 0) > 0:
        tenia_mora = Decimal(str(pago.interes_mora or 0)) > Decimal("0.00")
        if _normalizar_incluir_mora(datos.get("incluir_mora")) != tenia_mora:
            raise ValueError(mensaje_inmutable)

    if "medio_pago" not in datos:
        raise ValueError("Solo se permite actualizar el medio de pago de un cobro registrado.")
    medio_nuevo = _validar_medio_pago(datos.get("medio_pago"))
    medio_anterior = pago.medio_pago
    if medio_nuevo == medio_anterior:
        return pago

    pago.medio_pago = medio_nuevo
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(pago.cuenta_id),
            entidad="pago",
            entidad_id=pago.id,
            accion="EDITAR_MEDIO_PAGO",
            usuario_id=_resolver_usuario_actor(usuario_id),
            detalle={"medio_anterior": medio_anterior, "medio_nuevo": medio_nuevo},
            confirmar=False,
        )
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al actualizar pago %s: %s", pago.id, exc.orig)
        raise ConflictoError("No se pudo actualizar el pago por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return pago


# ---------------------------------------------------------------------------
# Depósito en garantía: cobros sin mora ni devengamiento por período.
# Bases imponibles aisladas: estos cobros nunca integran saldos de alquiler
# (_total_abonado_periodo los excluye por concepto) ni generan punitorios.
# ---------------------------------------------------------------------------

def _monto_deposito_exigible(contrato: Contrato) -> Decimal:
    """Retorna el depósito pactado o lanza si no es exigible (None o <= 0)."""
    bruto = getattr(contrato, "deposito_monto", None)
    if bruto is None:
        raise ValueError("El contrato no tiene depósito en garantía exigible.")
    monto = Decimal(str(bruto))
    if monto <= Decimal("0.00"):
        raise ValueError("El contrato no tiene depósito en garantía exigible.")
    return monto


def _total_deposito_cobrado(
    contrato_id: int, excluir_pago_id: int | None = None
) -> Decimal:
    """Suma las bases vigentes de DEPOSITO más eventual custodia transferida."""
    consulta = _es_vigente(
        db.session.query(
            func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0)
        ).filter(
            Pago.contrato_id == contrato_id,
            Pago.concepto == "DEPOSITO",
        )
    )
    if excluir_pago_id is not None:
        consulta = consulta.filter(Pago.id != excluir_pago_id)
    total = Decimal(str(consulta.scalar() or 0))
    contrato = db.session.get(Contrato, int(contrato_id))
    origen = getattr(contrato, "deposito_origen_monto", None) if contrato is not None else None
    if origen is not None:
        total += Decimal(str(origen))
    return total


def _validar_saldo_deposito(
    contrato: Contrato,
    nuevo_monto: Decimal,
    excluir_pago_id: int | None = None,
) -> Decimal:
    """Exige depósito exigible con saldo y que el monto no lo exceda.

    Retorna el saldo pendiente de garantía.
    """
    exigible = _monto_deposito_exigible(contrato)
    cobrado = _total_deposito_cobrado(contrato.id, excluir_pago_id)
    saldo = exigible - cobrado
    if saldo <= Decimal("0.00"):
        raise ValueError(
            "El depósito en garantía ya se encuentra totalmente cobrado "
            f"(Monto pactado: ${exigible:,.2f})."
        )
    if nuevo_monto > saldo:
        raise ValueError(
            f"El monto ingresado (${nuevo_monto:,.2f}) excede el saldo "
            f"del depósito (${saldo:,.2f})."
        )
    return saldo


def _actualizar_estado_deposito_por_cobros(
    contrato: Contrato, confirmar: bool = True
) -> str | None:
    """Sincroniza PENDIENTE <-> PAGADO según cobros acumulados (Decimal).

    No toca contratos sin depósito ni estados terminales (DEVUELTO,
    RETENIDO). Repara el estado None heredado de altas previas a la
    funcionalidad. Con `confirmar=False` solo muta el atributo y deja el
    commit al llamante (operaciones compuestas atómicas). Retorna el
    estado resultante.
    """
    try:
        exigible = _monto_deposito_exigible(contrato)
    except ValueError:
        return getattr(contrato, "deposito_estado", None)
    estado = getattr(contrato, "deposito_estado", None)
    if estado in ESTADOS_DEPOSITO_TERMINALES:
        return estado
    cobrado = _total_deposito_cobrado(contrato.id)
    nuevo = "PAGADO" if cobrado >= exigible else "PENDIENTE"
    if nuevo != estado:
        contrato.deposito_estado = nuevo
        if confirmar:
            try:
                db.session.commit()
            except Exception:
                db.session.rollback()
                raise
    return contrato.deposito_estado


def obtener_estado_deposito(
    contrato_id: int, cuenta_id: int | None = None
) -> dict:
    """Retorna monto, estado, cobrado y saldo del depósito (RF garantía).

    Contratos antiguos sin depósito responden neutral (exigible False)
    sin romper listados ni cálculos de alquiler.
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    contrato = Contrato.query.filter_by(
        id=contrato_id, cuenta_id=int(cuenta_id)
    ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    bruto = getattr(contrato, "deposito_monto", None)
    exigible = bruto is not None and Decimal(str(bruto)) > Decimal("0.00")
    pactado = Decimal(str(bruto)) if exigible else Decimal("0.00")
    cobrado = _total_deposito_cobrado(contrato.id) if exigible else Decimal("0.00")
    saldo = pactado - cobrado
    if saldo < Decimal("0.00"):
        saldo = Decimal("0.00")
    return {
        "contrato_id": contrato.id,
        "contrato_numero": getattr(contrato, "numero", None),
        "exigible": exigible,
        "deposito_monto": float(pactado) if exigible else None,
        "deposito_estado": contrato.deposito_estado if exigible else None,
        "deposito_monto_devuelto": (
            float(contrato.deposito_monto_devuelto)
            if getattr(contrato, "deposito_monto_devuelto", None) is not None
            else None
        ),
        "deposito_monto_retenido": (
            float(contrato.deposito_monto_retenido)
            if getattr(contrato, "deposito_monto_retenido", None) is not None
            else None
        ),
        "deposito_motivo_liquidacion": getattr(contrato, "deposito_motivo_liquidacion", None),
        "deposito_fecha_liquidacion": (
            contrato.deposito_fecha_liquidacion.isoformat()
            if getattr(contrato, "deposito_fecha_liquidacion", None)
            else None
        ),
        "deposito_origen_monto": (
            float(contrato.deposito_origen_monto)
            if getattr(contrato, "deposito_origen_monto", None) is not None
            else None
        ),
        "total_cobrado": float(cobrado),
        "saldo_pendiente": float(saldo),
        "estado_cobro": (
            "saldado"
            if exigible and saldo == Decimal("0.00")
            else ("pendiente" if exigible else "no_exigible")
        ),
    }


def registrar_cobro_deposito(
    contrato_id: int,
    monto,
    fecha_pago,
    medio_pago: str,
    cuenta_id: int | None = None,
    clave_idempotencia: str | None = None,
    confirmar: bool = True,
    usuario_id: int | None = None,
) -> Pago:
    """Cobra el depósito en garantía sin mora ni día de corte.

    El período se deriva del mes de la fecha de pago (agrupación
    informativa: estos cobros nunca integran saldos de alquiler).
    Al cubrir el exigible, el contrato pasa a PAGADO automáticamente.

    Anti-duplicados e idempotencia: igual política que registrar_pago.
    """
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    clave_normalizada = _normalizar_clave_idempotencia(clave_idempotencia)
    previo_clave = _buscar_por_idempotencia(cuenta_resuelta, clave_normalizada)
    if previo_clave is not None:
        previo_clave._es_replay = True
        return previo_clave

    contrato = _exigir_contrato_activo(contrato_id, cuenta_id=cuenta_resuelta)
    _exigir_cuenta_existente(cuenta_resuelta)
    estado = getattr(contrato, "deposito_estado", None)
    if estado in ESTADOS_DEPOSITO_TERMINALES:
        raise ConflictoError(
            f"El depósito en garantía ya fue {estado.lower()} y no admite más cobros."
        )
    base = _convertir_monto(monto)
    fecha = _convertir_fecha_pago(fecha_pago)
    _validar_medio_pago(medio_pago)
    replay = _exigir_sin_duplicado(
        contrato.id, fecha.strftime("%Y-%m"), base, fecha, medio_pago,
        cuenta_resuelta, "DEPOSITO", clave_normalizada,
    )
    if replay is not None:
        return replay
    _validar_saldo_deposito(contrato, base)
    pago = Pago(
        cuenta_id=contrato.cuenta_id,
        contrato_id=contrato.id,
        monto=base,
        fecha_pago=fecha,
        periodo=fecha.strftime("%Y-%m"),
        medio_pago=medio_pago,
        dias_retraso=0,
        interes_mora=Decimal("0.00"),
        concepto="DEPOSITO",
        estado="VIGENTE",
        creado_por_id=_resolver_usuario_actor(usuario_id),
        idempotency_key=clave_normalizada,
    )
    pago._es_replay = False
    try:
        with db.session.begin_nested():
            pago.numero = secuencia_service.siguiente_numero(
                contrato.cuenta_id, secuencia_service.ENTIDAD_PAGO
            )
            db.session.add(pago)
            db.session.flush()
            # El refresh de PAGADO/PENDIENTE confirma en el mismo commit:
            # cobro y estado de garantía nunca quedan a mitad de camino.
            _actualizar_estado_deposito_por_cobros(contrato, confirmar=False)
            db.session.flush()
        if confirmar:
            db.session.commit()
    except IntegrityError as exc:
        if confirmar:
            db.session.rollback()
            if clave_normalizada:
                existente = _buscar_por_idempotencia(cuenta_resuelta, clave_normalizada)
                if existente is not None:
                    existente._es_replay = True
                    return existente
            if pago.mp_payment_id:
                existente_mp = obtener_pago_por_mp_payment_id(pago.mp_payment_id)
                if existente_mp is not None and int(existente_mp.cuenta_id) == int(cuenta_resuelta):
                    existente_mp._es_replay = True
                    return existente_mp
        logger.warning(
            "Conflicto de integridad al registrar pago (contrato=%s): %s",
            contrato.id,
            exc.orig,
        )
        raise ConflictoError("No se pudo registrar el pago por un conflicto de datos.")
    except Exception:
        if confirmar:
            db.session.rollback()
        raise
    return pago


def _actualizar_cobro_deposito(pago: Pago, datos: dict) -> Pago:
    """Edita monto/fecha/medio de un cobro de depósito (sin mora).

    El período es inmutable y jamás se calcula mora: días 0 e interés
    $0.00. Valida contra el saldo de garantía sin contar el propio
    cobro y refresca el estado del contrato.
    """
    if "periodo" in datos:
        raise ValueError("No se puede cambiar el período de un cobro de depósito.")
    normalizados = {}
    base_actual = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
    if "monto" in datos:
        base_final = _convertir_monto(datos.get("monto"))
    else:
        base_final = base_actual
    if "fecha_pago" in datos:
        normalizados["fecha_pago"] = _convertir_fecha_pago(datos.get("fecha_pago"))
    if "medio_pago" in datos:
        normalizados["medio_pago"] = _validar_medio_pago(datos.get("medio_pago"))
    if "monto" not in datos and not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")
    contrato = pago.contrato or db.session.get(Contrato, pago.contrato_id)
    _validar_saldo_deposito(contrato, base_final, excluir_pago_id=pago.id)
    try:
        with db.session.begin_nested():
            pago.monto = base_final
            pago.dias_retraso = 0
            pago.interes_mora = Decimal("0.00")
            for campo, valor in normalizados.items():
                setattr(pago, campo, valor)
            db.session.flush()
            _actualizar_estado_deposito_por_cobros(contrato, confirmar=False)
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al actualizar pago %s: %s", pago.id, exc.orig)
        raise ConflictoError("No se pudo actualizar el pago por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return pago


def actualizar_estado_deposito(
    contrato_id: int,
    nuevo_estado: str,
    cuenta_id: int | None = None,
    monto_devuelto=None,
    monto_retenido=None,
    motivo: str | None = None,
    fecha_liquidacion=None,
    usuario_id: int | None = None,
) -> Contrato:
    """Liquida el depósito (DEVUELTO, RETENIDO o LIQUIDADO_PARCIAL).

    En contratos activos exige haber cubierto el total pactado (PAGADO).
    En contratos finalizados/rescindidos desbloquea la liquidación de cobros
    parciales siempre que `total_cobrado > 0` y permite desglose mixto exacto.
    """
    estados_permitidos = ("DEVUELTO", "RETENIDO", "LIQUIDADO_PARCIAL")
    if (
        not isinstance(nuevo_estado, str)
        or nuevo_estado.strip().upper() not in estados_permitidos
    ):
        raise ValidacionError(
            f"Estado inválido. Permitidos: {', '.join(estados_permitidos)}."
        )
    destino = nuevo_estado.strip().upper()
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    contrato = bloquear_para_escritura(
        Contrato.query.filter_by(id=contrato_id, cuenta_id=int(cuenta_id))
    ).first()
    if contrato is None:
        raise NoEncontradoError(f"Contrato con id {contrato_id} no encontrado.")
    _monto_deposito_exigible(contrato)
    actual = contrato.deposito_estado or "PENDIENTE"
    if actual in ESTADOS_DEPOSITO_TERMINALES:
        raise ConflictoError(
            f"El depósito en garantía ya fue liquidado (estado actual: {actual})."
        )
    cobrado = _total_deposito_cobrado(contrato.id)
    if contrato.estado == "activo":
        if actual != "PAGADO":
            raise ValidacionError(
                f"Solo se puede registrar la devolución o retención de un depósito "
                f"totalmente cobrado (estado actual: {actual})."
            )
    elif cobrado <= Decimal("0.00"):
        raise ValidacionError(
            "Solo se puede registrar la devolución o retención de un depósito "
            "totalmente cobrado o con cobros registrados (total cobrado: $0.00)."
        )

    tiene_montos = (
        monto_devuelto is not None and not (isinstance(monto_devuelto, str) and not monto_devuelto.strip())
    ) or (
        monto_retenido is not None and not (isinstance(monto_retenido, str) and not monto_retenido.strip())
    )
    if tiene_montos:
        devuelto = convertir_decimal(
            monto_devuelto if monto_devuelto is not None else Decimal("0.00"),
            "El monto devuelto",
            obligatorio=False,
            permitir_cero=True,
        )
        devuelto = devuelto if devuelto is not None else Decimal("0.00")
        retenido = convertir_decimal(
            monto_retenido if monto_retenido is not None else Decimal("0.00"),
            "El monto retenido",
            obligatorio=False,
            permitir_cero=True,
        )
        retenido = retenido if retenido is not None else Decimal("0.00")
        if (devuelto + retenido) != cobrado:
            raise ValidacionError(
                f"La suma de monto devuelto (${devuelto:,.2f}) y retenido (${retenido:,.2f}) "
                f"debe coincidir exactamente con el total cobrado (${cobrado:,.2f})."
            )
        if destino == "LIQUIDADO_PARCIAL" and (
            devuelto <= Decimal("0.00") or retenido <= Decimal("0.00")
        ):
            raise ValidacionError(
                "En LIQUIDADO_PARCIAL ambos montos (devuelto y retenido) deben ser mayores a cero."
            )
    elif destino == "DEVUELTO":
        devuelto = cobrado
        retenido = Decimal("0.00")
    elif destino == "RETENIDO":
        devuelto = Decimal("0.00")
        retenido = cobrado
    else:
        raise ValidacionError(
            "Para liquidación parcial debés informar monto_devuelto y monto_retenido."
        )

    motivo_limpio = _normalizar_motivo_anulacion(motivo)
    fecha_liq = (
        convertir_fecha(fecha_liquidacion, "La fecha de liquidación")
        if fecha_liquidacion is not None
        and not (isinstance(fecha_liquidacion, str) and not fecha_liquidacion.strip())
        else hoy_local()
    )

    contrato.deposito_estado = destino
    contrato.deposito_monto_devuelto = devuelto
    contrato.deposito_monto_retenido = retenido
    contrato.deposito_motivo_liquidacion = motivo_limpio
    contrato.deposito_fecha_liquidacion = fecha_liq
    try:
        from app.services import auditoria_service

        auditoria_service.registrar_evento(
            cuenta_id=int(contrato.cuenta_id),
            entidad="deposito",
            entidad_id=contrato.id,
            accion="LIQUIDAR",
            usuario_id=_resolver_usuario_actor(usuario_id),
            detalle={
                "estado_anterior": actual,
                "estado_nuevo": destino,
                "total_cobrado": str(cobrado),
                "monto_devuelto": str(devuelto),
                "monto_retenido": str(retenido),
                "motivo": motivo_limpio,
                "fecha_liquidacion": fecha_liq.isoformat(),
            },
            confirmar=False,
        )
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return contrato


def requiere_liquidacion_deposito(contrato: Contrato) -> bool:
    """Indica si el depósito quedó en custodia pendiente de liquidación."""
    try:
        _monto_deposito_exigible(contrato)
    except ValueError:
        return False
    if getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES:
        return False
    return _total_deposito_cobrado(contrato.id) > Decimal("0.00")


def obtener_depositos_pendientes_liquidacion(
    cuenta_id: int | None = None,
) -> dict:
    """Lista contratos no activos con depósito en custodia sin liquidar."""
    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    consulta = Contrato.query.filter(
        Contrato.estado.in_(("finalizado", "rescindido"))
    )
    consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    contratos = (
        consulta.order_by(Contrato.fecha_fin.asc())
        .options(joinedload(Contrato.propiedad), joinedload(Contrato.inquilino))
        .all()
    )
    sumas_deposito = _sumas_deposito_por_contrato([contrato.id for contrato in contratos])
    pendientes = []
    for contrato in contratos:
        if getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES:
            continue
        try:
            _monto_deposito_exigible(contrato)
        except ValueError:
            continue
        cobrado = sumas_deposito.get(contrato.id, Decimal("0.00"))
        if cobrado <= Decimal("0.00"):
            continue
        propiedad = contrato.propiedad
        inquilino = contrato.inquilino
        pendientes.append({
            "contrato_id": contrato.id,
            "contrato_numero": getattr(contrato, "numero", None),
            "cuenta_id": contrato.cuenta_id,
            "estado_contrato": contrato.estado,
            "propiedad_id": contrato.propiedad_id,
            "propiedad": _direccion_propiedad(propiedad, contrato.propiedad_id),
            "inquilino_id": contrato.inquilino_id,
            "inquilino": (
                f"{inquilino.nombre} {inquilino.apellido}".strip()
                if inquilino is not None
                else None
            ),
            "fecha_fin": contrato.fecha_fin.isoformat() if contrato.fecha_fin else None,
            "fecha_rescision": (
                contrato.fecha_rescision.isoformat()
                if contrato.fecha_rescision
                else None
            ),
            "motivo_rescision": contrato.motivo_rescision,
            "deposito_monto": float(contrato.deposito_monto),
            "total_cobrado": float(cobrado),
            "deposito_estado": contrato.deposito_estado,
        })
    return {
        "pendientes": pendientes,
        "cantidad": len(pendientes),
        "total_en_custodia": float(
            sum(Decimal(str(item["total_cobrado"])) for item in pendientes)
        ),
    }


def asegurar_esquema_pagos() -> None:
    """Migración defensiva: agrega mora contable, cuenta, concepto y MP si faltan."""
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    existentes = [c["name"] for c in inspector.get_columns("pagos")]
    es_sqlite = db.engine.dialect.name == "sqlite"
    agregados = {
        "numero": "ADD COLUMN numero INTEGER"
        if es_sqlite
        else "ADD COLUMN numero INT NULL",
        "dias_retraso": "ADD COLUMN dias_retraso INTEGER DEFAULT 0"
        if es_sqlite
        else "ADD COLUMN dias_retraso INT NOT NULL DEFAULT 0",
        "interes_mora": "ADD COLUMN interes_mora NUMERIC(12, 2) DEFAULT 0"
        if es_sqlite
        else "ADD COLUMN interes_mora DECIMAL(12, 2) NOT NULL DEFAULT 0.00",
        "cuenta_id": "ADD COLUMN cuenta_id INTEGER DEFAULT 1"
        if es_sqlite
        else "ADD COLUMN cuenta_id INT NOT NULL DEFAULT 1",
        "concepto": "ADD COLUMN concepto VARCHAR(20) DEFAULT 'ALQUILER'"
        if es_sqlite
        else "ADD COLUMN concepto VARCHAR(20) NOT NULL DEFAULT 'ALQUILER'",
        "mp_payment_id": "ADD COLUMN mp_payment_id VARCHAR(64)"
        if es_sqlite
        else "ADD COLUMN mp_payment_id VARCHAR(64) NULL",
        "estado": "ADD COLUMN estado VARCHAR(20) DEFAULT 'VIGENTE'"
        if es_sqlite
        else "ADD COLUMN estado VARCHAR(20) NOT NULL DEFAULT 'VIGENTE'",
        "anulado_en": "ADD COLUMN anulado_en DATETIME"
        if es_sqlite
        else "ADD COLUMN anulado_en DATETIME NULL",
        "anulado_por_id": "ADD COLUMN anulado_por_id INTEGER"
        if es_sqlite
        else "ADD COLUMN anulado_por_id INT NULL",
        "motivo_anulacion": "ADD COLUMN motivo_anulacion VARCHAR(255)"
        if es_sqlite
        else "ADD COLUMN motivo_anulacion VARCHAR(255) NULL",
        "creado_por_id": "ADD COLUMN creado_por_id INTEGER"
        if es_sqlite
        else "ADD COLUMN creado_por_id INT NULL",
        "idempotency_key": "ADD COLUMN idempotency_key VARCHAR(100)"
        if es_sqlite
        else "ADD COLUMN idempotency_key VARCHAR(100) NULL",
        "canon_pactado_snapshot": "ADD COLUMN canon_pactado_snapshot NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN canon_pactado_snapshot DECIMAL(12, 2) NULL",
        "expensas_snapshot": "ADD COLUMN expensas_snapshot NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN expensas_snapshot DECIMAL(12, 2) NULL",
        "total_pactado_snapshot": "ADD COLUMN total_pactado_snapshot NUMERIC(12, 2)"
        if es_sqlite
        else "ADD COLUMN total_pactado_snapshot DECIMAL(12, 2) NULL",
        "es_proporcional_snapshot": "ADD COLUMN es_proporcional_snapshot BOOLEAN"
        if es_sqlite
        else "ADD COLUMN es_proporcional_snapshot TINYINT(1) NULL",
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE pagos {clausula}"))
    db.session.commit()
    try:
        db.session.execute(text("UPDATE pagos SET cuenta_id = 1 WHERE cuenta_id IS NULL"))
        db.session.execute(text("UPDATE pagos SET concepto = 'ALQUILER' WHERE concepto IS NULL"))
        db.session.execute(text("UPDATE pagos SET estado = 'VIGENTE' WHERE estado IS NULL"))
        db.session.commit()
    except Exception:
        db.session.rollback()


def _normalizar_motivo_anulacion(motivo) -> str | None:
    """Normaliza el motivo de anulación (opcional, máximo 255 caracteres)."""
    if motivo is None or (isinstance(motivo, str) and not motivo.strip()):
        return None
    if not isinstance(motivo, str):
        raise ValueError("El motivo de anulación debe ser texto.")
    limpio = motivo.strip()
    if len(limpio) > 255:
        raise ValueError("El motivo de anulación no puede superar 255 caracteres.")
    return limpio


def eliminar_pago(
    pago_id: int,
    cuenta_id: int | None = None,
    motivo: str | None = None,
    usuario_id: int | None = None,
) -> Pago:
    """Anula lógicamente un pago registrado (sin borrar la fila física).

    Preserva `mp_payment_id` y trazabilidad contable (`estado='ANULADO'`,
    `anulado_en`, `anulado_por_id`, `motivo_anulacion`). Si era un cobro
    de depósito (no liquidado aún), revierte `PAGADO -> PENDIENTE`.
    La anulación revoca el enlace público de recibo (pasa a 404).
    """
    pago = obtener_pago_por_id(pago_id, cuenta_id=cuenta_id, incluir_anulados=True)
    # Lock pesimista del pago (y del contrato si afecta depósito) para evitar
    # anulaciones concurrentes o carreras con la liquidación del depósito.
    pago_bloqueado = bloquear_para_escritura(Pago.query.filter_by(id=pago.id)).first()
    if pago_bloqueado is not None:
        pago = pago_bloqueado
    if (pago.estado or "VIGENTE") == "ANULADO":
        raise ValueError("El pago ya se encuentra anulado.")

    motivo_limpio = _normalizar_motivo_anulacion(motivo)
    era_deposito = (pago.concepto or "ALQUILER") == "DEPOSITO"
    if era_deposito and pago.contrato_id is not None:
        contrato = (
            bloquear_para_escritura(Contrato.query.filter_by(id=pago.contrato_id)).first()
            or pago.contrato
        )
    else:
        contrato = pago.contrato or db.session.get(Contrato, pago.contrato_id)
    if (
        era_deposito
        and contrato is not None
        and getattr(contrato, "deposito_estado", None) in ESTADOS_DEPOSITO_TERMINALES
    ):
        raise ConflictoError(
            "No se puede anular: el depósito en garantía de este contrato ya fue liquidado."
        )

    actor_id = _resolver_usuario_actor(usuario_id)
    try:
        from app.services import auditoria_service

        with db.session.begin_nested():
            pago.estado = "ANULADO"
            pago.anulado_en = ahora_utc_naive()
            pago.anulado_por_id = actor_id
            pago.motivo_anulacion = motivo_limpio
            db.session.flush()
            if era_deposito and contrato is not None:
                _actualizar_estado_deposito_por_cobros(contrato, confirmar=False)
                db.session.flush()
            auditoria_service.registrar_evento(
                cuenta_id=int(pago.cuenta_id),
                entidad="pago",
                entidad_id=pago.id,
                accion="ANULAR",
                usuario_id=actor_id,
                detalle={
                    "contrato_id": pago.contrato_id,
                    "periodo": pago.periodo,
                    "concepto": pago.concepto or "ALQUILER",
                    "monto": str(pago.monto),
                    "motivo": motivo_limpio,
                },
                confirmar=False,
            )
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al anular pago %s: %s", pago.id, exc.orig)
        raise ConflictoError("No se pudo anular el pago por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return pago


anular_pago = eliminar_pago
