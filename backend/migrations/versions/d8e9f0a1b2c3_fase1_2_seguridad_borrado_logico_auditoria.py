"""seguridad, borrado logico, idempotencia y auditoria (Fases 1 y 2)

Revision ID: d8e9f0a1b2c3
Revises: b5e2f7a1c9d4
Create Date: 2026-11-26 19:55:00.000000

Agrega:
- Datos bancarios de transferencia por tenant en `cuentas`.
- Tabla `auditoria_eventos` con índices multi-tenant.
- Borrado lógico, trazabilidad e `idempotency_key` en `pagos`.
- Archivado lógico (`activo`, `archivado_en`, `actualizado_en`) en
  `propiedades`, `inquilinos` y `propietarios`.
"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'd8e9f0a1b2c3'
down_revision = 'b5e2f7a1c9d4'
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table('cuentas', schema=None) as batch_op:
        batch_op.add_column(sa.Column('transfer_banco', sa.String(length=100), nullable=True))
        batch_op.add_column(sa.Column('transfer_cbu', sa.String(length=50), nullable=True))
        batch_op.add_column(sa.Column('transfer_alias', sa.String(length=100), nullable=True))
        batch_op.add_column(sa.Column('transfer_titular', sa.String(length=150), nullable=True))

    op.create_table(
        'auditoria_eventos',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('cuenta_id', sa.Integer(), nullable=False),
        sa.Column('usuario_id', sa.Integer(), nullable=True),
        sa.Column('entidad', sa.String(length=50), nullable=False),
        sa.Column('entidad_id', sa.Integer(), nullable=True),
        sa.Column('accion', sa.String(length=50), nullable=False),
        sa.Column('detalle_json', sa.Text(), nullable=True),
        sa.Column('ip', sa.String(length=64), nullable=True),
        sa.Column('creado_en', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['cuenta_id'], ['cuentas.id'], name='fk_auditoria_cuenta'),
        sa.ForeignKeyConstraint(['usuario_id'], ['usuarios.id'], name='fk_auditoria_usuario', ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
        mysql_auto_id_cache='1',
    )
    with op.batch_alter_table('auditoria_eventos', schema=None) as batch_op:
        batch_op.create_index('ix_auditoria_eventos_cuenta_id', ['cuenta_id'], unique=False)
        batch_op.create_index('ix_auditoria_eventos_usuario_id', ['usuario_id'], unique=False)
        batch_op.create_index('ix_auditoria_cuenta_creado', ['cuenta_id', 'creado_en'], unique=False)
        batch_op.create_index('ix_auditoria_cuenta_entidad', ['cuenta_id', 'entidad', 'entidad_id'], unique=False)

    with op.batch_alter_table('pagos', schema=None) as batch_op:
        batch_op.add_column(sa.Column('estado', sa.String(length=20), nullable=False, server_default='VIGENTE'))
        batch_op.add_column(sa.Column('anulado_en', sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column('anulado_por_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('motivo_anulacion', sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column('creado_por_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('idempotency_key', sa.String(length=100), nullable=True))
        batch_op.create_foreign_key('fk_pagos_anulado_por', 'usuarios', ['anulado_por_id'], ['id'], ondelete='SET NULL')
        batch_op.create_foreign_key('fk_pagos_creado_por', 'usuarios', ['creado_por_id'], ['id'], ondelete='SET NULL')
        batch_op.create_index('ix_pagos_estado', ['estado'], unique=False)
        batch_op.create_index('ix_pagos_contrato_periodo_estado', ['contrato_id', 'periodo', 'estado'], unique=False)
        batch_op.create_unique_constraint('uq_pago_cuenta_idempotency', ['cuenta_id', 'idempotency_key'])

    for tabla in ('propiedades', 'inquilinos', 'propietarios'):
        with op.batch_alter_table(tabla, schema=None) as batch_op:
            batch_op.add_column(sa.Column('activo', sa.Boolean(), nullable=False, server_default=sa.true()))
            batch_op.add_column(sa.Column('archivado_en', sa.DateTime(), nullable=True))
            batch_op.add_column(sa.Column('actualizado_en', sa.DateTime(), nullable=True))
            batch_op.create_index(f'ix_{tabla}_activo', ['activo'], unique=False)


def downgrade():
    for tabla in ('propietarios', 'inquilinos', 'propiedades'):
        with op.batch_alter_table(tabla, schema=None) as batch_op:
            batch_op.drop_index(f'ix_{tabla}_activo')
            batch_op.drop_column('actualizado_en')
            batch_op.drop_column('archivado_en')
            batch_op.drop_column('activo')

    with op.batch_alter_table('pagos', schema=None) as batch_op:
        batch_op.drop_constraint('uq_pago_cuenta_idempotency', type_='unique')
        batch_op.drop_index('ix_pagos_contrato_periodo_estado')
        batch_op.drop_index('ix_pagos_estado')
        batch_op.drop_constraint('fk_pagos_creado_por', type_='foreignkey')
        batch_op.drop_constraint('fk_pagos_anulado_por', type_='foreignkey')
        batch_op.drop_column('idempotency_key')
        batch_op.drop_column('creado_por_id')
        batch_op.drop_column('motivo_anulacion')
        batch_op.drop_column('anulado_por_id')
        batch_op.drop_column('anulado_en')
        batch_op.drop_column('estado')

    with op.batch_alter_table('auditoria_eventos', schema=None) as batch_op:
        batch_op.drop_index('ix_auditoria_cuenta_entidad')
        batch_op.drop_index('ix_auditoria_cuenta_creado')
        batch_op.drop_index('ix_auditoria_eventos_usuario_id')
        batch_op.drop_index('ix_auditoria_eventos_cuenta_id')
    op.drop_table('auditoria_eventos')

    with op.batch_alter_table('cuentas', schema=None) as batch_op:
        batch_op.drop_column('transfer_titular')
        batch_op.drop_column('transfer_alias')
        batch_op.drop_column('transfer_cbu')
        batch_op.drop_column('transfer_banco')
