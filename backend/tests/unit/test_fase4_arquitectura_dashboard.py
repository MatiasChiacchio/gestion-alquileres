"""Tests de Fase 4: ErrorDominio, capas MP, filtros SQL, paginación, dashboard y caché."""
from datetime import date
from decimal import Decimal

from werkzeug.security import generate_password_hash

from app.models.cuenta import Cuenta
from app.models.enlace_cobro_mercadopago import EnlaceCobroMercadoPago
from app.models.indice_economico import IndiceEconomico
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.propietario import Propietario
from app.models.usuario import Usuario
from app.services import auth_service, contrato_service, mercadopago_config_service, pago_service
from app.utils import cache_ttl
from app.utils.errores import (
    ConflictoError,
    NoEncontradoError,
    PermisoError,
    ReglaNegocioError,
    ValidacionError,
)
from app.utils.fechas import hoy_local


def _entorno_f4(db_session, sufijo="f4"):
    cuenta = Cuenta(nombre=f"Cuenta {sufijo}", activo=True)
    db_session.add(cuenta)
    db_session.flush()
    admin = Usuario(
        cuenta_id=cuenta.id,
        username=f"admin_{sufijo}",
        password_hash=generate_password_hash("clave-segura-1234"),
        nombre="Admin",
        email=f"admin_{sufijo}@example.com",
        rol="ADMIN",
        activo=True,
        token_version=1,
    )
    operador = Usuario(
        cuenta_id=cuenta.id,
        username=f"op_{sufijo}",
        password_hash=generate_password_hash("clave-op-123"),
        nombre="Operador",
        email=f"op_{sufijo}@example.com",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    propietario = Propietario(cuenta_id=cuenta.id, nombre_completo=f"Benef {sufijo}")
    db_session.add_all([admin, operador, propietario])
    db_session.flush()
    hdr_admin = {"Authorization": f"Bearer {auth_service.generar_token(admin)}"}
    hdr_op = {"Authorization": f"Bearer {auth_service.generar_token(operador)}"}
    return {
        "cuenta": cuenta,
        "admin": admin,
        "operador": operador,
        "propietario": propietario,
        "hdr_admin": hdr_admin,
        "hdr_op": hdr_op,
    }


def test_jerarquia_errores_dominio_y_manejador_http(app, client):
    """ErrorDominio hereda de ValueError y expone códigos HTTP exactos."""
    assert issubclass(ValidacionError, ValueError)
    assert issubclass(PermisoError, ValueError)
    assert issubclass(NoEncontradoError, ValueError)
    assert issubclass(ConflictoError, ValueError)
    assert issubclass(ReglaNegocioError, ValueError)

    assert ValidacionError("x").codigo_http == 400
    assert PermisoError("x").codigo_http == 403
    assert NoEncontradoError("x").codigo_http == 404
    assert ConflictoError("x").codigo_http == 409
    assert ReglaNegocioError("x").codigo_http == 422

    @app.route("/api/_test_error_dominio")
    def _ruta_test_err():
        raise ReglaNegocioError("Trimestre pendiente")

    resp = client.get("/api/_test_error_dominio")
    assert resp.status_code == 422
    assert resp.get_json()["error"] == "Trimestre pendiente"


def test_propiedades_filtro_tipo_sql_y_paginacion_retrocompatible(client, db_session):
    """Filtro ?tipo= SQL y ?page=&per_page= en los 5 listados REST sin romper legacy."""
    env = _entorno_f4(db_session, "pag")
    cid = env["cuenta"].id

    for idx in range(3):
        p = Propiedad(
            cuenta_id=cid,
            propietario_id=env["propietario"].id,
            provincia="Formosa",
            localidad="Formosa",
            direccion=f"Calle Pag {idx}",
            tipo="Garage" if idx == 0 else "Casa",
            precio_base=Decimal("90000.00"),
            estado="disponible",
        )
        i = Inquilino(
            cuenta_id=cid,
            nombre=f"Inq{idx}",
            apellido="Pag",
            dni=f"9300000{idx}",
        )
        pr = Propietario(cuenta_id=cid, nombre_completo=f"Prop Extra {idx}")
        db_session.add_all([p, i, pr])
        db_session.flush()
        c = contrato_service.crear_contrato(
            p.id, i.id, date(2026, 1, 1), date(2027, 1, 1), "90000", cuenta_id=cid
        )
        pago_service.registrar_pago(
            c.id, "90000", date(2026, 1, 5 + idx), f"2026-0{idx + 1}", "efectivo",
            cuenta_id=cid,
        )
    db_session.commit()

    # Filtro ?tipo=Garage
    resp_garage = client.get("/api/propiedades/?tipo=Garage", headers=env["hdr_admin"])
    assert resp_garage.status_code == 200
    assert len(resp_garage.get_json()["data"]) == 1
    assert resp_garage.get_json()["data"][0]["tipo"] == "Garage"

    for endpoint, total_esperado in (
        ("/api/propiedades/", 3),
        ("/api/inquilinos/", 3),
        ("/api/propietarios/", 4),
        ("/api/contratos/", 3),
        ("/api/pagos/", 3),
    ):
        sin_pag = client.get(endpoint, headers=env["hdr_admin"])
        assert sin_pag.status_code == 200
        cuerpo_legacy = sin_pag.get_json()
        assert "meta" not in cuerpo_legacy
        assert len(cuerpo_legacy["data"]) == total_esperado

        con_pag = client.get(f"{endpoint}?page=1&per_page=2", headers=env["hdr_admin"])
        assert con_pag.status_code == 200
        cuerpo_pag = con_pag.get_json()
        assert len(cuerpo_pag["data"]) == 2
        assert cuerpo_pag["meta"]["total"] == total_esperado
        assert cuerpo_pag["meta"]["page"] == 1
        assert cuerpo_pag["meta"]["per_page"] == 2
        assert cuerpo_pag["meta"]["pages"] >= 2

    # Validación parámetros inválidos
    assert client.get("/api/pagos/?page=0", headers=env["hdr_admin"]).status_code == 400
    assert client.get("/api/pagos/?per_page=500", headers=env["hdr_admin"]).status_code == 400


def test_dashboard_resumen_admin_vs_operador_y_multitenant(client, db_session):
    """GET /api/dashboard/resumen entrega finanzas a ADMIN y None a OPERADOR."""
    env = _entorno_f4(db_session, "dash")
    otra = _entorno_f4(db_session, "dash_otra")
    cid = env["cuenta"].id
    hoy = hoy_local()
    periodo = f"{hoy.year:04d}-{hoy.month:02d}"
    inicio_actual = date(hoy.year, hoy.month, 1)
    fin_actual = date(hoy.year + 1, hoy.month, 1)

    p1 = Propiedad(
        cuenta_id=cid,
        propietario_id=env["propietario"].id,
        provincia="Formosa",
        localidad="Formosa",
        direccion="Dash Alq 1",
        tipo="Departamento",
        piso="1",
        numero_depto="A",
        precio_base=Decimal("100000.00"),
        expensas=Decimal("20000.00"),
        estado="disponible",
    )
    p2 = Propiedad(
        cuenta_id=cid,
        direccion="Dash Libre 2",
        precio_base=Decimal("80000.00"),
        estado="disponible",
    )
    inq = Inquilino(cuenta_id=cid, nombre="Dash", apellido="Inq", dni="94000001")
    db_session.add_all([p1, p2, inq])
    db_session.flush()
    c = contrato_service.crear_contrato(
        p1.id, inq.id, inicio_actual, fin_actual, "100000",
        cuenta_id=cid, deposito_monto="150000",
    )
    pago_service.registrar_pago(
        c.id, "60000", inicio_actual, periodo, "transferencia", cuenta_id=cid
    )
    pago_service.registrar_cobro_deposito(
        c.id, "50000", inicio_actual, "efectivo", cuenta_id=cid
    )

    # Dato en otra cuenta no debe contaminar
    p_otra = Propiedad(cuenta_id=otra["cuenta"].id, direccion="Ajena", precio_base=Decimal("500000"))
    db_session.add(p_otra)
    db_session.commit()

    resp_admin = client.get("/api/dashboard/resumen", headers=env["hdr_admin"])
    assert resp_admin.status_code == 200
    data = resp_admin.get_json()["data"]
    assert data["periodo"] == periodo
    assert data["propiedades"] == {
        "total": 2, "disponibles": 1, "alquiladas": 1, "mantenimiento": 0
    }
    assert data["contratos"]["activos"] == 1
    assert data["inquilinos"]["activos"] == 1
    assert len(data["ultimos_pagos"]) == 2
    assert data["finanzas"]["base_mes_alquiler"] == 60000.00
    assert data["finanzas"]["depositos_mes"] == 50000.00
    assert data["finanzas"]["pendiente_mes_alquiler"] == 60000.00
    assert data["finanzas"]["total_esperado_mes"] == 120000.00
    assert data["finanzas"]["depositos_en_custodia_total"] == 50000.00

    resp_op = client.get("/api/dashboard/resumen", headers=env["hdr_op"])
    assert resp_op.status_code == 200
    assert resp_op.get_json()["data"]["finanzas"] is None


def test_cache_ttl_invalidacion_por_tenant_y_http_cache_sha256(app, client, db_session):
    """El commit de un tenant solo invalida su caché y /indices usa ETag SHA-256."""
    env_a = _entorno_f4(db_session, "cache_a")
    env_b = _entorno_f4(db_session, "cache_b")
    db_session.commit()

    testing_prev = app.config.get("TESTING")
    ttl_prev = app.config.get("CACHE_TTL_SEGUNDOS")
    try:
        cache_ttl.invalidar()
        app.config["TESTING"] = False
        app.config["CACHE_TTL_SEGUNDOS"] = 60

        cache_ttl.guardar(("alertas", env_a["cuenta"].id), {"ok": "a"})
        cache_ttl.guardar(("alertas", env_b["cuenta"].id), {"ok": "b"})

        db_session.add(
            Propietario(cuenta_id=env_a["cuenta"].id, nombre_completo="Cambio A")
        )
        db_session.commit()

        assert cache_ttl.obtener(("alertas", env_a["cuenta"].id)) is None
        assert cache_ttl.obtener(("alertas", env_b["cuenta"].id)) == {"ok": "b"}
    finally:
        app.config["TESTING"] = testing_prev
        app.config["CACHE_TTL_SEGUNDOS"] = ttl_prev
        cache_ttl.invalidar()

    # ETag SHA-256 (64 hex chars en /api/indices/)
    db_session.add(IndiceEconomico(tipo="IPC", periodo=date(2026, 6, 1), valor_mensual=Decimal("2.5")))
    db_session.commit()
    resp_idx = client.get("/api/indices/", headers=env_a["hdr_admin"])
    assert resp_idx.status_code == 200
    etag = resp_idx.headers.get("ETag", "").strip('"')
    assert len(etag) == 64


def test_mercadopago_preferencia_usa_servicio_enlace_cobro(app, client, db_session, monkeypatch):
    """POST /api/mercadopago/preferencias orquesta vía enlace_cobro_service."""
    app.config["MP_FERNET_KEY"] = "A" * 43 + "="
    from cryptography.fernet import Fernet

    app.config["MP_FERNET_KEY"] = Fernet.generate_key().decode("ascii")
    env = _entorno_f4(db_session, "mp_pref")
    cid = env["cuenta"].id
    p = Propiedad(cuenta_id=cid, direccion="MP Pref 100", precio_base=Decimal("100000"))
    i = Inquilino(cuenta_id=cid, nombre="MP", apellido="Pref", dni="95000001")
    db_session.add_all([p, i])
    db_session.flush()
    c = contrato_service.crear_contrato(
        p.id, i.id, date(2026, 1, 1), date(2027, 1, 1), "100000", cuenta_id=cid
    )
    mercadopago_config_service._guardar_configuracion(cid, "APP_USR-tok", None, "999", None)

    monkeypatch.setattr(
        "app.services.mercadopago_service.crear_preferencia_cuenta",
        lambda contrato, total, periodo, token: {
            "preference_id": "pref-f4-1",
            "init_point": "https://mp/init-f4",
        },
    )

    resp = client.post(
        "/api/mercadopago/preferencias",
        json={"contrato_id": c.id, "periodo": "2026-02"},
        headers=env["hdr_admin"],
    )
    assert resp.status_code == 201
    datos = resp.get_json()["data"]
    assert datos["preference_id"] == "pref-f4-1"
    assert EnlaceCobroMercadoPago.query.filter_by(preference_id="pref-f4-1", cuenta_id=cid).count() == 1


def test_dashboard_consolidado_campos_operativos_y_rbac_operador(client, db_session):
    """El resumen consolidado embebe nombres/direcciones, parciales y filtra finanzas por rol."""
    from datetime import timedelta

    from app.utils.fechas import periodo_corriente_local, sumar_meses

    env = _entorno_f4(db_session, "dash_ext")
    cid = env["cuenta"].id
    hoy = hoy_local()
    periodo = periodo_corriente_local()
    inicio_vigente = sumar_meses(date(hoy.year, hoy.month, 1), -3)

    p_vencer = Propiedad(
        cuenta_id=cid,
        propietario_id=env["propietario"].id,
        provincia="Formosa",
        localidad="Formosa",
        direccion="Av. Vence Pronto 10",
        precio_base=Decimal("100000.00"),
        estado="disponible",
    )
    p_cobro = Propiedad(
        cuenta_id=cid,
        propietario_id=env["propietario"].id,
        provincia="Formosa",
        localidad="Formosa",
        direccion="Av. Cobro Futuro 20",
        precio_base=Decimal("80000.00"),
        estado="disponible",
    )
    i1 = Inquilino(cuenta_id=cid, nombre="Carla", apellido="Gómez", dni="96000001")
    i2 = Inquilino(cuenta_id=cid, nombre="Mateo", apellido="Ruiz", dni="96000002")
    db_session.add_all([p_vencer, p_cobro, i1, i2])
    db_session.flush()

    c_vencer = contrato_service.crear_contrato(
        p_vencer.id,
        i1.id,
        inicio_vigente,
        hoy + timedelta(days=15),
        "100000.00",
        dia_pago=1,
        cuenta_id=cid,
    )
    c_cobro = contrato_service.crear_contrato(
        p_cobro.id,
        i2.id,
        date(hoy.year, hoy.month, 1),
        sumar_meses(date(hoy.year, hoy.month, 1), 12),
        "80000.00",
        dia_pago=31,
        cuenta_id=cid,
    )
    # Un cobro parcial en c_cobro y uno completo en c_vencer.
    pago_service.registrar_pago(
        c_cobro.id,
        "30000.00",
        hoy,
        periodo,
        "efectivo",
        incluir_mora=False,
        cuenta_id=cid,
        usuario_id=env["admin"].id,
    )
    pago_service.registrar_pago(
        c_vencer.id,
        "100000.00",
        hoy,
        periodo,
        "transferencia",
        incluir_mora=False,
        cuenta_id=cid,
        usuario_id=env["admin"].id,
    )

    resp_admin = client.get("/api/dashboard/resumen", headers=env["hdr_admin"])
    assert resp_admin.status_code == 200
    datos = resp_admin.get_json()["data"]

    assert datos["contratos"]["por_vencer_30d"] == 1
    assert datos["finanzas"]["cantidad_cobros_mes"] == 2
    assert datos["finanzas"]["contratos_parciales_mes"] == 1
    assert datos["finanzas"]["saldo_parciales_mes"] == 50000.00

    por_contrato = {p["contrato_id"]: p for p in datos["ultimos_pagos"]}
    assert por_contrato[c_vencer.id]["periodo_saldado"] is True
    assert por_contrato[c_cobro.id]["periodo_saldado"] is False

    alerta_c = datos["alertas"]["contratos"][0]
    assert alerta_c["inquilino_nombre"] == "Carla Gómez"
    assert "Av. Vence Pronto 10" in alerta_c["propiedad_direccion"]

    alerta_ajuste = datos["alertas"]["ajustes_ipc"][0]
    assert alerta_ajuste["inquilino_nombre"] == "Carla Gómez"
    assert "Av. Vence Pronto 10" in alerta_ajuste["propiedad_direccion"]

    assert len(datos["proximos_cobros"]) == 1
    proximo = datos["proximos_cobros"][0]
    assert proximo["contrato_id"] == c_cobro.id
    assert proximo["inquilino_nombre"] == "Mateo Ruiz"
    assert "Av. Cobro Futuro 20" in proximo["propiedad_direccion"]
    assert proximo["dias_retraso"] == 0
    for clave_prohibida in ("monto", "saldo_pendiente", "monto_mensual"):
        assert clave_prohibida not in proximo

    resp_op = client.get("/api/dashboard/resumen", headers=env["hdr_op"])
    assert resp_op.status_code == 200
    datos_op = resp_op.get_json()["data"]
    assert datos_op["finanzas"] is None
    assert len(datos_op["proximos_cobros"]) == 1
    for clave_prohibida in ("monto", "saldo_pendiente", "monto_mensual"):
        assert clave_prohibida not in datos_op["proximos_cobros"][0]

