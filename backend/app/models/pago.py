"""Modelo de dominio Pago."""
from app import db
from app.utils.fechas import ahora_utc_naive


class Pago(db.Model):
    """Entidad de persistencia para un pago de alquiler."""

    __tablename__ = "pagos"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    # Índices compuestos: el agregado de saldos filtra (contrato, período,
    # concepto); el historial y la bandeja mensual filtran por cuenta.
    __table_args__ = (
        db.Index(
            "ix_pagos_contrato_periodo_concepto",
            "contrato_id",
            "periodo",
            "concepto",
        ),
        db.Index("ix_pagos_cuenta_fecha_pago", "cuenta_id", "fecha_pago"),
        db.Index("ix_pagos_cuenta_concepto", "cuenta_id", "concepto"),
        db.Index("ix_pagos_contrato_periodo_estado", "contrato_id", "periodo", "estado"),
        db.UniqueConstraint("cuenta_id", "idempotency_key", name="uq_pago_cuenta_idempotency"),
        db.UniqueConstraint("cuenta_id", "numero", name="uq_pago_cuenta_numero"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    # Numeración correlativa legible de recibos por cuenta (1, 2, 3...).
    numero = db.Column(db.Integer, nullable=True)
    contrato_id = db.Column(db.Integer, db.ForeignKey("contratos.id"), nullable=False, index=True)
    monto = db.Column(db.Numeric(12, 2), nullable=False)
    fecha_pago = db.Column(db.Date, nullable=False)
    periodo = db.Column(db.String(7), nullable=False)
    medio_pago = db.Column(db.String(50), nullable=False)
    # Concepto del cobro: ALQUILER (canon mensual, con mora) o DEPOSITO
    # (garantía, sin mora ni devengamiento por período).
    concepto = db.Column(db.String(20), nullable=False, default="ALQUILER")
    # Trazabilidad contable de mora: días de atraso e interés aplicado.
    dias_retraso = db.Column(db.Integer, nullable=False, default=0)
    interes_mora = db.Column(db.Numeric(12, 2), nullable=False, default=0)
    # Idempotencia de conciliación con Mercado Pago: payment_id externo único.
    # NULL para cobros manuales; UNIQUE impide duplicar un webhook reintentado.
    mp_payment_id = db.Column(db.String(64), nullable=True, unique=True)
    # Borrado lógico / inmutabilidad contable e idempotencia manual persistida.
    estado = db.Column(db.String(20), nullable=False, default="VIGENTE", index=True)
    anulado_en = db.Column(db.DateTime, nullable=True)
    anulado_por_id = db.Column(
        db.Integer, db.ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True
    )
    motivo_anulacion = db.Column(db.String(255), nullable=True)
    creado_por_id = db.Column(
        db.Integer, db.ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True
    )
    idempotency_key = db.Column(db.String(100), nullable=True)
    # Snapshot contable del desglose vigente al momento de registrar el pago.
    canon_pactado_snapshot = db.Column(db.Numeric(12, 2), nullable=True)
    expensas_snapshot = db.Column(db.Numeric(12, 2), nullable=True)
    total_pactado_snapshot = db.Column(db.Numeric(12, 2), nullable=True)
    es_proporcional_snapshot = db.Column(db.Boolean, nullable=True)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    # Relación muchos a uno con contrato.
    contrato = db.relationship("Contrato", back_populates="pagos", lazy="select")
    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="pagos", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del pago."""
        return f"<Pago {self.id} contrato={self.contrato_id} periodo={self.periodo}>"

    def to_dict(self) -> dict:
        """Serializa el pago a diccionario apto para JSON."""
        return {
            "id": self.id,
            "numero": self.numero,
            "cuenta_id": self.cuenta_id,
            "contrato_id": self.contrato_id,
            "monto": float(self.monto) if self.monto is not None else None,
            "fecha_pago": self.fecha_pago.isoformat() if self.fecha_pago else None,
            "periodo": self.periodo,
            "medio_pago": self.medio_pago,
            "concepto": self.concepto or "ALQUILER",
            "dias_retraso": int(self.dias_retraso) if self.dias_retraso is not None else 0,
            "interes_mora": float(self.interes_mora) if self.interes_mora is not None else 0.0,
            "mp_payment_id": self.mp_payment_id,
            "estado": self.estado or "VIGENTE",
            "anulado_en": self.anulado_en.isoformat() if self.anulado_en else None,
            "anulado_por_id": self.anulado_por_id,
            "motivo_anulacion": self.motivo_anulacion,
            "creado_por_id": self.creado_por_id,
            "canon_pactado_snapshot": (
                float(self.canon_pactado_snapshot)
                if self.canon_pactado_snapshot is not None
                else None
            ),
            "expensas_snapshot": (
                float(self.expensas_snapshot)
                if self.expensas_snapshot is not None
                else None
            ),
            "total_pactado_snapshot": (
                float(self.total_pactado_snapshot)
                if self.total_pactado_snapshot is not None
                else None
            ),
            "es_proporcional_snapshot": (
                bool(self.es_proporcional_snapshot)
                if self.es_proporcional_snapshot is not None
                else None
            ),
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
