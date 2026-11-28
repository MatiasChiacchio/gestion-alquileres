"""Enlaces de cobro de Mercado Pago (preferencia -> tenant/contrato/período).

Permite rutear el webhook público (sin JWT) a la cuenta correcta sin
adivinar tokens. Única capa con commit()/rollback() para esta tabla.
"""
from decimal import Decimal
import logging

from sqlalchemy.exc import IntegrityError

from app import db
from app.models.contrato import Contrato
from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago
from app.utils.errores import ConflictoError, NoEncontradoError, ValidacionError

logger = logging.getLogger(__name__)

ESTADOS_ENLACE = ("pendiente", "aprobado", "rechazado", "expirado")


def crear_enlace(
    cuenta_id: int,
    contrato_id: int,
    periodo: str,
    preference_id: str,
    init_point: str,
    monto_total: Decimal,
    monto_base: Decimal,
    interes_estimado: Decimal,
) -> EnlaceCobroMercadoPago:
    """Persiste el mapeo de una preferencia recién creada."""
    enlace = EnlaceCobroMercadoPago(
        cuenta_id=int(cuenta_id),
        contrato_id=int(contrato_id),
        periodo=periodo,
        preference_id=preference_id.strip(),
        init_point=init_point.strip(),
        monto_total=monto_total,
        monto_base=monto_base,
        interes_estimado=interes_estimado,
        estado="pendiente",
    )
    try:
        db.session.add(enlace)
        db.session.commit()
    except IntegrityError as exc:
        db.session.rollback()
        logger.warning("Conflicto de integridad al registrar enlace de cobro: %s", exc.orig)
        raise ConflictoError("No se pudo registrar el enlace de cobro por un conflicto de datos.")
    except Exception:
        db.session.rollback()
        raise
    return enlace


def obtener_por_preferencia(preference_id: str | None) -> EnlaceCobroMercadoPago | None:
    """Busca el enlace por preference_id (routing alternativo del webhook)."""
    identificador = (preference_id or "").strip() if isinstance(preference_id, str) else ""
    if not identificador:
        return None
    return EnlaceCobroMercadoPago.query.filter_by(preference_id=identificador).first()


def obtener_por_payment(mp_payment_id: str | None) -> EnlaceCobroMercadoPago | None:
    """Busca el enlace ya conciliado por mp_payment_id."""
    identificador = (mp_payment_id or "").strip() if isinstance(mp_payment_id, str) else ""
    if not identificador:
        return None
    return EnlaceCobroMercadoPago.query.filter_by(mp_payment_id=identificador).first()


def marcar_conciliado(
    enlace: EnlaceCobroMercadoPago,
    mp_payment_id: str,
    pago_id: int,
    estado: str = "aprobado",
    confirmar: bool = True,
) -> EnlaceCobroMercadoPago:
    """Marca el enlace como conciliado con el pago local."""
    if estado not in ESTADOS_ENLACE:
        raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_ENLACE)}.")
    enlace.mp_payment_id = mp_payment_id.strip()
    enlace.pago_id = int(pago_id)
    enlace.estado = estado
    if confirmar:
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise
    return enlace


def generar_preferencia_cobro(
    contrato_id, periodo: str | None, cuenta_id: int | None
) -> dict:
    """Orquesta cálculo de saldo/mora, preferencia MP y persistencia del enlace."""
    from app.services import (
        mercadopago_config_service,
        mercadopago_service,
        pago_service,
    )

    if cuenta_id is None:
        raise ValidacionError("Cuenta de sesión no resuelta.")
    try:
        cid = int(contrato_id)
    except (TypeError, ValueError):
        raise ValidacionError("El contrato es inválido.")

    cuenta = int(cuenta_id)
    estado = pago_service.obtener_estado_saldo(cid, periodo, cuenta_id=cuenta)
    if estado["saldo_restante"] is not None and float(estado["saldo_restante"]) <= 0:
        raise ValidacionError(
            f"El período {estado['periodo']} ya se encuentra totalmente saldado."
        )
    contrato = Contrato.query.filter_by(id=cid, cuenta_id=cuenta).first()
    if contrato is None:
        raise NoEncontradoError(f"Contrato con id {cid} no encontrado.")
    try:
        token = mercadopago_config_service.obtener_token_cuenta(cuenta)
    except ValueError as exc:
        if "vinculado" in str(exc).lower():
            raise ConflictoError(str(exc)) from exc
        raise
    base = Decimal(str(estado["saldo_restante"]))
    mora = Decimal(str(estado["interes_estimado"]))
    total = base + mora
    preferencia = mercadopago_service.crear_preferencia_cuenta(
        contrato, total, estado["periodo"], token
    )
    enlace = crear_enlace(
        cuenta,
        contrato.id,
        estado["periodo"],
        preferencia["preference_id"],
        preferencia["init_point"],
        total,
        base,
        mora,
    )
    return {
        "init_point": preferencia["init_point"],
        "preference_id": preferencia["preference_id"],
        "external_reference": mercadopago_service.formatear_referencia(
            cuenta, contrato.id, estado["periodo"]
        ),
        "monto_total": float(total),
        "monto_base": float(base),
        "interes_estimado": float(mora),
        "enlace_id": enlace.id,
    }
