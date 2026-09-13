"""Modelo de dominio Inquilino."""
from datetime import datetime

from app import db


class Inquilino(db.Model):
    """Entidad de persistencia para un inquilino."""

    __tablename__ = "inquilinos"

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    nombre = db.Column(db.String(100), nullable=False)
    apellido = db.Column(db.String(100), nullable=False)
    dni = db.Column(db.String(20), unique=True, nullable=False)
    telefono = db.Column(db.String(50), nullable=True)
    email = db.Column(db.String(120), nullable=True)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    # Relación uno a muchos con contratos.
    contratos = db.relationship("Contrato", back_populates="inquilino", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del inquilino."""
        return f"<Inquilino {self.id} {self.nombre} {self.apellido}>"

    def to_dict(self) -> dict:
        """Serializa el inquilino a diccionario apto para JSON."""
        return {
            "id": self.id,
            "nombre": self.nombre,
            "apellido": self.apellido,
            "dni": self.dni,
            "telefono": self.telefono,
            "email": self.email,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
