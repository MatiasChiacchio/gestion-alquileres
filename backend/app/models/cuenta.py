"""Modelo de dominio Cuenta (propietario / tenant)."""
from datetime import datetime

from app import db


class Cuenta(db.Model):
    """Entidad de persistencia para el aislamiento multi-propietario."""

    __tablename__ = "cuentas"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    __table_args__ = {"mysql_auto_id_cache": "1"}

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    nombre = db.Column(db.String(120), nullable=False)
    activo = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    # Relaciones uno a muchos con cada entidad del tenant.
    usuarios = db.relationship("Usuario", back_populates="cuenta", lazy="select")
    propiedades = db.relationship("Propiedad", back_populates="cuenta", lazy="select")
    inquilinos = db.relationship("Inquilino", back_populates="cuenta", lazy="select")
    contratos = db.relationship("Contrato", back_populates="cuenta", lazy="select")
    pagos = db.relationship("Pago", back_populates="cuenta", lazy="select")

    def __repr__(self) -> str:
        """Representación legible de la cuenta."""
        return f"<Cuenta {self.id} {self.nombre}>"

    def to_dict(self) -> dict:
        """Serializa la cuenta a diccionario apto para JSON."""
        return {
            "id": self.id,
            "nombre": self.nombre,
            "activo": self.activo,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
