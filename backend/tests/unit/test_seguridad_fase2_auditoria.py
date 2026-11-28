"""Pruebas de auditoría de seguridad, concurrencia y rendimiento (Fase 2).

Cubre:
- Prevención de confusión de propósito JWT (recuperación, recibo, OAuth MP, sin cuenta_id).
- Tope máximo de longitud de contraseña (128 caracteres).
- Sanitización de IntegrityError (no-fuga de exc.orig al cliente).
- Saneamiento de secretos en loggers hijos propagados y tracebacks (logger.exception).
- Anti-SSRF en descargar_adjunto_remoto y validación numérica en obtener_pago_mp.
- Validación de firma webhook antes de BD y manejo de race condition en mp_payment_id.
- Rate limiting HTTP 429 en /api/auth/login.
- Cobertura HTTP completa de /api/usuarios (RBAC 403, aislamiento 404, auditoría).
- Auditoría de exportación ARCO y acotamiento de caché TTL.
"""
from datetime import date, timedelta
from decimal import Decimal
import io
import logging
from unittest.mock import patch

import jwt
import pytest
from sqlalchemy.exc import IntegrityError

from app import db
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.services import (
    auth_service,
    conciliacion_service,
    contrato_service,
    inquilino_service,
    mercadopago_config_service,
    mercadopago_service,
    pago_service,
    propiedad_service,
)
from app.utils import cache_ttl
from app.utils.errores import ConflictoError
from app.utils.fechas import ahora_utc
from app.utils.observabilidad import FORMATO_OBSERVABILIDAD, FormatoObservabilidad


def _crear_tenant(db_session, sufijo="sec"):
    cuenta = Cuenta(nombre=f"Cuenta Aud {sufijo}", activo=True)
    db_session.add(cuenta)
    db_session.commit()
    admin = auth_service.registrar_usuario(
        username=f"aud_admin_{sufijo}",
        password="clave-admin-segura-1234",
        nombre="Admin Auditoría",
        email=f"aud.admin.{sufijo}@example.com",
        rol="ADMIN",
        cuenta_id=cuenta.id,
    )
    operador = auth_service.registrar_usuario(
        username=f"aud_op_{sufijo}",
        password="clave-operador-123",
        nombre="Operador Auditoría",
        email=f"aud.op.{sufijo}@example.com",
        rol="OPERADOR",
        cuenta_id=cuenta.id,
    )
    return cuenta, admin, operador


# --- 1. Prevención de confusión de propósito JWT ---


def test_token_recuperacion_rechazado_como_bearer_y_en_refresh(app, client, db_session):
    """Un token de recuperacion-clave jamás debe aceptarse como sesión ni en /refresh."""
    _cuenta, admin, _op = _crear_tenant(db_session, "jwt_rec")
    token_recuperacion = auth_service.generar_token_recuperacion(admin)
    hdr = {"Authorization": f"Bearer {token_recuperacion}"}

    assert client.get("/api/auth/me", headers=hdr).status_code == 401
    assert client.get("/api/propiedades/", headers=hdr).status_code == 401
    assert client.post("/api/auth/refresh", headers=hdr).status_code == 401


def test_tokens_proposito_especial_y_sin_cuenta_rechazados_como_bearer(app, client, db_session):
    """Tokens de recibo-pago, mp-oauth o sin cuenta_id son rechazados (401) como Bearer."""
    cuenta, admin, _op = _crear_tenant(db_session, "jwt_esp")
    token_recibo = auth_service.generar_token_recibo(999)
    token_oauth = mercadopago_config_service.generar_state_oauth(cuenta.id)
    token_sin_cuenta = jwt.encode(
        {
            "sub": str(admin.id),
            "proposito": "sesion",
            "token_version": admin.token_version or 1,
            "exp": ahora_utc() + timedelta(minutes=15),
        },
        app.config["SECRET_KEY"],
        algorithm="HS256",
    )

    for token_invalido in (token_recibo, token_oauth, token_sin_cuenta):
        resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token_invalido}"})
        assert resp.status_code == 401

    # El token de sesión legítimo lleva proposito='sesion' y funciona en /me y /refresh.
    token_sesion = auth_service.generar_token(admin)
    payload = jwt.decode(token_sesion, app.config["SECRET_KEY"], algorithms=["HS256"])
    assert payload["proposito"] == auth_service.PROPOSITO_SESION
    assert payload["cuenta_id"] == cuenta.id
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token_sesion}"}).status_code == 200
    assert client.post("/api/auth/refresh", headers={"Authorization": f"Bearer {token_sesion}"}).status_code == 200


# --- 2. Longitud máxima de contraseña ---


def test_longitud_maxima_contrasena_bloquea_claves_excesivas(app, db_session):
    """Claves mayores a 128 caracteres son rechazadas en registro y login sin DoS de hashing."""
    cuenta, admin, _op = _crear_tenant(db_session, "maxlen")
    clave_enorme = "A" * (auth_service.LONGITUD_MAXIMA_CLAVE + 1)

    with pytest.raises(ValueError, match="no puede superar"):
        auth_service.registrar_usuario(
            username="largo_user",
            password=clave_enorme,
            nombre="Largo",
            email="largo@example.com",
            rol="OPERADOR",
            cuenta_id=cuenta.id,
        )

    with pytest.raises(ValueError, match="Credenciales inválidas"):
        auth_service.autenticar_usuario(admin.username, clave_enorme)

    assert auth_service.verificar_clave(admin, clave_enorme) is False


# --- 3. Sanitización de IntegrityError (no-fuga de exc.orig) ---


def test_integrity_error_no_filtra_detalle_sql_al_cliente(app, db_session):
    """Ante IntegrityError, el servicio lanza ConflictoError genérico sin exponer exc.orig."""
    cuenta, _admin, _op = _crear_tenant(db_session, "exc_orig")
    error_sql = IntegrityError(
        "INSERT INTO inquilinos ...",
        {},
        Exception("UNIQUE constraint failed: inquilinos.uq_inquilinos_cuenta_dni_secreto"),
    )
    with patch.object(db.session, "commit", side_effect=error_sql):
        with pytest.raises(ConflictoError) as exc_info:
            inquilino_service.crear_inquilino(
                {"nombre": "Ana", "apellido": "SQL", "dni": "55112233"},
                cuenta_id=cuenta.id,
            )
    mensaje = str(exc_info.value)
    assert "uq_inquilinos_cuenta_dni_secreto" not in mensaje
    assert "UNIQUE constraint" not in mensaje


# --- 4. Saneamiento de logs en loggers hijos y tracebacks ---


def test_formato_observabilidad_sanea_loggers_hijos_y_tracebacks(app):
    """Los secretos emitidos desde loggers hijos o dentro de tracebacks se enmascaran."""
    flujo = io.StringIO()
    handler = logging.StreamHandler(flujo)
    handler.setFormatter(FormatoObservabilidad(FORMATO_OBSERVABILIDAD))

    logger_hijo = logging.getLogger("app.services.prueba_hija_seguridad")
    logger_hijo.addHandler(handler)
    logger_hijo.setLevel(logging.ERROR)
    try:
        try:
            raise RuntimeError("Fallo con Bearer secreto-super-token y api_key=re_1234567890abcdef")
        except RuntimeError:
            logger_hijo.exception("Error procesando password=MiClaveSuperSecreta123")
    finally:
        logger_hijo.removeHandler(handler)

    salida = flujo.getvalue()
    assert "secreto-super-token" not in salida
    assert "re_1234567890abcdef" not in salida
    assert "MiClaveSuperSecreta123" not in salida
    assert "Bearer ***" in salida


# --- 5. Anti-SSRF y validación numérica en integraciones ---


def test_descargar_adjunto_remoto_rechaza_origenes_no_cloudinary(app):
    """Bloquea URLs no HTTPS o fuera de Cloudinary antes de abrir conexión saliente."""
    for url_invalida in (
        "http://res.cloudinary.com/demo/raw/upload/doc.pdf",
        "https://169.254.169.254/latest/meta-data/",
        "https://evil.example/res.cloudinary.com/doc.pdf",
        "file:///etc/passwd",
    ):
        with patch("app.services.contrato_service.requests.get") as mock_get:
            with pytest.raises(ValueError, match="origen permitido"):
                contrato_service.descargar_adjunto_remoto(url_invalida, 1)
            mock_get.assert_not_called()


def test_obtener_pago_mp_exige_id_estrictamente_numerico(app):
    """Rechaza identificadores con caracteres de ruta/query para evitar path traversal."""
    for malicioso in ("123/../users/me", "123?access_token=x", "abc-123"):
        with patch("app.services.mercadopago_service.requests.get") as mock_get:
            with pytest.raises(ValueError, match="inválido"):
                mercadopago_service.obtener_pago_mp(malicioso, "token-valido")
            mock_get.assert_not_called()


# --- 6. Webhook MP: firma antes de BD y colisión concurrente ---


def test_webhook_valida_firma_antes_de_consultar_bd(app, client, db_session):
    """Una firma inválida se rechaza (403) sin consultar enlaces en BD."""
    app.config["MP_WEBHOOK_SECRET"] = "secreto-fuerte"
    app.config["MP_WEBHOOK_PERMISIVO"] = False
    with patch("app.routes.webhook_routes.enlace_cobro_service.obtener_por_preferencia") as mock_enlace:
        resp = client.post(
            "/api/webhooks/mercadopago",
            json={"type": "payment", "data": {"id": "123456", "preference_id": "pref-x"}},
            headers={"x-signature": "ts=1,v1=invalida"},
        )
    assert resp.status_code == 403
    mock_enlace.assert_not_called()


def test_conciliacion_mp_maneja_race_condition_unique(app, db_session):
    """Si dos webhooks compiten en UNIQUE(mp_payment_id), el segundo retorna duplicado=True."""
    from cryptography.fernet import Fernet
    from app.models.configuracion_mercadopago import ConfiguracionMercadoPago
    from app.utils.cifrado import cifrar

    app.config["MP_FERNET_KEY"] = Fernet.generate_key().decode("utf-8")
    cuenta, _admin, _op = _crear_tenant(db_session, "mp_race")
    prop = Propiedad(cuenta_id=cuenta.id, direccion="Calle Race 1", precio_base=Decimal("100000"))
    inq = Inquilino(cuenta_id=cuenta.id, nombre="Race", apellido="MP", dni="77889900")
    db_session.add_all([prop, inq])
    db_session.flush()
    contrato = contrato_service.crear_contrato(
        prop.id, inq.id, date(2026, 9, 1), date(2027, 9, 1), Decimal("100000"),
        cuenta_id=cuenta.id,
    )
    db_session.add(
        ConfiguracionMercadoPago(
            cuenta_id=cuenta.id,
            mp_user_id="555",
            access_token_cifrado=cifrar("tok-race"),
            activa=True,
        )
    )
    db_session.commit()

    # Simulamos que al momento del primer chequeo no existe, pero al insertar ya
    # lo insertó otro worker y salta ConflictoError por UNIQUE(mp_payment_id).
    pago_ganador = Pago(
        cuenta_id=cuenta.id,
        contrato_id=contrato.id,
        monto=Decimal("100000.00"),
        fecha_pago=date(2026, 9, 5),
        periodo="2026-09",
        medio_pago="mercadopago",
        concepto="ALQUILER",
        estado="VIGENTE",
        mp_payment_id="999888777",
    )
    db_session.add(pago_ganador)
    db_session.commit()

    detalle = {
        "id": "999888777",
        "status": "approved",
        "transaction_amount": "100000.00",
        "external_reference": f"cuenta_{cuenta.id}|contrato_{contrato.id}|periodo_2026-09",
    }
    llamadas = {"n": 0}

    def _buscar_simulado(mp_id):
        llamadas["n"] += 1
        if llamadas["n"] == 1:
            return None  # Simula carrera antes del insert
        return Pago.query.filter_by(mp_payment_id=mp_id).first()

    with (
        patch("app.services.pago_service.obtener_pago_por_mp_payment_id", side_effect=_buscar_simulado),
        patch("app.services.mercadopago_service.obtener_pago_mp", return_value=detalle),
        patch("app.services.pago_service.registrar_pago", side_effect=ConflictoError("duplicado")),
    ):
        res = conciliacion_service.conciliar_pago_mp(cuenta.id, "999888777")
    assert res["duplicado"] is True
    assert res["pago"].id == pago_ganador.id


# --- 7. Rate limiting HTTP 429 en /api/auth/login ---


def test_rate_limit_login_responde_429_al_sexto_intento(app, client, db_session):
    """Tras 5 intentos por minuto en /api/auth/login, el sexto responde 429."""
    _cuenta, admin, _op = _crear_tenant(db_session, "rl")
    for _ in range(5):
        r = client.post(
            "/api/auth/login",
            json={"username": admin.username, "password": "clave-incorrecta"},
        )
        assert r.status_code == 401
    sexto = client.post(
        "/api/auth/login",
        json={"username": admin.username, "password": "clave-incorrecta"},
    )
    assert sexto.status_code == 429


# --- 8. Cobertura HTTP de /api/usuarios y auditoría ARCO / RESET_PASSWORD ---


def test_rutas_usuarios_crud_rbac_aislamiento_y_auditoria(app, client, db_session):
    """POST/PUT/reset-password en /api/usuarios: RBAC 403, aislamiento 404 y auditoría."""
    cuenta_a, admin_a, op_a = _crear_tenant(db_session, "usr_a")
    _cuenta_b, admin_b, _op_b = _crear_tenant(db_session, "usr_b")

    hdr_admin_a = {"Authorization": f"Bearer {auth_service.generar_token(admin_a)}"}
    hdr_op_a = {"Authorization": f"Bearer {auth_service.generar_token(op_a)}"}
    hdr_admin_b = {"Authorization": f"Bearer {auth_service.generar_token(admin_b)}"}

    # OPERADOR bloqueado con 403
    assert client.post(
        "/api/usuarios/",
        headers=hdr_op_a,
        json={"username": "nuevo1", "password": "clave-op-123", "nombre": "Nuevo", "email": "nuevo1@example.com"},
    ).status_code == 403
    assert client.put(
        f"/api/usuarios/{op_a.id}", headers=hdr_op_a, json={"nombre": "Hack"}
    ).status_code == 403
    assert client.post(
        f"/api/usuarios/{op_a.id}/reset-password",
        headers=hdr_op_a,
        json={"new_password": "nueva-clave-123"},
    ).status_code == 403

    # ADMIN crea y actualiza empleado
    creado = client.post(
        "/api/usuarios/",
        headers=hdr_admin_a,
        json={
            "username": "emp_nuevo_a",
            "password": "clave-empleado-123",
            "nombre": "Empleado Nuevo",
            "email": "emp.nuevo.a@example.com",
            "rol": "OPERADOR",
        },
    )
    assert creado.status_code == 201
    emp_id = creado.get_json()["usuario"]["id"]

    editado = client.put(
        f"/api/usuarios/{emp_id}",
        headers=hdr_admin_a,
        json={"nombre": "Empleado Editado"},
    )
    assert editado.status_code == 200
    assert editado.get_json()["data"]["nombre"] == "Empleado Editado"

    # Cross-tenant responde 404
    assert client.put(
        f"/api/usuarios/{emp_id}", headers=hdr_admin_b, json={"nombre": "Ajeno"}
    ).status_code == 404
    assert client.post(
        f"/api/usuarios/{emp_id}/reset-password",
        headers=hdr_admin_b,
        json={"new_password": "nueva-clave-123"},
    ).status_code == 404

    # Reset password por ADMIN y exportación ARCO quedan en auditoría
    res_reset = client.post(
        f"/api/usuarios/{emp_id}/reset-password",
        headers=hdr_admin_a,
        json={"new_password": "nueva-clave-emp-456"},
    )
    assert res_reset.status_code == 200

    res_exp = client.get("/api/auth/mi-cuenta/exportar", headers=hdr_admin_a)
    assert res_exp.status_code == 200

    eventos = client.get("/api/auditoria/", headers=hdr_admin_a).get_json()["data"]
    acciones = {(ev["entidad"], ev["accion"]) for ev in eventos}
    assert ("usuario", "RESET_PASSWORD") in acciones
    assert ("cuenta", "EXPORTAR_ARCO") in acciones


# --- 9. Caché TTL acotada ---


def test_cache_ttl_respeta_max_entradas(app, monkeypatch):
    """La caché TTL nunca supera MAX_ENTRADAS bajo inserciones masivas."""
    app.config["TESTING"] = False
    app.config["CACHE_TTL_SEGUNDOS"] = 60
    monkeypatch.setattr(cache_ttl, "MAX_ENTRADAS", 5)
    cache_ttl.invalidar(None)
    try:
        for i in range(10):
            cache_ttl.guardar(("test", i), {"v": i})
        assert len(cache_ttl._ALMACEN) <= 5
    finally:
        cache_ttl.invalidar(None)
        app.config["TESTING"] = True


# --- 10. Precarga batch en cobros y alertas ---


def test_cobros_y_alertas_respetan_snapshot_en_batch(app, db_session):
    """La precarga batch de snapshots y ajustes produce el mismo saldo que la consulta individual."""
    from app.services import alerta_service

    cuenta, _admin, _op = _crear_tenant(db_session, "batch")
    prop = propiedad_service.crear_propiedad(
        {
            "provincia": "Formosa",
            "localidad": "Formosa",
            "direccion": "Av Batch 100",
            "tipo": "Departamento",
            "piso": "1",
            "numero_depto": "A",
            "precio_base": Decimal("100000.00"),
            "expensas": Decimal("20000.00"),
        },
        cuenta_id=cuenta.id,
    )
    inq = inquilino_service.crear_inquilino(
        {"nombre": "Batch", "apellido": "Uno", "dni": "33445566"},
        cuenta_id=cuenta.id,
    )
    contrato = contrato_service.crear_contrato(
        prop.id, inq.id, date(2026, 9, 1), date(2027, 9, 1), Decimal("100000.00"),
        dia_pago=10, cuenta_id=cuenta.id,
    )
    # Pago parcial congela snapshot en 100k + 20k = 120k
    pago_service.registrar_pago(
        contrato.id, Decimal("50000.00"), date(2026, 9, 5), "2026-09", "efectivo",
        cuenta_id=cuenta.id,
    )
    # Subimos expensas después: el snapshot de 2026-09 debe seguir siendo 120k (saldo 70k)
    propiedad_service.actualizar_expensas(prop.id, Decimal("40000.00"), cuenta_id=cuenta.id)

    bandeja = pago_service.listar_cobros_pendientes("2026-09", cuenta_id=cuenta.id)
    assert len(bandeja["pendientes"]) == 1
    assert bandeja["pendientes"][0]["canon_base"] == 120000.0
    assert bandeja["pendientes"][0]["saldo_pendiente"] == 70000.0

    with patch("app.services.alerta_service.hoy_local", return_value=date(2026, 9, 12)):
        alertas = alerta_service.obtener_alertas(cuenta_id=cuenta.id)
    assert len(alertas["pagos"]) == 1
    assert alertas["pagos"][0]["saldo_pendiente"] == 70000.0
