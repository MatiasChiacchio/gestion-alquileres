"""Modelo de dominio SecuenciaCuenta (numeración correlativa por tenant)."""
from app import db


class SecuenciaCuenta(db.Model):
    """Contador atómico por cuenta y entidad (evita saltos visibles de ID)."""

    __tablename__ = "secuencias_cuenta"
    __table_args__ = {"mysql_auto_id_cache": "1"}

    cuenta_id = db.Column(
        db.Integer,
        db.ForeignKey("cuentas.id", ondelete="CASCADE"),
        primary_key=True,
        nullable=False,
    )
    entidad = db.Column(db.String(30), primary_key=True, nullable=False)
    ultimo_numero = db.Column(db.Integer, nullable=False, default=0)

    cuenta = db.relationship("Cuenta", back_populates="secuencias_cuenta")

    def __repr__(self) -> str:
        """Representación legible de la secuencia por cuenta."""
        return (
            f"<SecuenciaCuenta cuenta={self.cuenta_id} "
            f"entidad={self.entidad} ultimo={self.ultimo_numero}>"
        )

    def to_dict(self) -> dict:
        """Serializa el estado del contador a diccionario apto para JSON."""
        return {
            "cuenta_id": self.cuenta_id,
            "entidad": self.entidad,
            "ultimo_numero": int(self.ultimo_numero or 0),
        }
