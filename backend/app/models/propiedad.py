"""Modelo de dominio Propiedad."""
from decimal import Decimal

from app import db
from app.utils.fechas import ahora_utc_naive
from app.utils.formato import formatear_direccion_completa


class Propiedad(db.Model):
    """Entidad de persistencia para una propiedad en alquiler."""

    __tablename__ = "propiedades"
    # TiDB reserva AUTO_INCREMENT en lotes de 30000 por defecto; con 1 los ids
    # son estrictamente consecutivos. Solo afecta a CREATE TABLE futuros (y se
    # ignora en SQLite); las tablas existentes se migran con el swap dedicado.
    # Índices compuestos para los filtros más frecuentes (tenant + estado /
    # beneficiario): evitan escaneos al listar y rendir por cuenta.
    __table_args__ = (
        db.Index("ix_propiedades_cuenta_estado", "cuenta_id", "estado"),
        db.Index("ix_propiedades_cuenta_propietario", "cuenta_id", "propietario_id"),
        {"mysql_auto_id_cache": "1"},
    )

    id = db.Column(db.Integer, primary_key=True, autoincrement=True)
    cuenta_id = db.Column(db.Integer, db.ForeignKey("cuentas.id"), nullable=False, index=True)
    # Beneficiario del inmueble dentro de la cuenta. Nullable para no romper
    # filas históricas (propiedades sin asignar) ni altas sin propietario.
    propietario_id = db.Column(
        db.Integer,
        db.ForeignKey("propietarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # Ubicación jerárquica: obligatorias por validación en altas nuevas;
    # NULLABLE para no romper filas históricas previas a esta columna.
    provincia = db.Column(db.String(100), nullable=True)
    localidad = db.Column(db.String(100), nullable=True)
    direccion = db.Column(db.String(255), nullable=False)
    tipo = db.Column(db.String(50), nullable=True)
    precio_base = db.Column(db.Numeric(12, 2), nullable=False, default=Decimal("0.00"))
    estado = db.Column(db.String(20), nullable=False, default="disponible", index=True)
    # Datos específicos de unidad (solo aplican si tipo == 'departamento').
    piso = db.Column(db.String(10), nullable=True)
    numero_depto = db.Column(db.String(10), nullable=True)
    torre = db.Column(db.String(50), nullable=True)
    expensas = db.Column(db.Numeric(12, 2), nullable=True)
    # Motivo/razón vigente del estado 'mantenimiento' (ej. "Reparación de
    # cañerías"). Es contexto operativo, no historial: el servicio lo limpia
    # cuando la propiedad vuelve a 'disponible' o pasa a 'alquilada'.
    motivo_mantenimiento = db.Column(db.String(255), nullable=True)
    activo = db.Column(db.Boolean, nullable=False, default=True, index=True)
    archivado_en = db.Column(db.DateTime, nullable=True)
    actualizado_en = db.Column(db.DateTime, nullable=True, onupdate=ahora_utc_naive)
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=ahora_utc_naive)

    # Relación uno a muchos con contratos.
    contratos = db.relationship("Contrato", back_populates="propiedad", lazy="select")
    # Tenant propietario: aislamiento estricto por cuenta.
    cuenta = db.relationship("Cuenta", back_populates="propiedades", lazy="select")
    # Beneficiario del inmueble (nullable: "sin asignar").
    propietario = db.relationship(
        "Propietario", back_populates="propiedades", lazy="select", passive_deletes=True
    )

    def __repr__(self) -> str:
        """Representación legible de la propiedad."""
        return f"<Propiedad {self.id} {self.direccion}>"

    def to_dict(self) -> dict:
        """Serializa la propiedad a diccionario apto para JSON."""
        precio_dec = Decimal(str(self.precio_base)) if self.precio_base is not None else None
        expensas_dec = Decimal(str(self.expensas)) if self.expensas is not None else None
        costo_total_dec = (
            precio_dec + (expensas_dec or Decimal("0.00"))
            if precio_dec is not None
            else None
        )
        precio = float(precio_dec) if precio_dec is not None else None
        expensas = float(expensas_dec) if expensas_dec is not None else None
        costo_total = float(costo_total_dec) if costo_total_dec is not None else None
        return {
            "id": self.id,
            "cuenta_id": self.cuenta_id,
            "propietario_id": self.propietario_id,
            "propietario_nombre": (
                getattr(self.propietario, "nombre_completo", None)
                if getattr(self, "propietario", None) is not None
                else None
            ),
            "provincia": self.provincia,
            "localidad": self.localidad,
            "direccion": self.direccion,
            "tipo": self.tipo,
            "precio_base": precio,
            # Alias de lectura para la UI (canon base mensual sin expensas).
            "precio_alquiler": precio,
            "estado": self.estado,
            "piso": self.piso,
            "numero_depto": self.numero_depto,
            "torre": self.torre,
            # Dirección con la unidad (piso/dpto/torre) para que cada unidad
            # de un mismo domicilio base sea unívoca en cobros y listados.
            "direccion_completa": self._direccion_completa(),
            "expensas": expensas,
            # Razón del mantenimiento vigente (None fuera de ese estado).
            "motivo_mantenimiento": self.motivo_mantenimiento,
            # Costo total mensual estimado (alquiler + expensas) para renderizado.
            "costo_total_mensual": costo_total,
            "activo": True if self.activo is None else bool(self.activo),
            "archivado_en": self.archivado_en.isoformat() if self.archivado_en else None,
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }

    def _direccion_completa(self) -> str:
        """Formatea dirección con unidad sin importar módulos de servicios."""
        try:
            return formatear_direccion_completa(self)
        except Exception:
            return self.direccion or "—"
