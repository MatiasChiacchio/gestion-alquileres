"""numeracion correlativa por cuenta en contratos y pagos

Revision ID: f2a3b4c5d6e7
Revises: e1f2a3b4c5d6
Create Date: 2026-11-28 12:50:00.000000

Agrega:
- Tabla `secuencias_cuenta` (PK compuesta cuenta_id + entidad) para asignar
  números correlativos por cuenta sin saltos del AUTO_INCREMENT distribuido.
- Columna `numero` (INTEGER nullable + UNIQUE por cuenta) en `contratos` y
  `pagos`, junto con el backfill correlativo 1, 2, 3... ordenado por
  `(cuenta_id, fecha_creacion, id)`.
"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = "f2a3b4c5d6e7"
down_revision = "e1f2a3b4c5d6"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "secuencias_cuenta",
        sa.Column("cuenta_id", sa.Integer(), nullable=False),
        sa.Column("entidad", sa.String(length=30), nullable=False),
        sa.Column("ultimo_numero", sa.Integer(), nullable=False, server_default="0"),
        sa.ForeignKeyConstraint(
            ["cuenta_id"],
            ["cuentas.id"],
            name="fk_secuencias_cuenta_cuenta",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("cuenta_id", "entidad"),
        mysql_auto_id_cache="1",
    )

    op.add_column("contratos", sa.Column("numero", sa.Integer(), nullable=True))
    op.create_index(
        "uq_contrato_cuenta_numero",
        "contratos",
        ["cuenta_id", "numero"],
        unique=True,
    )

    op.add_column("pagos", sa.Column("numero", sa.Integer(), nullable=True))
    op.create_index(
        "uq_pago_cuenta_numero",
        "pagos",
        ["cuenta_id", "numero"],
        unique=True,
    )

    bind = op.get_bind()
    secuencias_tbl = sa.table(
        "secuencias_cuenta",
        sa.column("cuenta_id", sa.Integer()),
        sa.column("entidad", sa.String()),
        sa.column("ultimo_numero", sa.Integer()),
    )
    for entidad, nombre_tabla in (("contrato", "contratos"), ("pago", "pagos")):
        tbl = sa.table(
            nombre_tabla,
            sa.column("id", sa.Integer()),
            sa.column("cuenta_id", sa.Integer()),
            sa.column("numero", sa.Integer()),
            sa.column("fecha_creacion", sa.DateTime()),
        )
        filas = bind.execute(
            sa.select(tbl.c.id, tbl.c.cuenta_id).order_by(
                tbl.c.cuenta_id.asc(),
                tbl.c.fecha_creacion.asc(),
                tbl.c.id.asc(),
            )
        ).all()
        contadores: dict[int, int] = {}
        for fila_id, cid in filas:
            cuenta = int(cid)
            proximo = contadores.get(cuenta, 0) + 1
            contadores[cuenta] = proximo
            bind.execute(
                tbl.update().where(tbl.c.id == fila_id).values(numero=proximo)
            )
        for cuenta, ultimo in contadores.items():
            bind.execute(
                secuencias_tbl.insert().values(
                    cuenta_id=cuenta,
                    entidad=entidad,
                    ultimo_numero=ultimo,
                )
            )


def downgrade():
    op.drop_index("uq_pago_cuenta_numero", table_name="pagos")
    op.drop_column("pagos", "numero")

    op.drop_index("uq_contrato_cuenta_numero", table_name="contratos")
    op.drop_column("contratos", "numero")

    op.drop_table("secuencias_cuenta")
