"""motivo de mantenimiento en propiedades

Revision ID: b5e2f7a1c9d4
Revises: c7d1a4b2e9f3
Create Date: 2026-10-20 00:00:00.000000

Agrega `propiedades.motivo_mantenimiento` (VARCHAR(255) nullable): razón
vigente cuando la propiedad está en estado 'mantenimiento'. El servicio de
dominio lo limpia al volver a 'disponible' o pasar a 'alquilada'.

Se usa `batch_alter_table` para que el upgrade/downgrade funcione igual en
MySQL/TiDB (ALTER TABLE nativo) y en SQLite (recreación de tabla), ya que
SQLite no soporta DROP COLUMN en versiones antiguas.
"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'b5e2f7a1c9d4'
down_revision = 'c7d1a4b2e9f3'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('propiedades', schema=None) as batch_op:
        batch_op.add_column(
            sa.Column('motivo_mantenimiento', sa.String(length=255), nullable=True)
        )


def downgrade():
    with op.batch_alter_table('propiedades', schema=None) as batch_op:
        batch_op.drop_column('motivo_mantenimiento')
