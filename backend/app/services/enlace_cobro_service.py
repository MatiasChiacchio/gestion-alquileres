"""Enlaces de cobro de Mercado Pago (preferencia -> tenant/contrato/período).

Permite rutear el webhook público (sin JWT) a la cuenta correcta sin
adivinar tokens. Única capa con commit()/rollback() para esta tabla.
"""
from decimal import Decimal

from sqlalchemy.exc import IntegrityError

from app import db
from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago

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
        raise ValueError(f"No se pudo registrar el enlace de cobro: {exc.orig}")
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
    enlace: EnlaceCobroMercadoPago, mp_payment_id: str, pago_id: int, estado: str = "aprobado"
) -> EnlaceCobroMercadoPago:
    """Marca el enlace como conciliado con el pago local."""
    if estado not in ESTADOS_ENLACE:
        raise ValueError(f"Estado inválido. Permitidos: {', '.join(ESTADOS_ENLACE)}.")
    enlace.mp_payment_id = mp_payment_id.strip()
    enlace.pago_id = int(pago_id)
    enlace.estado = estado
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        raise
    return enlace
