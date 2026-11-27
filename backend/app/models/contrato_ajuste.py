"""Modelo de dominio ContratoAjuste (historial inmutable de ajustes IPC)."""
import json

from app import db
from app.utils.fechas import ahora_utc_naive


class ContratoAjuste(db.Model):
    """Registro histórico de cada actualización de canon aplicada a un contrato."""

    __tablename__ = "contrato_ajustes"
    __table_args__ = (
        db.Index(
            "ix_contrato_ajustes_contrato_vigencia", "contrato_id", "fecha_vigencia"
        ),
        db.Index("ix_contrato_ajustes_cuenta", "cuenta_id", "contrato_id"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(
        db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True
    )
    contrato_id = db.Column(
        db.Integer,
        db.ForeignKey("contratos.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    fecha_vigencia = db.Column(db.Date, nullable=False)
    monto_anterior = db.Column(db.Numeric(12, 2), nullable=False)
    monto_nuevo = db.Column(db.Numeric(12, 2), nullable=False)
    tipo_indice = db.Column(db.String(20), nullable=False, default="IPC")
    factor_compuesto = db.Column(db.Numeric(12, 6), nullable=True)
    inflacion_acumulada_pct = db.Column(db.Numeric(8, 2), nullable=True)
    meses_evaluados_json = db.Column(db.Text, nullable=True)
    aplicado_por_id = db.Column(
        db.Integer, db.ForeignKey("usuarios.id", ondelete="SET NULL"), nullable=True
    )
    creado_en = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    contrato = db.relationship("Contrato", back_populates="ajustes", lazy="select")
    cuenta = db.relationship("Cuenta", back_populates="contrato_ajustes", lazy="select")
    aplicado_por = db.relationship("Usuario", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del registro de ajuste."""
        return (
            f"<ContratoAjuste {self.id} contrato={self.contrato_id} "
            f"vigencia={self.fecha_vigencia} {self.monto_anterior}->{self.monto_nuevo}>"
        )

    def to_dict(self) -> dict:
        """Serializa el historial de ajuste a diccionario JSON."""
        meses = []
        if self.meses_evaluados_json:
            try:
                parsed = json.loads(self.meses_evaluados_json)
                if isinstance(parsed, list):
                    meses = parsed
            except (TypeError, ValueError):
                meses = []
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "contrato_id": self.contrato_id,
            "fecha_vigencia": (
                self.fecha_vigencia.isoformat() if self.fecha_vigencia else None
            ),
            "monto_anterior": (
                float(self.monto_anterior) if self.monto_anterior is not None else None
            ),
            "monto_nuevo": (
                float(self.monto_nuevo) if self.monto_nuevo is not None else None
            ),
            "tipo_indice": self.tipo_indice or "IPC",
            "factor_compuesto": (
                float(self.factor_compuesto)
                if self.factor_compuesto is not None
                else None
            ),
            "inflacion_acumulada_pct": (
                float(self.inflacion_acumulada_pct)
                if self.inflacion_acumulada_pct is not None
                else None
            ),
            "meses_evaluados": meses,
            "aplicado_por_id": self.aplicado_por_id,
            "creado_en": self.creado_en.isoformat() if self.creado_en else None,
        }
