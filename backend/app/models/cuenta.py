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
    # Cascada a nivel ORM: al eliminar la cuenta se borra todo su grafo
    # (usuarios, propiedades, inquilinos, contratos y, vía Contrato, pagos).
    # Se resuelve en Python sin ON DELETE CASCADE porque las tablas
    # existentes en TiDB/MariaDB no lo tienen y no hay migración que lo
    # agregue; por eso no se usa passive_deletes (asumiría cascada en BD).
    usuarios = db.relationship(
        "Usuario", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    propiedades = db.relationship(
        "Propiedad", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    propietarios = db.relationship(
        "Propietario", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    inquilinos = db.relationship(
        "Inquilino", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    contratos = db.relationship(
        "Contrato", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    pagos = db.relationship(
        "Pago", back_populates="cuenta", lazy="select", cascade="all, delete-orphan"
    )
    configuracion_mercadopago = db.relationship(
        "ConfiguracionMercadoPago",
        back_populates="cuenta",
        lazy="select",
        cascade="all, delete-orphan",
        uselist=False,
    )
    enlaces_cobro_mercadopago = db.relationship(
        "EnlaceCobroMercadoPago",
        back_populates="cuenta",
        lazy="select",
        cascade="all, delete-orphan",
    )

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
