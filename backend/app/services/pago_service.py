"""Servicio de dominio para Pagos.

Registra pagos en Decimal asociados exclusivamente a contratos activos,
con validación de período YYYY-MM y medio de pago. Única capa con
commit() y rollback().
"""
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
from app.utils import cache_ttl

MEDIOS_PAGO = ("efectivo", "transferencia", "deposito", "mercadopago")
CONCEPTOS_PAGO = ("ALQUILER", "DEPOSITO")
_PATRON_PERIODO = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")

# Anti-duplicados manuales (doble click / reintento de red): ventana corta
# en la que un pago idéntico se considera reintento y no cobro nuevo.
VENTANA_ANTIDUPLICADO_MINUTOS = 10
MARCA_PAGO_DUPLICADO = "DUPLICADO"


def buscar_pago_duplicado(
    contrato_id: int,
    periodo: str,
    monto_total,
    fecha_pago,
    medio_pago: str,
    cuenta_id: int | None,
    concepto: str = "ALQUILER",
) -> Pago | None:
    """Retorna el pago idéntico reciente o None (anti doble-click).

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
    corte = datetime.utcnow() - timedelta(minutes=VENTANA_ANTIDUPLICADO_MINUTOS)
    consulta = Pago.query.filter(
        Pago.cuenta_id == cuenta,
        Pago.contrato_id == contrato,
        Pago.periodo == periodo.strip(),
        Pago.monto == total,
        Pago.fecha_pago == fecha_pago,
        Pago.medio_pago == medio_pago,
        Pago.fecha_creacion >= corte,
    )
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

    Con `clave_idempotencia` (header X-Idempotency-Key) retorna el pago
    existente para que la ruta responda el mismo recibo (reintento seguro).
    Sin clave lanza ValueError con marca DUPLICADO (la ruta lo mapea a 409).
    Retorna None si no hay duplicado (el cobro puede asentarse).
    """
    duplicado = buscar_pago_duplicado(
        contrato_id, periodo, monto_total, fecha_pago,
        medio_pago, cuenta_id, concepto,
    )
    if duplicado is None:
        return None
    if clave_idempotencia and str(clave_idempotencia).strip():
        return duplicado
    raise ValueError(
        f"{MARCA_PAGO_DUPLICADO}: ya existe el pago #{duplicado.id} para el "
        f"contrato {contrato_id} en {periodo} con el mismo monto y fecha. "
        f"Si fue un doble click, el cobro ya quedó registrado."
    )


def _convertir_monto(valor) -> Decimal:
    """Convierte un monto a Decimal(12, 2) sin usar float."""
    if valor is None:
        raise ValueError("El monto es obligatorio.")
    try:
        monto = Decimal(str(valor)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        raise ValueError("El monto debe ser un número válido con hasta 2 decimales.")
    if monto <= Decimal("0.00"):
        raise ValueError("El monto debe ser mayor a cero.")
    return monto


def _convertir_fecha_pago(valor) -> date:
    """Acepta date o cadena YYYY-MM-DD y retorna date."""
    if isinstance(valor, date) and not isinstance(valor, datetime):
        return valor
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, str):
        try:
            return datetime.strptime(valor.strip(), "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("La fecha de pago debe tener formato YYYY-MM-DD.")
    raise ValueError("La fecha de pago debe ser una fecha con formato YYYY-MM-DD.")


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


def _resolver_cuenta_creacion(cuenta_id) -> int:
    """Cuenta para altas: explícita o g.cuenta_id (fail-closed sin fallback)."""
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
    raise ValueError("Cuenta de sesión no resuelta.")


def _exigir_cuenta_existente(cuenta_id: int) -> None:
    """Lanza ValueError si la cuenta propietaria no existe."""
    from app.models.cuenta import Cuenta

    if db.session.get(Cuenta, int(cuenta_id)) is None:
        raise ValueError(f"Cuenta con id {cuenta_id} no encontrada.")


def _exigir_contrato_activo(contrato_id: int, cuenta_id: int | None = None) -> Contrato:
    """Retorna el contrato si existe, pertenece a la cuenta y está activo."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    contrato = Contrato.query.filter_by(
        id=contrato_id, cuenta_id=int(cuenta_id)
    ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    if contrato.estado != "activo":
        raise ValueError(
            f"Solo se pueden registrar pagos en contratos activos "
            f"(estado actual: {contrato.estado})."
        )
    return contrato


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
        return creado.date()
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
    try:
        from app.services import propiedad_service

        return propiedad_service.direccion_completa(propiedad) or f"Propiedad {propiedad_id}"
    except Exception:
        return getattr(propiedad, "direccion", None) or f"Propiedad {propiedad_id}"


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


def _desglose_pactado_periodo(contrato, periodo: str) -> dict:
    """Desglose exigible del período: canon + expensas (proporcional si alta).

    Mes completo o inicio el día 1: canon y expensas mensuales íntegros.
    Mes de alta con inicio posterior al día 1: cada componente se
    prorratea por días ocupados incluyendo el día de inicio:
    `dias_ocupados = dias_mes - fecha_inicio.day + 1` y
    `componente_proporcional = round(componente / dias_mes *
    dias_ocupados, 2)` con redondeo bancario. El total es la suma de ambos
    proporcionales, equivalente a `(canon + expensas) / dias_mes *
    dias_ocupados` salvo un centavo por redondeo por componente. La
    detección no depende del día de pago pactado.
    """
    canon_mensual = Decimal(str(contrato.monto_mensual))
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


def _canon_pactado_periodo(contrato, periodo: str) -> Decimal:
    """Total exigible del período: canon + expensas, proporcional si es alta.

    Si el contrato inicia después del día 1 dentro de su mes de alta,
    el primer período solo exige los días ocupados incluyendo el día de
    inicio (`dias_ocupados = dias_mes - fecha_inicio.day + 1`):
    total_proporcional = canon_proporcional + expensas_proporcionales,
    donde cada componente es `round(componente_mensual / dias_mes *
    dias_ocupados, 2)`. En cualquier otro caso rige el total mensual
    completo (canon + expensas). Sin expensas equivale al canon histórico.
    """
    return _desglose_pactado_periodo(contrato, periodo)["total"]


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
) -> list[Pago]:
    """Lista pagos con filtros opcionales por contrato, período, cuenta y concepto."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    consulta = Pago.query
    cuenta = int(cuenta_id)
    if contrato_id is not None:
        contrato = Contrato.query.filter_by(id=contrato_id, cuenta_id=cuenta).first()
        if contrato is None:
            raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    consulta = consulta.filter_by(cuenta_id=cuenta)
    if contrato_id is not None:
        consulta = consulta.filter_by(contrato_id=contrato_id)
    if periodo is not None:
        consulta = consulta.filter_by(periodo=_validar_periodo(periodo))
    if concepto is not None and (isinstance(concepto, str) and concepto.strip()):
        consulta = consulta.filter_by(concepto=_validar_concepto(concepto))
    return consulta.order_by(Pago.fecha_pago.desc(), Pago.id.desc()).all()


def _total_abonado_periodo(
    contrato_id: int, periodo: str, excluir_pago_id: int | None = None
) -> Decimal:
    """Suma las bases de ALQUILER (monto menos interés) de contrato+período.

    El total (canon + expensas) se cubre con bases; el interés por mora
    es un extra que no integra el saldo del alquiler. Los cobros de
    depósito (concepto DEPOSITO) jamás integran esta suma: no mezclan
    bases imponibles.
    """
    consulta = _es_alquiler(
        db.session.query(
            func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0)
        ).filter(
            Pago.contrato_id == contrato_id,
            Pago.periodo == periodo,
        )
    )
    if excluir_pago_id is not None:
        consulta = consulta.filter(Pago.id != excluir_pago_id)
    return Decimal(str(consulta.scalar() or 0))


def _sumas_alquiler_por_contrato(contrato_ids, periodo: str) -> dict[int, Decimal]:
    """Batch de `_total_abonado_periodo`: bases de ALQUILER por contrato.

    Resuelve en una sola consulta agregada lo que antes era un SELECT por
    contrato (N+1) al armar la bandeja de cobros o el centro de alertas.
    Los contratos sin pagos no aparecen en el mapa; el llamante usa
    ``dict.get(contrato_id, Decimal("0.00"))``.
    """
    ids = [int(c) for c in contrato_ids]
    if not ids:
        return {}
    consulta = _es_alquiler(
        db.session.query(
            Pago.contrato_id,
            func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0),
        ).filter(
            Pago.contrato_id.in_(ids),
            Pago.periodo == periodo,
        )
    ).group_by(Pago.contrato_id)
    return {int(cid): Decimal(str(total or 0)) for cid, total in consulta.all()}


def _sumas_deposito_por_contrato(contrato_ids) -> dict[int, Decimal]:
    """Batch de `_total_deposito_cobrado`: bases de DEPOSITO por contrato.

    Una sola consulta agregada para toda la cartera (antes: una por
    contrato). Los contratos sin cobros de garantía no aparecen en el mapa.
    """
    ids = [int(c) for c in contrato_ids]
    if not ids:
        return {}
    consulta = (
        db.session.query(
            Pago.contrato_id,
            func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0),
        )
        .filter(
            Pago.contrato_id.in_(ids),
            Pago.concepto == "DEPOSITO",
        )
        .group_by(Pago.contrato_id)
    )
    return {int(cid): Decimal(str(total or 0)) for cid, total in consulta.all()}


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
        fecha_corte = date.today()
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
    """Retorna el período actual en formato YYYY-MM según la fecha del sistema."""
    hoy = date.today()
    return f"{hoy.year:04d}-{hoy.month:02d}"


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
    hoy = date.today()
    consulta = Contrato.query.filter_by(estado="activo")
    consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    # Carga anticipada de las relaciones usadas por fila (inquilino/propiedad)
    # para no disparar un SELECT por contrato al serializar la bandeja.
    contratos = (
        consulta.order_by(Contrato.id.asc())
        .options(joinedload(Contrato.inquilino), joinedload(Contrato.propiedad))
        .all()
    )
    # Batch de agregados: una sola consulta por concepto en vez de una por
    # contrato (evita N+1 en pandillas de cobros grandes).
    ids_contratos = [contrato.id for contrato in contratos]
    sumas_alquiler = _sumas_alquiler_por_contrato(ids_contratos, periodo_normalizado)
    sumas_deposito = _sumas_deposito_por_contrato(ids_contratos)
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
        canon_base = _canon_pactado_periodo(contrato, periodo_normalizado)
        desglose = _desglose_pactado_periodo(contrato, periodo_normalizado)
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
        # terminales (DEVUELTO/RETENIDO) no admiten más cobros.
        if getattr(contrato, "deposito_estado", None) in ("DEVUELTO", "RETENIDO"):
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


def obtener_pago_por_id(pago_id: int, cuenta_id: int | None = None) -> Pago:
    """Obtiene un pago por id o lanza ValueError si no existe.

    Con cuenta_id, el registro debe pertenecer a esa cuenta (404 multi-tenant).
    Sin cuenta_id retorna por id (excepción de recibo público por token).
    """
    if cuenta_id is None:
        pago = db.session.get(Pago, pago_id)
    else:
        pago = Pago.query.filter_by(id=pago_id, cuenta_id=int(cuenta_id)).first()
    if pago is None:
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
) -> Pago:
    """Registra un pago calculando mora por día de vencimiento (RF05 + mora).

    El monto ingresado en `monto` es la base del alquiler. El interés
    punitorio se devenga sobre el saldo de capital pendiente previo al pago
    (canon menos bases ya acreditadas), no sobre el nominal original
    ni sobre el monto del pago nuevo: los parciales pagados en fecha
    reducen la base punible. Solo se suma al total si `incluir_mora`
    es verdadero (opt-in del operador para bonificar o diferir la
    mora); los días de atraso siempre se persisten como trazabilidad
    fáctica del pago tardío.

    Alternativamente, `monto_total` define el importe bruto a cobrar (lo
    que efectivamente paga el inquilino). El servicio descuenta primero
    el interés punitorio recalculado y aplica el resto como base de
    capital, de modo que el total persistido coincida exactamente con el
    importe indicado. Si el total no alcanza a cubrir la mora, se
    bonifica el interés y el importe entero se imputa a capital. Es la
    vía que usa el formulario de cobro para reflejar el total exigible.

    Con `concepto="DEPOSITO"` delega al cobro de garantía: sin mora ni
    día de corte (el período se deriva del mes de la fecha de pago).

    Con `mp_payment_id` (webhook de Mercado Pago) el pago queda marcado
    para idempotencia: un reintento con el mismo id no duplica el recibo.

    Anti-duplicados manuales (doble click): si en los últimos
    VENTANA_ANTIDUPLICADO_MINUTOS ya se asentó un pago idéntico
    (contrato, período, monto total, fecha, medio), con
    `clave_idempotencia` se retorna el existente (replay seguro) y sin
    ella se lanza ValueError con marca DUPLICADO (la ruta responde 409).
    """
    if _validar_concepto(concepto) == "DEPOSITO":
        return registrar_cobro_deposito(
            contrato_id,
            monto if monto is not None else monto_total,
            fecha_pago,
            medio_pago,
            cuenta_id=cuenta_id,
            clave_idempotencia=clave_idempotencia,
        )
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    contrato = _exigir_contrato_activo(contrato_id, cuenta_id=cuenta_resuelta)
    _exigir_cuenta_existente(cuenta_resuelta)
    fecha = _convertir_fecha_pago(fecha_pago)
    periodo_normalizado = _validar_periodo(periodo)
    _validar_medio_pago(medio_pago)
    con_mora = _normalizar_incluir_mora(incluir_mora)
    mora = calcular_mora(contrato, periodo_normalizado, fecha)
    saldo_previo = _saldo_base_mora(contrato, periodo_normalizado)
    interes = (
        _interes_mora(saldo_previo, mora["tasa_mora_diaria"], mora["dias_retraso"])
        if con_mora
        else Decimal("0.00")
    )
    if monto_total is not None:
        total_solicitado = _convertir_monto(monto_total)
        if interes > Decimal("0.00") and total_solicitado > interes:
            base = total_solicitado - interes
        else:
            # El importe no alcanza a cubrir el recargo: se bonifica la
            # mora y se imputa entero a capital.
            base = total_solicitado
            interes = Decimal("0.00")
    else:
        base = _convertir_monto(monto)
    total = base + interes
    replay = _exigir_sin_duplicado(
        contrato.id, periodo_normalizado, total, fecha, medio_pago,
        cuenta_resuelta, "ALQUILER", clave_idempotencia,
    )
    if replay is not None:
        return replay
    _validar_saldo_disponible(contrato, periodo_normalizado, base)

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
        mp_payment_id=(mp_payment_id.strip() if isinstance(mp_payment_id, str) and mp_payment_id.strip() else None),
    )
    try:
        db.session.add(pago)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo registrar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return pago


def actualizar_pago(pago_id: int, datos: dict, cuenta_id: int | None = None) -> Pago:
    """Actualiza el pago recalculando la mora si cambian base/fecha/período.

    El interés punitorio se devenga sobre el saldo de capital pendiente
    del período sin contar el propio pago editado (canon menos bases de
    terceros), no sobre el nominal original ni sobre la base editada.
    Acepta `incluir_mora` opcional (default True): en False el interés
    punitorio se bonifica (0) aunque haya días de atraso; los días siempre
    se persisten como trazabilidad fáctica del pago tardío. El campo
    `cuenta_id` del cuerpo se ignora (el tenant lo impone la sesión).
    El `concepto` es inmutable; los cobros DEPOSITO solo admiten
    monto/fecha/medio (período fijo, sin mora) y refrescan la garantía.
    """
    if not isinstance(datos, dict):
        raise ValueError("Los datos del pago deben ser un diccionario.")
    datos = {k: v for k, v in datos.items() if k != "cuenta_id"}
    pago = obtener_pago_por_id(pago_id, cuenta_id=cuenta_id)
    if "concepto" in datos and _validar_concepto(datos.get("concepto")) != (pago.concepto or "ALQUILER"):
        raise ValueError("No se puede cambiar el concepto de un pago registrado.")
    if (pago.concepto or "ALQUILER") == "DEPOSITO":
        return _actualizar_cobro_deposito(pago, datos)
    normalizados = {}

    base_actual = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
    if "monto" in datos:
        base_final = _convertir_monto(datos.get("monto"))
    else:
        base_final = base_actual
    if "fecha_pago" in datos:
        normalizados["fecha_pago"] = _convertir_fecha_pago(datos.get("fecha_pago"))
    if "periodo" in datos:
        normalizados["periodo"] = _validar_periodo(datos.get("periodo"))
    if "medio_pago" in datos:
        normalizados["medio_pago"] = _validar_medio_pago(datos.get("medio_pago"))
    con_mora = (
        _normalizar_incluir_mora(datos.get("incluir_mora"))
        if "incluir_mora" in datos
        else True
    )

    if "monto" not in datos and "incluir_mora" not in datos and not normalizados:
        raise ValueError("No hay campos válidos para actualizar.")

    periodo_final = normalizados.get("periodo", pago.periodo)
    fecha_final = normalizados.get("fecha_pago", pago.fecha_pago)
    contrato = pago.contrato or db.session.get(Contrato, pago.contrato_id)
    _validar_saldo_disponible(
        contrato,
        periodo_final,
        base_final,
        excluir_pago_id=pago.id,
    )
    mora = calcular_mora(contrato, periodo_final, fecha_final)
    saldo_previo = _saldo_base_mora(contrato, periodo_final, excluir_pago_id=pago.id)
    interes = (
        _interes_mora(saldo_previo, mora["tasa_mora_diaria"], mora["dias_retraso"])
        if con_mora
        else Decimal("0.00")
    )

    pago.monto = base_final + interes
    pago.dias_retraso = mora["dias_retraso"]
    pago.interes_mora = interes
    for campo, valor in normalizados.items():
        setattr(pago, campo, valor)
    try:
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo actualizar el pago: {exc.orig}")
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
    """Suma las bases de DEPOSITO del contrato (interés siempre $0)."""
    consulta = db.session.query(
        func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0)
    ).filter(
        Pago.contrato_id == contrato_id,
        Pago.concepto == "DEPOSITO",
    )
    if excluir_pago_id is not None:
        consulta = consulta.filter(Pago.id != excluir_pago_id)
    return Decimal(str(consulta.scalar() or 0))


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
    if estado in ("DEVUELTO", "RETENIDO"):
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
        "exigible": exigible,
        "deposito_monto": float(pactado) if exigible else None,
        "deposito_estado": contrato.deposito_estado if exigible else None,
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
) -> Pago:
    """Cobra el depósito en garantía sin mora ni día de corte.

    El período se deriva del mes de la fecha de pago (agrupación
    informativa: estos cobros nunca integran saldos de alquiler).
    Al cubrir el exigible, el contrato pasa a PAGADO automáticamente.

    Anti-duplicados: igual política que registrar_pago (replay con
    clave de idempotencia, ValueError DUPLICADO sin ella).
    """
    cuenta_resuelta = _resolver_cuenta_creacion(cuenta_id)
    contrato = _exigir_contrato_activo(contrato_id, cuenta_id=cuenta_resuelta)
    _exigir_cuenta_existente(cuenta_resuelta)
    estado = getattr(contrato, "deposito_estado", None)
    if estado in ("DEVUELTO", "RETENIDO"):
        raise ValueError(
            f"El depósito en garantía ya fue {estado.lower()} y no admite más cobros."
        )
    base = _convertir_monto(monto)
    fecha = _convertir_fecha_pago(fecha_pago)
    _validar_medio_pago(medio_pago)
    replay = _exigir_sin_duplicado(
        contrato.id, fecha.strftime("%Y-%m"), base, fecha, medio_pago,
        cuenta_resuelta, "DEPOSITO", clave_idempotencia,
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
    )
    try:
        with db.session.begin_nested():
            db.session.add(pago)
            db.session.flush()
            # El refresh de PAGADO/PENDIENTE confirma en el mismo commit:
            # cobro y estado de garantía nunca quedan a mitad de camino.
            _actualizar_estado_deposito_por_cobros(contrato, confirmar=False)
            db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo registrar el pago: {exc.orig}")
    except Exception:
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
        raise ValueError(f"No se pudo actualizar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
    return pago


def actualizar_estado_deposito(
    contrato_id: int, nuevo_estado: str, cuenta_id: int | None = None
) -> Contrato:
    """Marca el depósito DEVUELTO o RETENIDO (solo desde PAGADO, terminal)."""
    if (
        not isinstance(nuevo_estado, str)
        or nuevo_estado.strip().upper() not in ("DEVUELTO", "RETENIDO")
    ):
        raise ValueError("Estado inválido. Permitidos: DEVUELTO, RETENIDO.")
    destino = nuevo_estado.strip().upper()
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    contrato = Contrato.query.filter_by(
        id=contrato_id, cuenta_id=int(cuenta_id)
    ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    _monto_deposito_exigible(contrato)
    actual = contrato.deposito_estado or "PENDIENTE"
    if actual != "PAGADO":
        raise ValueError(
            f"Solo se puede registrar la devolución o retención de un depósito "
            f"totalmente cobrado (estado actual: {actual})."
        )
    contrato.deposito_estado = destino
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return contrato


def requiere_liquidacion_deposito(contrato: Contrato) -> bool:
    """Indica si el depósito quedó en custodia pendiente de liquidación.

    Verdadero cuando hay depósito pactado con dinero cobrado (total o
    parcial) y el estado no es terminal (DEVUELTO/RETENIDO). Los
    contratos sin depósito o ya liquidados responden False.
    """
    try:
        _monto_deposito_exigible(contrato)
    except ValueError:
        return False
    if getattr(contrato, "deposito_estado", None) in ("DEVUELTO", "RETENIDO"):
        return False
    return _total_deposito_cobrado(contrato.id) > Decimal("0.00")


def obtener_depositos_pendientes_liquidacion(
    cuenta_id: int | None = None,
) -> dict:
    """Lista contratos no activos con depósito en custodia sin liquidar.

    Con cuenta_id solo considera contratos de esa cuenta (multi-tenant).
    Retorna {"pendientes": [...], "cantidad": n, "total_en_custodia": x}
    con los campos que consume el Dashboard (id, propiedad, inquilino,
    fecha_fin, monto_deposito, total_cobrado, estado_deposito).
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    consulta = Contrato.query.filter(
        Contrato.estado.in_(("finalizado", "rescindido"))
    )
    consulta = consulta.filter_by(cuenta_id=int(cuenta_id))
    # Carga anticipada + batch de agregados: la lista de custodia se armaba con
    # un SELECT de propiedad/inquilino y hasta dos agregados por contrato.
    contratos = (
        consulta.order_by(Contrato.fecha_fin.asc())
        .options(joinedload(Contrato.propiedad), joinedload(Contrato.inquilino))
        .all()
    )
    sumas_deposito = _sumas_deposito_por_contrato([contrato.id for contrato in contratos])
    pendientes = []
    for contrato in contratos:
        # Réplica en memoria de `requiere_liquidacion_deposito` (sin queries):
        # depósito exigible, sin estado terminal y con dinero cobrado.
        if getattr(contrato, "deposito_estado", None) in ("DEVUELTO", "RETENIDO"):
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
    }
    for columna, clausula in agregados.items():
        if columna not in existentes:
            db.session.execute(text(f"ALTER TABLE pagos {clausula}"))
    db.session.commit()
    try:
        db.session.execute(text("UPDATE pagos SET cuenta_id = 1 WHERE cuenta_id IS NULL"))
        db.session.execute(text("UPDATE pagos SET concepto = 'ALQUILER' WHERE concepto IS NULL"))
        db.session.commit()
    except Exception:
        db.session.rollback()


def eliminar_pago(pago_id: int, cuenta_id: int | None = None) -> None:
    """Anula un pago registrado eliminándolo por id (filtrado por cuenta).

    Si era un cobro de depósito, refresca el estado de garantía del
    contrato en la misma transacción (PAGADO vuelve a PENDIENTE al
    quedar saldo): borrado y estado confirman juntos o se revierten.
    """
    pago = obtener_pago_por_id(pago_id, cuenta_id=cuenta_id)
    era_deposito = (pago.concepto or "ALQUILER") == "DEPOSITO"
    contrato_id = pago.contrato_id
    contrato = None
    if era_deposito:
        contrato = pago.contrato or db.session.get(Contrato, contrato_id)
    try:
        with db.session.begin_nested():
            db.session.delete(pago)
            db.session.flush()
            if era_deposito and contrato is not None:
                _actualizar_estado_deposito_por_cobros(contrato, confirmar=False)
                db.session.flush()
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        raise ValueError(f"No se pudo eliminar el pago: {exc.orig}")
    except Exception:
        db.session.rollback()
        raise
