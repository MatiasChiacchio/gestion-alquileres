"""Modelo de dominio Inquilino."""
from app import db
from app.utils.fechas import ahora_utc_naive


class Inquilino(db.Model):
    """Entidad de persistencia para un inquilino."""

    __tablename__ = "inquilinos"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    # El DNI es único por cuenta (no global): dos propietarios distintos
    # pueden registrar el mismo DNI sin colisionar.
    __table_args__ = (
        db.UniqueConstraint("cuenta_id", "dni", name="uq_inquilino_cuenta_dni"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    nombre = db.Column(db.String(100), nullable=False)
    apellido = db.Column(db.String(100), nullable=False)
    dni = db.Column(db.String(20), nullable=False)
    telefono = db.Column(db.String(50), nullable=True)
    email = db.Column(db.String(120), nullable=True)
    activo = db.Column(db.Boolean, nullable=False, default=True, index=True)
    archivado_en = db.Column(db.DateTime, nullable=True)
    actualizado_en = db.Column(db.DateTime, nullable=True, onupdate=ahora_utc_naive)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    # Relación uno a muchos con contratos.
    contratos = db.relationship("Contrato", back_populates="inquilino", lazy="select")
    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="inquilinos", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del inquilino."""
        return f"<Inquilino {self.id} {self.nombre} {self.apellido}>"

    def to_dict(self) -> dict:
        """Serializa el inquilino a diccionario apto para JSON."""
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "nombre": self.nombre,
            "apellido": self.apellido,
            "dni": self.dni,
            "telefono": self.telefono,
            "email": self.email,
            "activo": True if self.activo is None else bool(self.activo),
            "archivado_en": self.archivado_en.isoformat() if self.archivado_en else None,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
