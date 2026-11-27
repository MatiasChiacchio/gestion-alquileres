"""Tests de integridad referencial, idempotencia y reglas de concurrencia."""
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from werkzeug.security import generate_password_hash

from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import ajuste_service, auth_service, contrato_service
from app.utils.fechas import hoy_local, sumar_meses


def _entorno_invariantes(db_session, sufijo: str = "inv"):
    """Crea cuenta, usuario admin, propiedad disponible, inquilino y headers."""
    cuenta = Cuenta(nombre=f"Cuenta {sufijo}", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    admin = Usuario(
        cuenta_id=cuenta.id,
        username=f"adm_{sufijo}",
        password_hash=generate_password_hash("ClaveAdminInv2026!"),
        nombre="Admin Inv",
        email=f"adm.{sufijo}@example.com",
        rol="ADMIN",
        activo=True,
        token_version=1,
    )
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        direccion=f"Calle Invariante {sufijo}",
        precio_base=Decimal("100000.00"),
        expensas=None,
        estado="disponible",
    )
    inq1 = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Ana",
        apellido="Uno",
        dni=f"50111{len(sufijo):03d}",
        email=f"ana.{sufijo}@example.com",
    )
    inq2 = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Luis",
        apellido="Dos",
        dni=f"50222{len(sufijo):03d}",
        email=f"luis.{sufijo}@example.com",
    )
    db_session.add_all([admin, propiedad, inq1, inq2])
    db_session.commit()
    token = auth_service.generar_token(admin)
    return {
        "cuenta": cuenta,
        "admin": admin,
        "propiedad": propiedad,
        "inq1": inq1,
        "inq2": inq2,
        "headers": {"Authorization": f"Bearer {token}"},
    }


def test_sqlite_exige_integridad_referencial_fk(app, db_session):
    """PRAGMA foreign_keys=ON está activo y rechaza referencias huérfanas."""
    env = _entorno_invariantes(db_session, "fk")
    if app.config["SQLALCHEMY_DATABASE_URI"].startswith("sqlite"):
        assert db_session.execute(text("PRAGMA foreign_keys")).scalar() == 1

    pago_huerfano = Pago(
        cuenta_id=env["cuenta"].id,
        contrato_id=999999,
        monto=Decimal("50000.00"),
        fecha_pago=date(2026, 5, 5),
        periodo="2026-05",
        medio_pago="efectivo",
        estado="VIGENTE",
    )
    db_session.add(pago_huerfano)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_idempotency_key_replay_200_y_duplicado_sin_clave_409(client, db_session):
    """X-Idempotency-Key hace replay 200 sin duplicar; reintento sin clave devuelve 409."""
    env = _entorno_invariantes(db_session, "idem")
    hoy = hoy_local()
    inicio = date(hoy.year, hoy.month, 1)
    fin = sumar_meses(inicio, 12)
    contrato = contrato_service.crear_contrato(
        env["propiedad"].id,
        env["inq1"].id,
        inicio,
        fin,
        "200000.00",
        dia_pago=10,
        cuenta_id=env["cuenta"].id,
    )
    cuerpo = {
        "contrato_id": contrato.id,
        "monto": "80000.00",
        "fecha_pago": hoy.isoformat(),
        "periodo": hoy.strftime("%Y-%m"),
        "medio_pago": "transferencia",
    }
    cabecera_clave = {**env["headers"], "X-Idempotency-Key": "pago-unica-001"}

    r1 = client.post("/api/pagos/", json=cuerpo, headers=cabecera_clave)
    r2 = client.post("/api/pagos/", json=cuerpo, headers=cabecera_clave)
    assert r1.status_code == 201
    assert r2.status_code == 200
    assert r1.get_json()["data"]["id"] == r2.get_json()["data"]["id"]
    assert (
        Pago.query.filter_by(cuenta_id=env["cuenta"].id, contrato_id=contrato.id).count()
        == 1
    )

    # Reintento duplicado sin X-Idempotency-Key dentro de la ventana -> 409 Conflict.
    cuerpo_dos = {
        "contrato_id": contrato.id,
        "monto": "40000.00",
        "fecha_pago": hoy.isoformat(),
        "periodo": hoy.strftime("%Y-%m"),
        "medio_pago": "efectivo",
    }
    primero_sin_clave = client.post("/api/pagos/", json=cuerpo_dos, headers=env["headers"])
    duplicado_sin_clave = client.post("/api/pagos/", json=cuerpo_dos, headers=env["headers"])
    assert primero_sin_clave.status_code == 201
    assert duplicado_sin_clave.status_code == 409


def test_sobrepago_rechazado_400(client, db_session):
    """No permite imputar capital por encima del saldo pendiente del período."""
    env = _entorno_invariantes(db_session, "sobre")
    hoy = hoy_local()
    inicio = date(hoy.year, hoy.month, 1)
    fin = sumar_meses(inicio, 12)
    contrato = contrato_service.crear_contrato(
        env["propiedad"].id,
        env["inq1"].id,
        inicio,
        fin,
        "100000.00",
        dia_pago=28,
        cuenta_id=env["cuenta"].id,
    )
    periodo = hoy.strftime("%Y-%m")
    r_parcial = client.post(
        "/api/pagos/",
        json={
            "contrato_id": contrato.id,
            "monto": "60000.00",
            "fecha_pago": hoy.isoformat(),
            "periodo": periodo,
            "medio_pago": "efectivo",
        },
        headers=env["headers"],
    )
    assert r_parcial.status_code == 201

    r_exceso = client.post(
        "/api/pagos/",
        json={
            "contrato_id": contrato.id,
            "monto": "45000.00",
            "fecha_pago": hoy.isoformat(),
            "periodo": periodo,
            "medio_pago": "transferencia",
        },
        headers=env["headers"],
    )
    assert r_exceso.status_code == 400
    assert "excede el saldo" in r_exceso.get_json()["error"].lower()


def test_doble_ajuste_ipc_mismo_ciclo_rechazado_422(client, db_session):
    """Aplicar un ajuste IPC deja el ciclo siguiente pendiente y rechaza repetirlo con 422."""
    env = _entorno_invariantes(db_session, "ipc2")
    hoy = hoy_local()
    inicio = sumar_meses(date(hoy.year, hoy.month, 1), -3)
    fin = sumar_meses(inicio, 24)
    contrato = contrato_service.crear_contrato(
        env["propiedad"].id,
        env["inq1"].id,
        inicio,
        fin,
        "100000.00",
        dia_pago=10,
        cuenta_id=env["cuenta"].id,
        tipo_ajuste="IPC",
        frecuencia_ajuste_meses=3,
    )
    for offset in range(6):
        ajuste_service.registrar_indice(
            periodo=sumar_meses(inicio, offset), valor_mensual="2.0"
        )

    primero = client.post(
        f"/api/contratos/{contrato.id}/aplicar-ajuste",
        json={},
        headers=env["headers"],
    )
    assert primero.status_code == 200
    assert primero.get_json()["data"]["monto_mensual"] > 100000.00

    segundo = client.post(
        f"/api/contratos/{contrato.id}/aplicar-ajuste",
        json={},
        headers=env["headers"],
    )
    assert segundo.status_code == 422
    assert "ciclo trimestral" in segundo.get_json()["error"].lower()


def test_segundo_contrato_activo_sobre_propiedad_alquilada_responde_409(client, db_session):
    """Crear un contrato activo sobre propiedad alquilada responde 409 Conflicto."""
    env = _entorno_invariantes(db_session, "dblc")
    hoy = hoy_local()
    inicio = date(hoy.year, hoy.month, 1)
    fin = sumar_meses(inicio, 12)
    contrato_service.crear_contrato(
        env["propiedad"].id,
        env["inq1"].id,
        inicio,
        fin,
        "100000.00",
        cuenta_id=env["cuenta"].id,
    )

    resp = client.post(
        "/api/contratos/",
        json={
            "propiedad_id": env["propiedad"].id,
            "inquilino_id": env["inq2"].id,
            "fecha_inicio": inicio.isoformat(),
            "fecha_fin": fin.isoformat(),
            "monto_mensual": "120000.00",
        },
        headers=env["headers"],
    )
    assert resp.status_code == 409
    assert "no está disponible" in resp.get_json()["error"].lower()


def test_ddl_create_table_omite_auto_id_cache_solo_en_mariadb():
    """TiDB conserva AUTO_ID_CACHE=1; MariaDB lo omite para evitar OperationalError 1911."""
    from sqlalchemy.dialects import mysql
    from sqlalchemy.schema import CreateTable

    tabla = Cuenta.__table__

    dialecto_tidb = mysql.dialect()
    sql_tidb = str(CreateTable(tabla).compile(dialect=dialecto_tidb))
    assert "AUTO_ID_CACHE=1" in sql_tidb

    dialecto_mariadb = mysql.dialect()
    dialecto_mariadb.server_version_info = (10, 11, 8, "MariaDB")
    dialecto_mariadb.is_mariadb = True
    sql_mariadb = str(CreateTable(tabla).compile(dialect=dialecto_mariadb))
    assert "AUTO_ID_CACHE" not in sql_mariadb

