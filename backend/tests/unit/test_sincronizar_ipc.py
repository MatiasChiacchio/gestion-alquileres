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


def _usuario(db_session, cuenta, username="ipc_sync_op", rol="OPERADOR"):
    """Usuario activo de la cuenta con clave válida (rol configurable)."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Operador Sync",
        rol=rol,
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
    # `limit` explícito: sin él la API solo devuelve las primeras 100
    # observaciones (2016-12 en adelante) y el tramo reciente no llega.
    # `start_date` acota la consulta a la ventana reciente pedida.
    assert kwargs["params"]["ids"] == ajuste_service.SERIE_IPC_DATOS_ARGENTINA
    assert kwargs["params"]["format"] == "json"
    assert kwargs["params"]["limit"] == ajuste_service.LIMITE_OBSERVACIONES_API
    assert kwargs["params"]["limit"] > 100
    assert kwargs["params"]["start_date"].endswith("-01")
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


@mock.patch("app.services.ajuste_service.requests.get")
def test_tramo_reciente_incluye_el_ano_en_curso(llamada_falsa, db_session):
    """Con la serie completa recortada, el recorte llega a los meses de 2026.

    Regresión del bug de paginado: sin `limit`, la API devolvía solo las
    primeras 100 observaciones (2016-12 → 2025-03) y el año en curso
    quedaba sin índices, rompiendo el ajuste trimestral por IPC.
    """
    _cuenta(db_session)
    db_session.commit()
    # 25 niveles terminando en 2026-08-01: 12 variaciones hacia atrás.
    llamada_falsa.return_value = _RespuestaFalsa(
        _observaciones(25, inicio=(2024, 8))
    )

    resultado = ajuste_service.sincronizar_ipc_datos_argentina()

    assert resultado["sincronizados"] == 12
    assert resultado["hasta"] == "2026-08-01"
    periodos = {indice.periodo.isoformat() for indice in ajuste_service.listar_indices()}
    assert "2026-01-01" in periodos
    assert "2026-03-01" in periodos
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
    """Cuenta plataforma (id=1), administrador y token Bearer para los tests HTTP.

    La escritura de la serie IPC es global y exige rol ADMIN de plataforma.
    """
    from app.services import auth_service

    cuenta = db.session.get(Cuenta, 1)
    if cuenta is None:
        cuenta = Cuenta(id=1, nombre="Plataforma", activo=True)
        db_session.add(cuenta)
        db_session.commit()
    token = auth_service.generar_token(
        _usuario(db_session, cuenta, "sync_http", rol="ADMIN")
    )
    return {"client": client, "token": token}


def _cabecera(token):
    """Encabezado Authorization Bearer para el test client."""
    return {"Authorization": f"Bearer {token}"}


def test_post_requiere_rol_admin(app, client, db_session):
    """Un OPERADOR autenticado no puede mutar la serie IPC global (403)."""
    from app.services import auth_service

    cuenta = _cuenta(db_session, "Cuenta IPC Roles")
    token = auth_service.generar_token(
        _usuario(db_session, cuenta, "ipc_operador", rol="OPERADOR")
    )
    sincronizar = client.post(
        "/api/indices/sincronizar", json={}, headers=_cabecera(token)
    )
    registrar = client.post(
        "/api/indices/",
        json={"periodo": "2026-01-01", "valor_mensual": "2.0"},
        headers=_cabecera(token),
    )
    assert sincronizar.status_code == 403
    assert registrar.status_code == 403


def test_get_indices_permite_operador(app, client, db_session):
    """La lectura de índices queda disponible para cualquier rol autenticado."""
    from app.services import auth_service

    cuenta = _cuenta(db_session, "Cuenta IPC Lectura")
    token = auth_service.generar_token(
        _usuario(db_session, cuenta, "ipc_lectura", rol="OPERADOR")
    )
    respuesta = client.get("/api/indices/", headers=_cabecera(token))
    assert respuesta.status_code == 200
    assert "data" in respuesta.get_json()


def test_post_registrar_indice_como_admin(app, client, db_session):
    """Un ADMIN de plataforma (cuenta 1) puede cargar manualmente el IPC (201)."""
    from app.services import auth_service

    cuenta = db.session.get(Cuenta, 1)
    if cuenta is None:
        cuenta = Cuenta(id=1, nombre="Plataforma", activo=True)
        db_session.add(cuenta)
        db_session.commit()
    token = auth_service.generar_token(
        _usuario(db_session, cuenta, "ipc_admin", rol="ADMIN")
    )
    respuesta = client.post(
        "/api/indices/",
        json={"periodo": "2026-01-01", "valor_mensual": "2.0"},
        headers=_cabecera(token),
    )
    assert respuesta.status_code == 201
    assert respuesta.get_json()["data"]["valor_mensual"] == 2.0


def test_post_rechaza_admin_tenant_cliente_403(app, client, db_session):
    """Un ADMIN de una inmobiliaria cliente (cuenta != 1) no puede mutar IPC global (403)."""
    from app.services import auth_service

    cuenta_cliente = _cuenta(db_session, "Inmobiliaria Cliente")
    assert cuenta_cliente.id != 1
    token = auth_service.generar_token(
        _usuario(db_session, cuenta_cliente, "ipc_cliente_admin", rol="ADMIN")
    )
    assert client.post(
        "/api/indices/",
        json={"periodo": "2026-01-01", "valor_mensual": "2.0"},
        headers=_cabecera(token),
    ).status_code == 403
    assert client.post(
        "/api/indices/sincronizar", json={}, headers=_cabecera(token)
    ).status_code == 403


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


def test_id_serie_oficial_vigente():
    """El defecto es el ID mensual vigente; el dado de baja no reaparece."""
    assert ajuste_service.SERIE_IPC_DATOS_ARGENTINA == "145.3_INGNACNAL_DICI_M_15"
    assert "R_33" not in ajuste_service.SERIE_IPC_DATOS_ARGENTINA


def test_serie_configurada_respeta_entorno(monkeypatch):
    """SERIE_IPC_ID permite cambiar la serie en Render sin redeploy."""
    monkeypatch.setenv("SERIE_IPC_ID", "  999.9_SERIE_CUSTOM  ")
    assert ajuste_service.serie_ipc_configurada() == "999.9_SERIE_CUSTOM"


def test_serie_configurada_fallback_sin_entorno(monkeypatch):
    """Sin SERIE_IPC_ID se usa el ID oficial vigente."""
    monkeypatch.delenv("SERIE_IPC_ID", raising=False)
    assert ajuste_service.serie_ipc_configurada() == "145.3_INGNACNAL_DICI_M_15"


@mock.patch("app.services.ajuste_service.requests.get")
def test_sincronizar_usa_serie_del_entorno(llamada_falsa, db_session, monkeypatch):
    """Sin serie explícita, la consulta sale con el ID del entorno."""
    _cuenta(db_session)
    db_session.commit()
    monkeypatch.setenv("SERIE_IPC_ID", "SERIE_ENV_1")
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    resultado = ajuste_service.sincronizar_ipc_datos_argentina()

    assert resultado["serie"] == "SERIE_ENV_1"
    assert llamada_falsa.call_args[1]["params"]["ids"] == "SERIE_ENV_1"
    db.session.expunge_all()


@mock.patch("app.services.ajuste_service.requests.get")
def test_serie_explicita_precede_al_entorno(llamada_falsa, db_session, monkeypatch):
    """El parámetro serie_id (o el cuerpo) tiene prioridad sobre el entorno."""
    _cuenta(db_session)
    db_session.commit()
    monkeypatch.setenv("SERIE_IPC_ID", "SERIE_ENV_1")
    llamada_falsa.return_value = _RespuestaFalsa(_observaciones(15))

    resultado = ajuste_service.sincronizar_ipc_datos_argentina(serie_id="OTRA_SERIE")

    assert resultado["serie"] == "OTRA_SERIE"
    db.session.expunge_all()


def test_cargar_semilla_es_idempotente(db_session):
    """La semilla deja 12 meses oficiales; re-ejecutarla no duplica."""
    _cuenta(db_session)
    db_session.commit()

    primera = ajuste_service.cargar_ipc_semilla()
    segunda = ajuste_service.cargar_ipc_semilla()

    assert primera == {
        "cargados": 12,
        "fuente": "semilla-local",
        "desde": "2024-04-01",
        "hasta": "2025-03-01",
    }
    assert segunda["cargados"] == 12
    indices = ajuste_service.listar_indices()
    assert len(indices) == 12
    por_periodo = {i.periodo.isoformat(): float(i.valor_mensual) for i in indices}
    assert por_periodo["2024-04-01"] == 8.83
    assert por_periodo["2025-03-01"] == 3.73
    db.session.expunge_all()


def _contrato_trimestre_semilla(db_session, canon="100000"):
    """Contrato activo iniciado el 2024-10-15 (trimestre cubierto por la semilla)."""
    from app.models.contrato import Contrato
    from app.models.inquilino import Inquilino
    from app.models.propiedad import Propiedad

    cuenta = _cuenta(db_session, "Cuenta Semilla Ajuste")
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        direccion="Calle Semilla 1",
        tipo="Departamento",
        precio_base=Decimal(canon),
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(cuenta_id=cuenta.id, nombre="Sem", apellido="Illa", dni="88888888")
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=date(2024, 10, 15),
        fecha_fin=date(2026, 10, 15),
        monto_mensual=Decimal(canon),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("0.00"),
        estado="activo",
        tipo_ajuste="IPC",
        frecuencia_ajuste_meses=3,
        fecha_ultimo_ajuste=None,
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


def test_semilla_permite_ajuste_sin_fuente_externa(db_session):
    """Con solo la semilla, el trimestre oct-nov-dic 2024 queda listo.

    100000 x 1.0269 x 1.0243 x 1.0270 = 108025.37 (inflación 8.03 %).
    """
    contrato = _contrato_trimestre_semilla(db_session)
    ajuste_service.cargar_ipc_semilla()

    simulacion = ajuste_service.calcular_ajuste_contrato(
        contrato.id, cuenta_id=contrato.cuenta_id, fecha_referencia=date(2025, 1, 15)
    )

    assert simulacion["estado"] == "listo"
    assert simulacion["datos_completos"] is True
    assert simulacion["monto_nuevo"] == 108025.37
    assert simulacion["inflacion_acumulada_pct"] == 8.03
    db.session.expunge_all()


def test_cli_cargar_ipc_semilla(runner, db_session):
    """`flask cargar-ipc-semilla` carga la semilla e informa el tramo."""
    resultado = runner.invoke(args=["cargar-ipc-semilla"])

    assert resultado.exit_code == 0
    assert "cargados=12" in resultado.output
    assert "2024-04-01" in resultado.output
    assert len(ajuste_service.listar_indices()) == 12
    db.session.expunge_all()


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
