"""Modelo de dominio Usuario (acceso corporativo con roles y baja lógica)."""
from app import db
from app.utils.fechas import ahora_utc_naive

ROLES_VALIDOS = ("ADMIN", "OPERADOR")


class Usuario(db.Model):
    """Entidad de persistencia para las credenciales de acceso al sistema."""

    __tablename__ = "usuarios"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    __table_args__ = {"mysql_auto_id_cache": "1"}

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    nombre = db.Column(db.String(120), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=True)
    rol = db.Column(db.String(20), nullable=False, default="OPERADOR")
    activo = db.Column(db.Boolean, nullable=False, default=True)
    # Versión de credenciales: se incrementa al cambiar la clave o deshabilitar
    # la cuenta para revocar JWT y tokens de recupero emitidos previamente.
    token_version = db.Column(db.Integer, nullable=False, default=1)
    creado_en = db.Column(db.DateTime, nullable=True, default=ahora_utc_naive)

    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="usuarios", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del usuario (sin exponer el hash)."""
        return f"<Usuario {self.id} {self.username}>"

    def to_dict(self) -> dict:
        """Serializa el usuario a diccionario apto para JSON (sin el hash)."""
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "username": self.username,
            "email": self.email,
            "nombre": self.nombre,
            "rol": self.rol,
            "activo": self.activo,
            "creado_en": self.creado_en.isoformat() if self.creado_en else None,
        }
