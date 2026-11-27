"""historial ipc, snapshots contables, deposito parcial y enlaces mp (Fases 3 y 4)

Revision ID: e1f2a3b4c5d6
Revises: d8e9f0a1b2c3
Create Date: 2026-11-26 20:15:00.000000

Agrega:
- Tabla `contrato_ajustes` para historial inmutable de ajustes IPC.
- Columnas snapshot contable en `pagos` (`canon_pactado_snapshot`,
  `expensas_snapshot`, `total_pactado_snapshot`, `es_proporcional_snapshot`).
- Liquidación parcial/mixta y transferencia por renovación en `contratos`.
- Índice compuesto y FK opcional a `pagos` en `enlaces_cobro_mercadopago`.
"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = "e1f2a3b4c5d6"
down_revision = "d8e9f0a1b2c3"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "contrato_ajustes",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("cuenta_id", sa.Integer(), nullable=False),
        sa.Column("contrato_id", sa.Integer(), nullable=False),
        sa.Column("fecha_vigencia", sa.Date(), nullable=False),
        sa.Column("monto_anterior", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column("monto_nuevo", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column("tipo_indice", sa.String(length=20), nullable=False, server_default="IPC"),
        sa.Column("factor_compuesto", sa.Numeric(precision=12, scale=6), nullable=True),
        sa.Column("inflacion_acumulada_pct", sa.Numeric(precision=8, scale=2), nullable=True),
        sa.Column("meses_evaluados_json", sa.Text(), nullable=True),
        sa.Column("aplicado_por_id", sa.Integer(), nullable=True),
        sa.Column("creado_en", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["cuenta_id"], ["cuentas.id"], name="fk_contrato_ajustes_cuenta"),
        sa.ForeignKeyConstraint(
            ["contrato_id"],
            ["contratos.id"],
            name="fk_contrato_ajustes_contrato",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["aplicado_por_id"],
            ["usuarios.id"],
            name="fk_contrato_ajustes_usuario",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        mysql_auto_id_cache="1",
    )
    with op.batch_alter_table("contrato_ajustes", schema=None) as batch_op:
        batch_op.create_index("ix_contrato_ajustes_cuenta_id", ["cuenta_id"], unique=False)
        batch_op.create_index("ix_contrato_ajustes_contrato_id", ["contrato_id"], unique=False)
        batch_op.create_index(
            "ix_contrato_ajustes_contrato_vigencia",
            ["contrato_id", "fecha_vigencia"],
            unique=False,
        )
        batch_op.create_index(
            "ix_contrato_ajustes_cuenta",
            ["cuenta_id", "contrato_id"],
            unique=False,
        )

    with op.batch_alter_table("pagos", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("canon_pactado_snapshot", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("expensas_snapshot", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("total_pactado_snapshot", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("es_proporcional_snapshot", sa.Boolean(), nullable=True)
        )

    with op.batch_alter_table("contratos", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("deposito_monto_devuelto", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("deposito_monto_retenido", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("deposito_motivo_liquidacion", sa.String(length=255), nullable=True)
        )
        batch_op.add_column(
            sa.Column("deposito_fecha_liquidacion", sa.Date(), nullable=True)
        )
        batch_op.add_column(
            sa.Column("deposito_origen_monto", sa.Numeric(precision=12, scale=2), nullable=True)
        )
        batch_op.add_column(
            sa.Column("contrato_anterior_id", sa.Integer(), nullable=True)
        )
        batch_op.create_foreign_key(
            "fk_contratos_contrato_anterior",
            "contratos",
            ["contrato_anterior_id"],
            ["id"],
            ondelete="SET NULL",
        )

    with op.batch_alter_table("enlaces_cobro_mercadopago", schema=None) as batch_op:
        batch_op.create_index(
            "ix_enlaces_mp_cuenta_contrato",
            ["cuenta_id", "contrato_id"],
            unique=False,
        )
        batch_op.create_foreign_key(
            "fk_enlaces_mp_pago_id",
            "pagos",
            ["pago_id"],
            ["id"],
            ondelete="SET NULL",
        )

    bind = op.get_bind()
    if bind.dialect.name in ("mysql", "mariadb"):
        indices_actuales = {
            idx["name"]
            for idx in sa.inspect(bind).get_indexes("enlaces_cobro_mercadopago")
        }
        if "ix_enlaces_mp_cuenta_id" in indices_actuales:
            op.drop_index("ix_enlaces_mp_cuenta_id", table_name="enlaces_cobro_mercadopago")


def downgrade():
    # MariaDB/InnoDB impide dropear ix_enlaces_mp_cuenta_contrato (Error 1553)
    # si la FK cuenta_id quedó apuntando a él sin un índice simple explícito.
    bind = op.get_bind()
    if bind.dialect.name in ("mysql", "mariadb"):
        indices_actuales = {
            idx["name"]
            for idx in sa.inspect(bind).get_indexes("enlaces_cobro_mercadopago")
        }
        if "ix_enlaces_mp_cuenta_id" not in indices_actuales:
            op.create_index(
                "ix_enlaces_mp_cuenta_id",
                "enlaces_cobro_mercadopago",
                ["cuenta_id"],
                unique=False,
            )

    with op.batch_alter_table("enlaces_cobro_mercadopago", schema=None) as batch_op:
        batch_op.drop_constraint("fk_enlaces_mp_pago_id", type_="foreignkey")
        batch_op.drop_index("ix_enlaces_mp_cuenta_contrato")

    with op.batch_alter_table("contratos", schema=None) as batch_op:
        batch_op.drop_constraint("fk_contratos_contrato_anterior", type_="foreignkey")
        batch_op.drop_column("contrato_anterior_id")
        batch_op.drop_column("deposito_origen_monto")
        batch_op.drop_column("deposito_fecha_liquidacion")
        batch_op.drop_column("deposito_motivo_liquidacion")
        batch_op.drop_column("deposito_monto_retenido")
        batch_op.drop_column("deposito_monto_devuelto")

    with op.batch_alter_table("pagos", schema=None) as batch_op:
        batch_op.drop_column("es_proporcional_snapshot")
        batch_op.drop_column("total_pactado_snapshot")
        batch_op.drop_column("expensas_snapshot")
        batch_op.drop_column("canon_pactado_snapshot")

    with op.batch_alter_table("contrato_ajustes", schema=None) as batch_op:
        batch_op.drop_index("ix_contrato_ajustes_cuenta")
        batch_op.drop_index("ix_contrato_ajustes_contrato_vigencia")
        batch_op.drop_index("ix_contrato_ajustes_contrato_id")
        batch_op.drop_index("ix_contrato_ajustes_cuenta_id")
    op.drop_table("contrato_ajustes")
