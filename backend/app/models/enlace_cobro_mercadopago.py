"""Modelo de dominio EnlaceCobroMercadoPago (preferencia -> tenant/contrato/período)."""
from app import db
from app.utils.fechas import ahora_utc_naive


class EnlaceCobroMercadoPago(db.Model):
    """Mapeo de una preferencia de Mercado Pago a su cobro local.

    Imprescindible para el webhook público (sin JWT): permite resolver la
    cuenta/contrato/período desde el preference_id sin adivinar el token.
    """

    __tablename__ = "enlaces_cobro_mercadopago"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    __table_args__ = (
        db.Index("ix_enlaces_mp_cuenta_contrato", "cuenta_id", "contrato_id"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False)
    contrato_id = db.Column(db.Integer, db.ForeignKey("contratos.id"), nullable=False)
    periodo = db.Column(db.String(7), nullable=False)
    preference_id = db.Column(db.String(64), nullable=False, unique=True)
    init_point = db.Column(db.Text, nullable=False)
    monto_total = db.Column(db.Numeric(12, 2), nullable=False)
    monto_base = db.Column(db.Numeric(12, 2), nullable=False)
    interes_estimado = db.Column(db.Numeric(12, 2), nullable=False, default=0)
    estado = db.Column(db.String(20), nullable=False, default="pendiente")
    mp_payment_id = db.Column(db.String(64), nullable=True, unique=True)
    pago_id = db.Column(
        db.Integer, db.ForeignKey("pagos.id", ondelete="SET NULL"), nullable=True
    )
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="enlaces_cobro_mercadopago", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del enlace de cobro."""
        return f"<EnlaceMP {self.preference_id} contrato={self.contrato_id} periodo={self.periodo}>"

    def to_dict(self) -> dict:
        """Serializa el enlace a diccionario apto para JSON."""
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "contrato_id": self.contrato_id,
            "periodo": self.periodo,
            "preference_id": self.preference_id,
            "init_point": self.init_point,
            "monto_total": float(self.monto_total) if self.monto_total is not None else None,
            "monto_base": float(self.monto_base) if self.monto_base is not None else None,
            "interes_estimado": float(self.interes_estimado)
            if self.interes_estimado is not None
            else 0.0,
            "estado": self.estado,
            "mp_payment_id": self.mp_payment_id,
            "pago_id": self.pago_id,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
