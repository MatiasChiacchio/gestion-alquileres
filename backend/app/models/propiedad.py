"""Modelo de dominio Propiedad."""
from datetime import datetime
from decimal import Decimal

from app import db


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
    fecha_creacion = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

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
        precio = float(self.precio_base) if self.precio_base is not None else None
        expensas = float(self.expensas) if self.expensas is not None else None
        if precio is not None:
            costo_total = precio + (expensas or 0.0)
        else:
            costo_total = None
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
            "fecha_creacion": self.fecha_creacion.isoformat() if self.fecha_creacion else None,
        }

    def _direccion_completa(self) -> str:
        """Delegado a `propiedad_service.direccion_completa` (import diferido).

        Ante cualquier inconsistencia retorna la dirección base para no
        romper la serialización del listado.
        """
        try:
            from app.services import propiedad_service

            return propiedad_service.direccion_completa(self)
        except Exception:
            return self.direccion or "—"
