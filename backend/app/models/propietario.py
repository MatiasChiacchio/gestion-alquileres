"""Modelo de dominio Propietario (beneficiario de una o más propiedades)."""
from datetime import datetime

from app import db


class Propietario(db.Model):
    """Entidad de persistencia para el dueño/beneficiario de inmuebles.

    Vive dentro de una cuenta (tenant): el aislamiento es estricto por
    ``cuenta_id`` y toda la capa de servicios opera fail-closed.
    """

    __tablename__ = "propietarios"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    # El DNI/CUIT es único por cuenta (no global): dos cuentas distintas
    # pueden registrar el mismo documento sin colisionar.
    __table_args__ = (
        db.UniqueConstraint("cuenta_id", "dni_cuit", name="uq_propietario_cuenta_dni"),
        db.Index("ix_propietarios_cuenta_id", "cuenta_id"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False)
    nombre_completo = db.Column(db.String(150), nullable=False)
    dni_cuit = db.Column(db.String(20), nullable=True)
    email = db.Column(db.String(120), nullable=True)
    telefono = db.Column(db.String(50), nullable=True)
    cbu_alias = db.Column(db.String(120), nullable=True)
    notas = db.Column(db.String(500), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    # Relación uno a muchos con propiedades (FK nullable del lado hijo).
    propiedades = db.relationship("Propiedad", back_populates="propietario", lazy="select")
    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="propietarios", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del propietario."""
        return f"<Propietario {self.id} {self.nombre_completo}>"

    def to_dict(self, incluir_cantidad: bool = False) -> dict:
        """Serializa el propietario a diccionario apto para JSON."""
        datos = {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "nombre_completo": self.nombre_completo,
            "dni_cuit": self.dni_cuit,
            "email": self.email,
            "telefono": self.telefono,
            "cbu_alias": self.cbu_alias,
            "notas": self.notas,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if incluir_cantidad:
            try:
                datos["cantidad_propiedades"] = len(self.propiedades or [])
            except Exception:
                datos["cantidad_propiedades"] = 0
        return datos
