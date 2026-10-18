"""indices compuestos de rendimiento (tenant + filtros frecuentes)

Revision ID: c7d1a4b2e9f3
Revises: a98c00adad8e
Create Date: 2026-10-18 00:00:00.000000

Añade índices compuestos a las columnas usadas en WHERE/JOIN de las
consultas más calientes (bandeja de cobros, alertas, historial y rendición
por propietario). Los índices simples de FK ya existían; estos cubren el
patrón real de filtrado multi-tenant.

Nota: `create_all()` no altera tablas preexistentes en TiDB, por eso los
índices viven aquí además de en los `__table_args__` de los modelos (que
gobiernan los CREATE TABLE futuros y el esquema de la suite en SQLite).
"""
from alembic import op


# revision identifiers, used by Alembic.
revision = 'c7d1a4b2e9f3'
down_revision = 'a98c00adad8e'
branch_labels = None
depends_on = None


# (nombre, tabla, columnas) en orden de creación.
_INDICES = (
    ("ix_pagos_contrato_periodo_concepto", "pagos", ["contrato_id", "periodo", "concepto"]),
    ("ix_pagos_cuenta_fecha_pago", "pagos", ["cuenta_id", "fecha_pago"]),
    ("ix_pagos_cuenta_concepto", "pagos", ["cuenta_id", "concepto"]),
    ("ix_contratos_cuenta_estado", "contratos", ["cuenta_id", "estado"]),
    ("ix_contratos_cuenta_fecha_fin", "contratos", ["cuenta_id", "fecha_fin"]),
    ("ix_contratos_cuenta_fecha_inicio", "contratos", ["cuenta_id", "fecha_inicio"]),
    ("ix_propiedades_cuenta_estado", "propiedades", ["cuenta_id", "estado"]),
    ("ix_propiedades_cuenta_propietario", "propiedades", ["cuenta_id", "propietario_id"]),
)


def upgrade():
    for nombre, tabla, columnas in _INDICES:
        op.create_index(nombre, tabla, columnas, unique=False)


def downgrade():
    for nombre, tabla, columnas in reversed(_INDICES):
        op.drop_index(nombre, table_name=tabla)
