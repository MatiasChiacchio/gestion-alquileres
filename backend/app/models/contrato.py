"""Modelo de dominio Contrato."""
from decimal import Decimal

from app import db
from app.utils import ajustes_calendario
from app.utils.fechas import ahora_utc_naive


class Contrato(db.Model):
    """Entidad de persistencia para un contrato de alquiler."""

    __tablename__ = "contratos"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    # Índices compuestos: bandeja por estado, alertas por vencimiento y
    # onboarding/garantía por fecha de inicio, siempre acotados por cuenta.
    __table_args__ = (
        db.Index("ix_contratos_cuenta_estado", "cuenta_id", "estado"),
        db.Index("ix_contratos_cuenta_fecha_fin", "cuenta_id", "fecha_fin"),
        db.Index("ix_contratos_cuenta_fecha_inicio", "cuenta_id", "fecha_inicio"),
        db.UniqueConstraint("cuenta_id", "numero", name="uq_contrato_cuenta_numero"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    # Numeración correlativa legible por cuenta (1, 2, 3...), inmune a saltos de TiDB.
    numero = db.Column(db.Integer, nullable=True)
    propiedad_id = db.Column(db.Integer, db.ForeignKey("propiedades.id"), nullable=False, index=True)
    inquilino_id = db.Column(db.Integer, db.ForeignKey("inquilinos.id"), nullable=False, index=True)
    fecha_inicio = db.Column(db.Date, nullable=False)
    fecha_fin = db.Column(db.Date, nullable=False)
    monto_mensual = db.Column(db.Numeric(12, 2), nullable=False)
    # Depósito en garantía: monto exigible (None = no pactado, neutral) y
    # estado del ciclo PENDIENTE -> PAGADO -> DEVUELTO | RETENIDO.
    deposito_monto = db.Column(db.Numeric(12, 2), nullable=True)
    deposito_estado = db.Column(db.String(20), nullable=True)
    deposito_monto_devuelto = db.Column(db.Numeric(12, 2), nullable=True)
    deposito_monto_retenido = db.Column(db.Numeric(12, 2), nullable=True)
    deposito_motivo_liquidacion = db.Column(db.String(255), nullable=True)
    deposito_fecha_liquidacion = db.Column(db.Date, nullable=True)
    deposito_origen_monto = db.Column(db.Numeric(12, 2), nullable=True)
    contrato_anterior_id = db.Column(
        db.Integer, db.ForeignKey("contratos.id", ondelete="SET NULL"), nullable=True
    )
    # Copia digitalizada del contrato físico firmado (PDF o imagen),
    # almacenada en backend/uploads/contratos/ (solo el nombre de archivo).
    archivo_adjunto = db.Column(db.String(255), nullable=True)
    # Día límite de pago mensual (1-31) y % diario de punitorio por mora.
    dia_pago = db.Column(db.SmallInteger, nullable=False, default=10)
    porcentaje_mora_diaria = db.Column(db.Numeric(5, 2), nullable=False, default=0)
    estado = db.Column(db.String(20), nullable=False, default="activo", index=True)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)
    # Trazabilidad de rescisión: solo se cargan al pasar a 'rescindido'.
    fecha_rescision = db.Column(db.Date, nullable=True)
    motivo_rescision = db.Column(db.String(255), nullable=True)
    # Idempotencia de avisos: True una vez notificado el vencimiento a 30 días.
    notificado_vencimiento_30d = db.Column(db.Boolean, default=False, nullable=False)
    # Actualización del canon por IPC: tipo de índice ('IPC'), cada cuántos
    # meses se ajusta (trimestral = 3) y último ajuste aplicado (None = nunca,
    # se toma fecha_inicio como base del primer trimestre).
    tipo_ajuste = db.Column(db.String(20), nullable=False, default="IPC")
    frecuencia_ajuste_meses = db.Column(db.SmallInteger, nullable=False, default=3)
    fecha_ultimo_ajuste = db.Column(db.Date, nullable=True)

    # Relaciones muchos a uno con propiedad e inquilino.
    propiedad = db.relationship("Propiedad", back_populates="contratos", lazy="select")
    inquilino = db.relationship("Inquilino", back_populates="contratos", lazy="select")
    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="contratos", lazy="select")
    # Relación uno a muchos con pagos.
    pagos = db.relationship(
        "Pago",
        back_populates="contrato",
        lazy="select",
        cascade="all, delete-orphan",
    )
    ajustes = db.relationship(
        "ContratoAjuste",
        back_populates="contrato",
        lazy="select",
        cascade="all, delete-orphan",
    )

    def __repr__(self) -> str:
        """Representación legible del contrato."""
        return f"<Contrato {self.id} propiedad={self.propiedad_id} inquilino={self.inquilino_id}>"

    def to_dict(self) -> dict:
        """Serializa el contrato a diccionario apto para JSON."""
        monto_dec = Decimal(str(self.monto_mensual)) if self.monto_mensual is not None else None
        expensas_dec = None
        try:
            propiedad = getattr(self, "propiedad", None)
            bruto = getattr(propiedad, "expensas", None) if propiedad is not None else None
            if bruto is not None:
                expensas_dec = Decimal(str(bruto))
        except Exception:
            expensas_dec = None
        total_dec = None
        if monto_dec is not None:
            total_dec = monto_dec + (expensas_dec or Decimal("0.00"))
        monto = float(monto_dec) if monto_dec is not None else None
        expensas = float(expensas_dec) if expensas_dec is not None else None
        total = float(total_dec) if total_dec is not None else None
        ajuste = self._estado_ajuste()
        return {
            "id": self.id,
            "numero": self.numero,
            "cuenta_id": self.cuenta_id,
            "propiedad_id": self.propiedad_id,
            "inquilino_id": self.inquilino_id,
            "fecha_inicio": self.fecha_inicio.isoformat() if self.fecha_inicio else None,
            "fecha_fin": self.fecha_fin.isoformat() if self.fecha_fin else None,
            "monto_mensual": monto,
            # Expensas vigentes de la propiedad (a cargo del inquilino) y
            # total mensual estimado (canon + expensas) para desglose en cobros.
            "expensas_mensuales": expensas,
            "monto_total_mensual": total,
            "deposito_monto": float(self.deposito_monto) if self.deposito_monto is not None else None,
            "deposito_estado": self.deposito_estado,
            "deposito_monto_devuelto": (
                float(self.deposito_monto_devuelto)
                if self.deposito_monto_devuelto is not None
                else None
            ),
            "deposito_monto_retenido": (
                float(self.deposito_monto_retenido)
                if self.deposito_monto_retenido is not None
                else None
            ),
            "deposito_motivo_liquidacion": self.deposito_motivo_liquidacion,
            "deposito_fecha_liquidacion": (
                self.deposito_fecha_liquidacion.isoformat()
                if self.deposito_fecha_liquidacion
                else None
            ),
            "deposito_origen_monto": (
                float(self.deposito_origen_monto)
                if self.deposito_origen_monto is not None
                else None
            ),
            "contrato_anterior_id": self.contrato_anterior_id,
            "archivo_adjunto": self.archivo_adjunto,
            "dia_pago": int(self.dia_pago) if self.dia_pago is not None else 10,
            "porcentaje_mora_diaria": float(self.porcentaje_mora_diaria) if self.porcentaje_mora_diaria is not None else 0.0,
            "estado": self.estado,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
            "fecha_rescision": self.fecha_rescision.isoformat() if self.fecha_rescision else None,
            "motivo_rescision": self.motivo_rescision,
            "notificado_vencimiento_30d": bool(self.notificado_vencimiento_30d),
            # Ajuste IPC del canon locativo (las expensas no se ajustan).
            "tipo_ajuste": self.tipo_ajuste or "IPC",
            "frecuencia_ajuste_meses": int(self.frecuencia_ajuste_meses) if self.frecuencia_ajuste_meses is not None else 3,
            "fecha_ultimo_ajuste": self.fecha_ultimo_ajuste.isoformat() if self.fecha_ultimo_ajuste else None,
            # Próximo ajuste proyectado a futuro (nunca una fecha pasada) y
            # arrastre de ciclos vencidos sin aplicar.
            "fecha_proximo_ajuste": ajuste["fecha_proximo_ajuste"],
            "fecha_ajuste_pendiente": ajuste["fecha_ajuste_pendiente"],
            "ajuste_pendiente": ajuste["ajuste_pendiente"],
            "periodos_ajuste_pendientes": ajuste["periodos_pendientes"],
        }

    def _estado_ajuste(self) -> dict:
        """Estado del ciclo de ajuste IPC (proyección + arrastre pendiente).

        La proyección avanza la periodicidad hasta quedar a futuro, de modo
        que un contrato iniciado en ciclos anteriores no exponga fechas de
        ajuste ya vencidas. Ante cualquier inconsistencia retorna claves
        neutras en lugar de romper la serialización del listado.
        """
        neutro = {
            "fecha_proximo_ajuste": None,
            "fecha_ajuste_pendiente": None,
            "ajuste_pendiente": False,
            "periodos_pendientes": 0,
        }
        try:
            return ajustes_calendario.estado_ajuste_contrato(self)
        except Exception:
            return neutro
