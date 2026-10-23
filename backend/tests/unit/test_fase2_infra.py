"""Fase 2 infraestructura: Request ID y saneamiento de logs.

Verifica propagación del header X-Request-ID en respuestas, enmascaramiento
de credenciales/tokens en el formatter de logging y registro de Flask-Migrate.
"""
import logging
import re

from flask import g

from app.utils.observabilidad import (
    FORMATO_OBSERVABILIDAD,
    NOMBRE_HEADER_REQUEST_ID,
    FormatoObservabilidad,
    SensitiveDataFilter,
    generar_request_id,
    obtener_request_id,
    sanear_texto_log,
)

CLAVE_FALSA = "clave-super-secreta-123"
JWT_FALSO = (
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0."
    "firmafalsafirmafalsafirmafalsafirmafalsa12"
)
RESEND_FALSA = "re_clavefalsadeprueba123456"


# ---------------------------------------------------------------------------
# 1. Propagación del header X-Request-ID
# ---------------------------------------------------------------------------

def test_echo_del_request_id_entrante(client):
    """El id enviado por el cliente vuelve intacto en la respuesta."""
    respuesta = client.get(
        "/api/health", headers={NOMBRE_HEADER_REQUEST_ID: "auditoria-42"}
    )
    assert respuesta.status_code == 200
    assert respuesta.headers.get(NOMBRE_HEADER_REQUEST_ID) == "auditoria-42"


def test_generacion_de_request_id_cuando_ausente(client):
    """Sin header entrante se genera un uuid4 hex (32 minúsculas)."""
    primera = client.get("/api/health")
    segunda = client.get("/api/health")
    generado1 = primera.headers.get(NOMBRE_HEADER_REQUEST_ID)
    generado2 = segunda.headers.get(NOMBRE_HEADER_REQUEST_ID)
    assert re.fullmatch(r"[0-9a-f]{32}", generado1 or "")
    assert re.fullmatch(r"[0-9a-f]{32}", generado2 or "")
    assert generado1 != generado2


def test_request_id_tambien_en_errores(client):
    """Hasta un 404 lleva X-Request-ID (trazabilidad total)."""
    respuesta = client.get("/api/ruta-que-no-existe")
    assert respuesta.status_code == 404
    assert respuesta.headers.get(NOMBRE_HEADER_REQUEST_ID)


def test_request_id_entrante_malicioso_se_sanea():
    """CR/LF entrantes (el servidor WSGI los rechaza; defensa en generador)."""
    limpio = generar_request_id("abc\r\nX-Inyectada: 1")
    assert "\r" not in limpio and "\n" not in limpio
    assert limpio.startswith("abc")
    assert len(limpio) <= 128


def test_generar_request_id_trunca_y_genera():
    """Entrante largo se trunca a 128; vacío genera hex."""
    assert len(generar_request_id("x" * 200)) == 128
    assert re.fullmatch(r"[0-9a-f]{32}", generar_request_id(""))


def test_obtener_request_id_fuera_de_contexto():
    """Sin request activo retorna el centinela '-'."""
    assert obtener_request_id() == "-"


def test_obtener_request_id_desde_contexto(app):
    """Dentro de request usa g.request_id o el header como fallback."""
    with app.test_request_context("/"):
        g.request_id = "desde-g"
        assert obtener_request_id() == "desde-g"
        g.pop("request_id", None)
    with app.test_request_context(
        "/", headers={NOMBRE_HEADER_REQUEST_ID: "desde-header"}
    ):
        assert obtener_request_id() == "desde-header"


# ---------------------------------------------------------------------------
# 1.b. Versión desplegada expuesta por el healthcheck
# ---------------------------------------------------------------------------

def test_health_expone_el_commit_desplegado(client, monkeypatch):
    """Render inyecta RENDER_GIT_COMMIT: el healthcheck lo reporta en 7 chars."""
    monkeypatch.setenv(
        "RENDER_GIT_COMMIT", "d4a0089991a93abec390551148df2f06700b2693"
    )
    respuesta = client.get("/api/health")
    assert respuesta.status_code == 200
    cuerpo = respuesta.get_json()
    assert cuerpo["status"] == "ok"
    assert cuerpo["commit"] == "d4a0089"


def test_health_sin_commit_reporta_dev(client, monkeypatch):
    """Fuera de Render (o sin la variable) el commit reportado es 'dev'."""
    monkeypatch.delenv("RENDER_GIT_COMMIT", raising=False)
    respuesta = client.get("/api/health")
    assert respuesta.status_code == 200
    assert respuesta.get_json()["commit"] == "dev"


# ---------------------------------------------------------------------------
# 2. Saneamiento de datos sensibles
# ---------------------------------------------------------------------------

def test_sanear_enmascara_bearer_y_jwt():
    """Tokens de sesión y recuperación nunca llegan al log."""
    linea = (
        f"Authorization: Bearer {JWT_FALSO} y recupero con token {JWT_FALSO}"
    )
    saneada = sanear_texto_log(linea)
    assert JWT_FALSO not in saneada
    assert "Bearer ***" in saneada


def test_sanear_enmascara_claves_y_resend():
    """password, refresh_token y API keys quedan redactados."""
    linea = (
        '{"password": "' + CLAVE_FALSA + '", "refresh_token": "'
        + CLAVE_FALSA + '-rt"} RESEND_API_KEY=' + RESEND_FALSA
        + " ?token=" + JWT_FALSO
    )
    saneada = sanear_texto_log(linea)
    assert CLAVE_FALSA not in saneada
    assert RESEND_FALSA not in saneada
    assert JWT_FALSO not in saneada
    assert "***" in saneada


def test_sanear_no_rompe_lineas_normales():
    """Texto sin secretos pasa intacto (sin falsos positivos agresivos)."""
    linea = "Respuesta 429 | ip=127.0.0.1 | GET /api/pagos/"
    assert sanear_texto_log(linea) == linea
    assert sanear_texto_log(None) == ""


def test_filtro_reescribe_el_registro():
    """SensitiveDataFilter sanea msg+args ya renderizados."""
    filtro = SensitiveDataFilter()
    registro = logging.LogRecord(
        "prueba", logging.INFO, __file__, 1,
        "login usuario=%s clave=%s", ("ana", CLAVE_FALSA), None,
    )
    assert filtro.filter(registro) is True
    assert CLAVE_FALSA not in registro.msg
    assert registro.args == ()


def test_formato_incluye_request_id(app):
    """El formatter antepone [request_id] dentro y fuera de contexto."""
    formato = FormatoObservabilidad(FORMATO_OBSERVABILIDAD)
    with app.test_request_context("/"):
        g.request_id = "fmt-1"
        dentro = formato.format(
            logging.LogRecord("x", logging.INFO, __file__, 1, "hola", (), None)
        )
    assert "[fmt-1]" in dentro
    fuera = formato.format(
        logging.LogRecord("x", logging.INFO, __file__, 1, "hola", (), None)
    )
    assert "[-]" in fuera


# ---------------------------------------------------------------------------
# 3. Migraciones versionadas cableadas
# ---------------------------------------------------------------------------

def test_flask_migrate_registrado(app):
    """La extensión migrate expone los comandos `flask db ...`."""
    assert "migrate" in app.extensions
