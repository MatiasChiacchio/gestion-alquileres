"""Modelo de dominio Pago."""
from datetime import datetime

from app import db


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
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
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
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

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
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
