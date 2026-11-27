"""Modelo de dominio ConfiguracionMercadoPago (credenciales OAuth por tenant)."""
from app import db
from app.utils.fechas import ahora_utc_naive


class ConfiguracionMercadoPago(db.Model):
    """Credenciales de cobro de Mercado Pago de una cuenta (tenant).

    Una fila por cuenta (cuenta_id único). Los tokens se guardan cifrados
    con Fernet (nunca en plano). Solo ADMIN puede vincular/desvincular.
    """

    __tablename__ = "configuraciones_mercadopago"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    __table_args__ = {"mysql_auto_id_cache": "1"}

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, unique=True)
    mp_user_id = db.Column(db.String(64), nullable=True)
    access_token_cifrado = db.Column(db.Text, nullable=False)
    refresh_token_cifrado = db.Column(db.Text, nullable=True)
    public_key = db.Column(db.String(128), nullable=True)
    expira_en = db.Column(db.DateTime, nullable=True)
    activa = db.Column(db.Boolean, nullable=False, default=True)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)
    fecha_actualizacion = db.Column(
        db.DateTime, nullable=False, default=ahora_utc_naive, onupdate=ahora_utc_naive
    )

    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="configuracion_mercadopago", lazy="select")

    def __repr__(self) -> str:
        """Representación legible sin exponer tokens."""
        return f"<ConfiguracionMP cuenta={self.cuenta_id} activa={self.activa}>"

    def to_dict(self) -> dict:
        """Serializa el estado de vinculación sin exponer tokens cifrados."""
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "vinculada": bool(self.activa),
            "mp_user_id": self.mp_user_id,
            "activa": bool(self.activa),
            "expira_en": self.expira_en.isoformat() if self.expira_en else None,
            "fecha_actualizacion": self.fecha_actualizacion.isoformat()
            if self.fecha_actualizacion
            else None,
        }
