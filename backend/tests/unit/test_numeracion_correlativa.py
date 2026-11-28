"""Pruebas unitarias y de migración para la numeración correlativa por cuenta."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import pytest
import sqlalchemy as sa
from flask_migrate import downgrade as alembic_downgrade
from flask_migrate import upgrade as alembic_upgrade

from app import create_app, db
from app.config import Config
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.secuencia_cuenta import SecuenciaCuenta
from app.services import (
    contrato_service,
    pago_service,
    pdf_service,
    propietario_service,
    secuencia_service,
)


def _crear_propiedad_e_inquilino(cuenta_id: int, sufijo: str):
    """Crea una propiedad disponible y un inquilino activo dentro de ``cuenta_id``."""
    prop = Propiedad(
        cuenta_id=cuenta_id,
        direccion=f"Calle Prueba {sufijo}",
        precio_base=Decimal("100000.00"),
        estado="disponible",
        activo=True,
    )
    inq = Inquilino(
        cuenta_id=cuenta_id,
        nombre="Inquilino",
        apellido=f"Test {sufijo}",
        dni=f"30000{sufijo}",
        activo=True,
    )
    db.session.add(prop)
    db.session.add(inq)
    db.session.flush()
    return prop, inq


def test_contratos_y_pagos_tienen_numeracion_correlativa_por_cuenta(app, db_session):
    """Cada cuenta numera contratos y pagos 1, 2, 3... sin importar sus IDs técnicos."""
    with app.app_context():
        cuenta_a = Cuenta(id=248002, nombre="Cuenta A", activo=True)
        cuenta_b = Cuenta(id=564003, nombre="Cuenta B", activo=True)
        db_session.add_all([cuenta_a, cuenta_b])
        db_session.commit()

        prop_a1, inq_a1 = _crear_propiedad_e_inquilino(cuenta_a.id, "101")
        prop_a2, inq_a2 = _crear_propiedad_e_inquilino(cuenta_a.id, "102")
        prop_b1, inq_b1 = _crear_propiedad_e_inquilino(cuenta_b.id, "201")
        propietario_a = propietario_service.crear_propietario(
            {"nombre_completo": "Dueño A"}, cuenta_id=cuenta_a.id
        )
        prop_a1.propietario_id = propietario_a.id
        db_session.commit()

        c1 = contrato_service.crear_contrato(
            propiedad_id=prop_a1.id,
            inquilino_id=inq_a1.id,
            fecha_inicio=date(2026, 1, 1),
            fecha_fin=date(2026, 12, 31),
            monto_mensual=Decimal("100000.00"),
            deposito_monto=Decimal("100000.00"),
            cuenta_id=cuenta_a.id,
        )
        c2 = contrato_service.crear_contrato(
            propiedad_id=prop_a2.id,
            inquilino_id=inq_a2.id,
            fecha_inicio=date(2026, 2, 1),
            fecha_fin=date(2027, 1, 31),
            monto_mensual=Decimal("120000.00"),
            cuenta_id=cuenta_a.id,
        )
        renov = contrato_service.renovar_contrato(
            contrato_id=c1.id,
            fecha_inicio="2027-01-01",
            fecha_fin="2027-12-31",
            monto_mensual="130000.00",
            dia_pago=10,
            porcentaje_mora_diaria=0,
            deposito_monto="100000.00",
            cuenta_id=cuenta_a.id,
        )
        c3 = renov["nuevo"]
        assert [c1.numero, c2.numero, c3.numero] == [1, 2, 3]
        assert c3.to_dict()["numero"] == 3

        p1 = pago_service.registrar_pago(
            contrato_id=c3.id,
            monto=Decimal("130000.00"),
            fecha_pago=date(2027, 1, 5),
            periodo="2027-01",
            medio_pago="transferencia",
            cuenta_id=cuenta_a.id,
        )
        p2 = pago_service.registrar_pago(
            contrato_id=c2.id,
            monto=Decimal("120000.00"),
            fecha_pago=date(2026, 2, 5),
            periodo="2026-02",
            medio_pago="efectivo",
            cuenta_id=cuenta_a.id,
        )
        p3 = pago_service.registrar_cobro_deposito(
            contrato_id=c3.id,
            monto=Decimal("100000.00"),
            fecha_pago=date(2027, 1, 5),
            medio_pago="transferencia",
            cuenta_id=cuenta_a.id,
        )
        assert [p1.numero, p2.numero, p3.numero] == [1, 2, 3]
        assert p1.to_dict()["numero"] == 1

        # Cuenta B comienza su propia numeración desde 1.
        cb = contrato_service.crear_contrato(
            propiedad_id=prop_b1.id,
            inquilino_id=inq_b1.id,
            fecha_inicio=date(2026, 3, 1),
            fecha_fin=date(2027, 2, 28),
            monto_mensual=Decimal("90000.00"),
            cuenta_id=cuenta_b.id,
        )
        pb = pago_service.registrar_pago(
            contrato_id=cb.id,
            monto=Decimal("90000.00"),
            fecha_pago=date(2026, 3, 5),
            periodo="2026-03",
            medio_pago="efectivo",
            cuenta_id=cuenta_b.id,
        )
        assert cb.numero == 1
        assert pb.numero == 1

        # Estado de depósito, cobros pendientes y rendición exponen contrato_numero.
        estado_dep = pago_service.obtener_estado_deposito(c3.id, cuenta_id=cuenta_a.id)
        assert estado_dep["contrato_numero"] == 3

        resumen = propietario_service.obtener_resumen_mensual_propietario(
            propietario_a.id, 1, 2027, cuenta_id=cuenta_a.id
        )
        assert len(resumen["cobros"]) == 2
        assert {c["pago_numero"] for c in resumen["cobros"]} == {1, 3}
        assert all(c["contrato_numero"] == 3 for c in resumen["cobros"])


def test_rollback_no_desperdicia_numero_de_secuencia(app, db_session):
    """Si una transacción falla y hace rollback, la secuencia no genera huecos."""
    with app.app_context():
        cuenta = Cuenta(nombre="Cuenta Rollback", activo=True)
        db_session.add(cuenta)
        db_session.commit()

        prop, inq = _crear_propiedad_e_inquilino(cuenta.id, "301")
        db_session.commit()
        contrato = contrato_service.crear_contrato(
            propiedad_id=prop.id,
            inquilino_id=inq.id,
            fecha_inicio=date(2026, 1, 1),
            fecha_fin=date(2026, 12, 31),
            monto_mensual=Decimal("100000.00"),
            cuenta_id=cuenta.id,
        )

        numero_abortado = secuencia_service.siguiente_numero(
            cuenta.id, secuencia_service.ENTIDAD_PAGO
        )
        assert numero_abortado == 1
        db_session.rollback()

        pago_real = pago_service.registrar_pago(
            contrato_id=contrato.id,
            monto=Decimal("100000.00"),
            fecha_pago=date(2026, 1, 5),
            periodo="2026-01",
            medio_pago="efectivo",
            cuenta_id=cuenta.id,
        )
        assert pago_real.numero == 1


def test_pdf_muestra_numero_correlativo_y_conserva_validacion_por_id(
    app, db_session, monkeypatch
):
    """El PDF muestra el número correlativo (REC-000001) y valida con pago.id."""
    textos_pdf: list[str] = []
    paragraph_real = pdf_service.Paragraph

    def _paragraph_espia(texto, *args, **kwargs):
        textos_pdf.append(str(texto))
        return paragraph_real(texto, *args, **kwargs)

    monkeypatch.setattr(pdf_service, "Paragraph", _paragraph_espia)

    with app.app_context():
        cuenta = Cuenta(id=248002, nombre="Cuenta PDF Corr", activo=True)
        db_session.add(cuenta)
        db_session.commit()

        prop, inq = _crear_propiedad_e_inquilino(cuenta.id, "401")
        contrato = Contrato(
            id=74007,
            cuenta_id=cuenta.id,
            propiedad_id=prop.id,
            inquilino_id=inq.id,
            fecha_inicio=date(2026, 1, 1),
            fecha_fin=date(2026, 12, 31),
            monto_mensual=Decimal("150000.00"),
            estado="activo",
            numero=1,
        )
        db_session.add(contrato)
        db_session.flush()
        pago = Pago(
            id=84002,
            cuenta_id=cuenta.id,
            contrato_id=contrato.id,
            monto=Decimal("150000.00"),
            fecha_pago=date(2026, 10, 5),
            periodo="2026-10",
            medio_pago="transferencia",
            concepto="ALQUILER",
            estado="VIGENTE",
            numero=1,
        )
        db_session.add(pago)
        db_session.commit()

        pdf_buffer = pdf_service.generar_recibo_pdf_bytes(pago)
        assert pdf_buffer.getvalue().startswith(b"%PDF")
        assert any("N° REC-000001" in t for t in textos_pdf)
        assert any("REC-084002-" in t for t in textos_pdf)


def test_secuencia_entidad_invalida_lanza_value_error(app):
    """Rechaza nombres de entidad desconocidos fail-closed."""
    with app.app_context():
        with pytest.raises(ValueError, match="Entidad de secuencia no soportada"):
            secuencia_service.siguiente_numero(1, "desconocida")


def test_migracion_alembic_upgrade_y_backfill_en_sqlite(tmp_path, monkeypatch):
    """La migración Alembic numera contratos/pagos existentes por cuenta y soporta downgrade."""
    ruta_db = tmp_path / "alembic_numeracion.db"
    uri_db = f"sqlite:///{ruta_db}"
    dir_migraciones = str(Path(__file__).resolve().parents[2] / "migrations")

    monkeypatch.setenv("RENTASIMPLE_SKIP_BOOTSTRAP", "1")
    monkeypatch.setenv("DATABASE_URL", uri_db)

    class _ConfigMigracion(Config):
        TESTING = True
        SQLALCHEMY_DATABASE_URI = uri_db
        SQLALCHEMY_ENGINE_OPTIONS = {"pool_pre_ping": True}

    app_mig = create_app(config_class=_ConfigMigracion)
    try:
        with app_mig.app_context():
            alembic_upgrade(directory=dir_migraciones, revision="e1f2a3b4c5d6")

            ahora = datetime(2026, 11, 1, 10, 0, 0)
            with db.engine.begin() as conn:
                conn.execute(
                    sa.text(
                        "INSERT INTO cuentas (id, nombre, activo, created_at) "
                        "VALUES (1, 'Demo', 1, :ahora), (248002, 'Cliente', 1, :ahora)"
                    ),
                    {"ahora": ahora},
                )
                conn.execute(
                    sa.text(
                        "INSERT INTO propiedades (id, cuenta_id, direccion, precio_base, estado, activo, fecha_creacion) "
                        "VALUES (1, 1, 'Dir 1', 1000, 'alquilada', 1, :ahora), "
                        "(8002, 248002, 'Dir C1', 2000, 'alquilada', 1, :ahora)"
                    ),
                    {"ahora": ahora},
                )
                conn.execute(
                    sa.text(
                        "INSERT INTO inquilinos (id, cuenta_id, nombre, apellido, dni, activo, fecha_creacion) "
                        "VALUES (1, 1, 'Inq', '1', '111', 1, :ahora), "
                        "(38002, 248002, 'Inq', 'C1', '222', 1, :ahora)"
                    ),
                    {"ahora": ahora},
                )
                conn.execute(
                    sa.text(
                        "INSERT INTO contratos (id, cuenta_id, propiedad_id, inquilino_id, fecha_inicio, fecha_fin, "
                        "monto_mensual, dia_pago, porcentaje_mora_diaria, estado, fecha_creacion, "
                        "notificado_vencimiento_30d, tipo_ajuste, frecuencia_ajuste_meses) "
                        "VALUES "
                        "(1, 1, 1, 1, '2026-01-01', '2026-12-31', 1000, 10, 0, 'activo', :ahora, 0, 'IPC', 3), "
                        "(38002, 248002, 8002, 38002, '2026-01-01', '2026-12-31', 2000, 10, 0, 'finalizado', :f1, 0, 'IPC', 3), "
                        "(74007, 248002, 8002, 38002, '2026-06-01', '2027-05-31', 2500, 10, 0, 'activo', :f2, 0, 'IPC', 3)"
                    ),
                    {
                        "ahora": ahora,
                        "f1": datetime(2026, 1, 1, 10, 0, 0),
                        "f2": datetime(2026, 6, 1, 10, 0, 0),
                    },
                )
                conn.execute(
                    sa.text(
                        "INSERT INTO pagos (id, cuenta_id, contrato_id, monto, fecha_pago, periodo, medio_pago, "
                        "concepto, dias_retraso, interes_mora, estado, fecha_creacion) "
                        "VALUES "
                        "(72002, 248002, 38002, 2000, '2026-02-05', '2026-02', 'efectivo', 'ALQUILER', 0, 0, 'VIGENTE', :p1), "
                        "(84002, 248002, 74007, 2500, '2026-07-05', '2026-07', 'transferencia', 'ALQUILER', 0, 0, 'VIGENTE', :p2)"
                    ),
                    {
                        "p1": datetime(2026, 2, 5, 10, 0, 0),
                        "p2": datetime(2026, 7, 5, 10, 0, 0),
                    },
                )

            alembic_upgrade(directory=dir_migraciones, revision="f2a3b4c5d6e7")

            contratos_mig = db.session.execute(
                sa.text("SELECT id, cuenta_id, numero FROM contratos ORDER BY id ASC")
            ).all()
            assert contratos_mig == [(1, 1, 1), (38002, 248002, 1), (74007, 248002, 2)]

            pagos_mig = db.session.execute(
                sa.text("SELECT id, cuenta_id, numero FROM pagos ORDER BY id ASC")
            ).all()
            assert pagos_mig == [(72002, 248002, 1), (84002, 248002, 2)]

            seqs = db.session.execute(
                sa.select(
                    SecuenciaCuenta.cuenta_id,
                    SecuenciaCuenta.entidad,
                    SecuenciaCuenta.ultimo_numero,
                ).order_by(SecuenciaCuenta.cuenta_id.asc(), SecuenciaCuenta.entidad.asc())
            ).all()
            assert seqs == [
                (1, "contrato", 1),
                (248002, "contrato", 2),
                (248002, "pago", 2),
            ]

            # Verifica también downgrade limpio.
            alembic_downgrade(directory=dir_migraciones, revision="e1f2a3b4c5d6")
            tablas = set(sa.inspect(db.engine).get_table_names())
            assert "secuencias_cuenta" not in tablas
            cols_pagos = {c["name"] for c in sa.inspect(db.engine).get_columns("pagos")}
            assert "numero" not in cols_pagos
    finally:
        with app_mig.app_context():
            db.session.remove()
            db.engine.dispose()
