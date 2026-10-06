"""Sincronización del IPC con la API de Datos Argentina (mocks de red).

Regresión del 502 en Render: la fuente externa falla (timeout, corte,
formato) y el endpoint debe responder siempre JSON controlado
(200/400/502/504/500) sin propagar excepciones crudas que maten al worker.
"""
from datetime import date
from decimal import Decimal
from unittest import mock

import pytest
import requests
from werkzeug.security import generate_password_hash

from app import db
from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services import ajuste_service


class _RespuestaFalsa:
    """Doble de `requests.Response` para simular la API de series."""

    def __init__(self, cuerpo=None, estado=200):
        self._cuerpo = cuerpo
        self.status_code = estado

    def raise_for_status(self):
        if self.status_code != 200:
            raise requests.exceptions.HTTPError(f"{self.status_code} Server Error")

    def json(self):
        if isinstance(self._cuerpo, Exception):
            raise self._cuerpo
        return self._cuerpo


def _observaciones(cantidad=15, inicio=(2025, 1), nivel_inicial="100.0", paso="2.0"):
    """Niveles mensuales crecientes con forma {"data": [[fecha, nivel]]}."""
    anio, mes = inicio
    nivel = Decimal(nivel_inicial)
    filas = []
    for _ in range(cantidad):
        filas.append([f"{anio:04d}-{mes:02d}-01T03:00:00", str(nivel)])
        nivel += Decimal(paso)
        mes += 1
        if mes > 12:
            mes, anio = 1, anio + 1
    return {"data": filas}


def _cuenta(db_session, nombre="Cuenta IPC Sync"):
    """Cuenta activa para aislar el tenant de cada test."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username="ipc_sync_op"):
    """Operador activo de la cuenta con clave válida."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Operador Sync",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def test_timeout_explicito_y_corto():
    """La llamada externa lleva timeout explícito de como máximo 15 s."""
    assert ajuste_service.TIMEOUT_SEGUNDOS <= 15


@mock.patch("app.services.ajuste_service.requests.get")
def test_exito_recorta_a_ultimos_12_meses(llamada_falsa, db_session):
    """15 niveles → 12 variaciones, timeout corto y niveles consultados."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    resultado = ajuste_service.sincronizar_ipc_datos_argentina()

    assert resultado["sincronizados"] == 12
    assert resultado["limite_meses"] == 12
    assert resultado["desde"] == "2025-04-01"
    assert resultado["hasta"] == "2026-03-01"
    _, kwargs = llamada_falsa.call_args
    assert kwargs["timeout"] == ajuste_service.TIMEOUT_SEGUNDOS <= 15
    assert kwargs["params"] == {
        "ids": ajuste_service.SERIE_IPC_DATOS_ARGENTINA,
        "format": "json",
    }
    indices = ajuste_service.listar_indices()
    assert len(indices) == 12
    # Niveles 100, 102, 104...: la variación de 2025-04 es 106/104 - 1.
    assert float(indices[0].valor_mensual) == pytest.approx(1.9231, abs=0.0001)
    assert indices[0].periodo == date(2025, 4, 1)
    db.session.expunge_all()


@mock.patch("app.services.ajuste_service.requests.get")
def test_serie_completa_con_limite_none(llamada_falsa, db_session):
    """limite_meses=None sincroniza toda la serie sin recorte."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    resultado = ajuste_service.sincronizar_ipc_datos_argentina(limite_meses=None)

    assert resultado["sincronizados"] == 14
    assert resultado["limite_meses"] is None
    db.session.expunge_all()


@pytest.mark.parametrize("invalido", ["muchos", 0, -3, 121, True, 2.5])
def test_limite_meses_invalido(db_session, invalido):
    """Límites fuera de 1..120 (o null) se rechazan sin llamar a la red."""
    _cuenta(db_session)
    db_session.commit()

    with (
        mock.patch("app.services.ajuste_service.requests.get") as llamada_falsa,
        pytest.raises(ValueError, match="[Ll]ímite de meses"),
    ):
        ajuste_service.sincronizar_ipc_datos_argentina(limite_meses=invalido)
    llamada_falsa.assert_not_called()
    db.session.expunge_all()


@pytest.mark.parametrize(
    "error_red",
    [
        requests.exceptions.ConnectTimeout("connect timed out"),
        requests.exceptions.ReadTimeout("read timed out"),
    ],
    ids=["connect_timeout", "read_timeout"],
)
@mock.patch("app.services.ajuste_service.requests.get")
def test_timeout_mapea_a_504(llamada_falsa, error_red, db_session):
    """Un timeout de la fuente es 504 con detalle, nunca excepción cruda."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.side_effect = error_red

    with pytest.raises(ajuste_service.ErrorSincronizacion) as info:
        ajuste_service.sincronizar_ipc_datos_argentina()

    assert info.value.codigo_http == 504
    assert "tiempo" in str(info.value).lower()
    assert info.value.detalle
    db.session.expunge_all()


@mock.patch("app.services.ajuste_service.requests.get")
def test_fallo_conexion_mapea_a_502(llamada_falsa, db_session):
    """DNS/caída de red es 502 estructurado con detalle del driver."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.side_effect = requests.exceptions.ConnectionError("DNS failure")

    with pytest.raises(ajuste_service.ErrorSincronizacion) as info:
        ajuste_service.sincronizar_ipc_datos_argentina()

    assert info.value.codigo_http == 502
    assert "datos argentina" in str(info.value).lower()
    assert "DNS failure" in info.value.detalle
    db.session.expunge_all()


@mock.patch("app.services.ajuste_service.requests.get")
def test_status_no_200_mapea_a_502(llamada_falsa, db_session):
    """Un 500 de la fuente se convierte en 502 propio con detalle."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.return_value = _RespuestaFalsa({"data": []}, estado=500)

    with pytest.raises(ajuste_service.ErrorSincronizacion) as info:
        ajuste_service.sincronizar_ipc_datos_argentina()

    assert info.value.codigo_http == 502
    db.session.expunge_all()


@pytest.mark.parametrize(
    "cuerpo",
    [{"data": []}, {"otro": 1}, ValueError("No JSON object could be decoded")],
    ids=["sin_observaciones", "sin_clave_data", "json_invalido"],
)
@mock.patch("app.services.ajuste_service.requests.get")
def test_formato_invalido_no_mata_al_worker(llamada_falsa, cuerpo, db_session):
    """Formato inesperado: ValueError controlado (la ruta lo vuelve 502)."""
    _cuenta(db_session)
    db_session.commit()
    llamada_falsa.return_value = _RespuestaFalsa(cuerpo)

    with pytest.raises(ValueError):
        ajuste_service.sincronizar_ipc_datos_argentina()
    db.session.expunge_all()


@pytest.fixture()
def entorno_sync(app, client, db_session):
    """Cuenta, operador y token Bearer para los tests HTTP."""
    from app.services import auth_service

    cuenta = _cuenta(db_session, "Cuenta Sync HTTP")
    token = auth_service.generar_token(_usuario(db_session, cuenta, "sync_http"))
    return {"client": client, "token": token}


def _cabecera(token):
    """Encabezado Authorization Bearer para el test client."""
    return {"Authorization": f"Bearer {token}"}


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_exitoso_responde_200(llamada_falsa, entorno_sync):
    """Red sana: 200 con el resumen de meses sincronizados."""
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["sincronizados"] == 12


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_con_limite_3(llamada_falsa, entorno_sync):
    """{"limite_meses": 3} sincroniza solo el último trimestre."""
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={"limite_meses": 3},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    assert datos["sincronizados"] == 3
    assert datos["desde"] == "2026-01-01"


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_timeout_responde_504_json(llamada_falsa, entorno_sync):
    """Timeout de la fuente: 504 JSON con error y detalle (no 502 vacío)."""
    llamada_falsa.side_effect = requests.exceptions.ConnectTimeout("timed out")

    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 504
    cuerpo = respuesta.get_json()
    assert "error" in cuerpo and "detalle" in cuerpo


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_conexion_responde_502_json(llamada_falsa, entorno_sync):
    """Caída de la fuente: 502 JSON estructurado en vez de matar al worker."""
    llamada_falsa.side_effect = requests.exceptions.ConnectionError("DNS failure")

    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 502
    cuerpo = respuesta.get_json()
    assert cuerpo["error"] == "No se pudo conectar con la API de Datos Argentina."
    assert "DNS failure" in cuerpo["detalle"]


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_limite_invalido_responde_400(llamada_falsa, entorno_sync):
    """Límite inválido: 400 de validación sin siquiera llamar a la red."""
    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={"limite_meses": "muchos"},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 400
    assert "error" in respuesta.get_json()
    llamada_falsa.assert_not_called()


@mock.patch("app.services.ajuste_service.requests.get")
def test_post_error_inesperado_responde_500_json(llamada_falsa, entorno_sync, monkeypatch):
    """Fallo interno fuera de la red: 500 JSON, nunca excepción sin capturar."""
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))
    monkeypatch.setattr(
        ajuste_service,
        "registrar_indice",
        mock.Mock(side_effect=RuntimeError("fallo interno de prueba")),
    )

    respuesta = entorno_sync["client"].post(
        "/api/indices/sincronizar",
        json={},
        headers=_cabecera(entorno_sync["token"]),
    )

    assert respuesta.status_code == 500
    assert "error" in respuesta.get_json()
