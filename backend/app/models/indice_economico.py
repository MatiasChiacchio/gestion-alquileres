"""Modelo de dominio IndiceEconomico (IPC mensual INDEC)."""
from app import db
from app.utils.fechas import ahora_utc_naive


class IndiceEconomico(db.Model):
    """Índice económico mensual para ajustes de canon locativo.

    `periodo` es el primer día del mes medido (ej. 2026-07-01) y
    `valor_mensual` el porcentaje mensual publicado (ej. 3.4 = 3,4 %).
    La serie es global (sin tenant): el IPC es único para todos.
    """

    __tablename__ = "indices_economicos"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite).
    __table_args__ = (
        db.UniqueConstraint("tipo", "periodo", name="uq_indice_tipo_periodo"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    tipo = db.Column(db.String(20), nullable=False, default="IPC")
    periodo = db.Column(db.Date, nullable=False)
    valor_mensual = db.Column(db.Numeric(8, 4), nullable=False)
    fecha_publicacion = db.Column(db.Date, nullable=True)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    def __repr__(self) -> str:
        """Representación legible del índice."""
        return f"<IndiceEconomico {self.tipo} {self.periodo} {self.valor_mensual}>"

    def to_dict(self) -> dict:
        """Serializa el índice a diccionario apto para JSON."""
        return {
            "id": self.id,
            "tipo": self.tipo,
            "periodo": self.periodo.isoformat() if self.periodo else None,
            "valor_mensual": float(self.valor_mensual) if self.valor_mensual is not None else None,
            "fecha_publicacion": self.fecha_publicacion.isoformat() if self.fecha_publicacion else None,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }
