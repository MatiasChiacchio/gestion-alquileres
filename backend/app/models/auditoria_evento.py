"""Modelo de dominio AuditoriaEvento (trazabilidad de operaciones sensibles)."""
import json

from app import db
from app.utils.fechas import ahora_utc_naive


class AuditoriaEvento(db.Model):
    """Registro inmutable de eventos de auditoría por tenant."""

    __tablename__ = "auditoria_eventos"
    __table_args__ = (
        db.Index("ix_auditoria_cuenta_creado", "cuenta_id", "creado_en"),
        db.Index("ix_auditoria_cuenta_entidad", "cuenta_id", "entidad", "entidad_id"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    usuario_id = db.Column(
        db.Integer,
        db.ForeignKey("usuarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    entidad = db.Column(db.String(50), nullable=False)
    entidad_id = db.Column(db.Integer, nullable=True)
    accion = db.Column(db.String(50), nullable=False)
    detalle_json = db.Column(db.Text, nullable=True)
    ip = db.Column(db.String(64), nullable=True)
    creado_en = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    cuenta = db.relationship("Cuenta", back_populates="auditoria_eventos", lazy="select")
    usuario = db.relationship("Usuario", lazy="select")

    def __repr__(self) -> str:
        """Representación legible del evento de auditoría."""
        return f"<AuditoriaEvento {self.id} {self.entidad}:{self.accion}>"

    def to_dict(self) -> dict:
        """Serializa el evento a diccionario apto para JSON."""
        detalle = None
        if self.detalle_json:
            try:
                detalle = json.loads(self.detalle_json)
            except (TypeError, ValueError):
                detalle = None
        usuario = getattr(self, "usuario", None)
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "usuario_id": self.usuario_id,
            "usuario_nombre": getattr(usuario, "nombre", None) if usuario is not None else None,
            "usuario_username": getattr(usuario, "username", None) if usuario is not None else None,
            "entidad": self.entidad,
            "entidad_id": self.entidad_id,
            "accion": self.accion,
            "detalle": detalle,
            "ip": self.ip,
            "creado_en": self.creado_en.isoformat() if self.creado_en else None,
        }
