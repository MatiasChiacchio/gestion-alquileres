"""Modelo de dominio Cuenta (propietario / tenant)."""
from app import db
from app.utils.fechas import ahora_utc_naive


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
    # Datos bancarios de transferencia propios del tenant (evita fugas entre cuentas).
    transfer_banco = db.Column(db.String(100), nullable=True)
    transfer_cbu = db.Column(db.String(50), nullable=True)
    transfer_alias = db.Column(db.String(100), nullable=True)
    transfer_titular = db.Column(db.String(150), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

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
    auditoria_eventos = db.relationship(
        "AuditoriaEvento",
        back_populates="cuenta",
        lazy="select",
        cascade="all, delete-orphan",
    )
    contrato_ajustes = db.relationship(
        "ContratoAjuste",
        back_populates="cuenta",
        lazy="select",
        cascade="all, delete-orphan",
    )
    secuencias_cuenta = db.relationship(
        "SecuenciaCuenta",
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
            "transfer_banco": self.transfer_banco,
            "transfer_cbu": self.transfer_cbu,
            "transfer_alias": self.transfer_alias,
            "transfer_titular": self.transfer_titular,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
