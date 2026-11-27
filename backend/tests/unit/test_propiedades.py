"""Propiedades: monto base de expensas y motivo de mantenimiento.

Cubre:
- Actualización válida de expensas (incluye 0 = sin expensas) por servicio
  y por el endpoint dedicado ``PATCH /api/propiedades/<id>/expensas``.
- Rechazo de importes negativos o no numéricos.
- Asignación, persistencia y limpieza de ``motivo_mantenimiento`` según el
  estado operativo de la propiedad.
- Semántica del cambio de expensas: recalcula cobros futuros/pendientes sin
  alterar los pagos ya registrados.
"""
from datetime import date
from decimal import Decimal

import pytest
from werkzeug.security import generate_password_hash

from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.pago import Pago
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, pago_service, propiedad_service


# ---------------------------------------------------------------------------
# Helpers y fixtures
# ---------------------------------------------------------------------------


def _cuenta(db_session, nombre="Cuenta Propiedades"):
    """Cuenta activa que aísla el tenant de cada test."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username="propiedades_op"):
    """Operador activo con credenciales válidas para los tests HTTP."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Operador Propiedades",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def _propiedad(
    db_session,
    cuenta,
    expensas="20000",
    estado="disponible",
    motivo_mantenimiento=None,
    direccion="Av. Expensas 123",
):
    """Propiedad tipo departamento con datos de unidad completos."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id,
        provincia="Formosa",
        localidad="Formosa",
        direccion=direccion,
        tipo="Departamento",
        piso="4",
        numero_depto="B",
        torre=None,
        precio_base=Decimal("100000.00"),
        expensas=Decimal(expensas) if expensas is not None else None,
        estado=estado,
        motivo_mantenimiento=motivo_mantenimiento,
    )
    db_session.add(propiedad)
    db_session.flush()
    return propiedad


def _contrato_activo(db_session, cuenta, propiedad, canon="100000"):
    """Inquilino + contrato activo desde enero 2026 con día de pago 10."""
    inquilino = Inquilino(
        cuenta_id=cuenta.id,
        nombre="Inquilino",
        apellido="Expensas",
        dni=f"70{cuenta.id:06d}"[:8],
    )
    db_session.add(inquilino)
    db_session.flush()
    contrato = Contrato(
        cuenta_id=cuenta.id,
        propiedad_id=propiedad.id,
        inquilino_id=inquilino.id,
        fecha_inicio=date(2026, 1, 1),
        fecha_fin=date(2027, 1, 1),
        monto_mensual=Decimal(canon),
        dia_pago=10,
        porcentaje_mora_diaria=Decimal("0.00"),
        estado="activo",
    )
    db_session.add(contrato)
    db_session.commit()
    return contrato


@pytest.fixture()
def entorno_http(app, client, db_session):
    """Cuenta, operador, token Bearer y propiedad para los tests HTTP."""
    cuenta = _cuenta(db_session, "Cuenta Propiedades HTTP")
    token = auth_service.generar_token(_usuario(db_session, cuenta, "propiedades_http"))
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()
    return {
        "client": client,
        "token": token,
        "cuenta": cuenta,
        "propiedad": propiedad,
    }


def _cabecera(token):
    """Encabezado Authorization Bearer para el test client."""
    return {"Authorization": f"Bearer {token}"}


def _url_expensas(propiedad_id):
    """Ruta del endpoint dedicado de expensas."""
    return f"/api/propiedades/{propiedad_id}/expensas"


# ---------------------------------------------------------------------------
# 1. Actualización de expensas
# ---------------------------------------------------------------------------


def test_actualizar_expensas_validas(db_session):
    """El servicio persiste Decimal(12, 2) y recalcula el costo total."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    actualizada = propiedad_service.actualizar_expensas(
        propiedad.id, "35000.50", cuenta_id=cuenta.id
    )

    assert actualizada.expensas == Decimal("35000.50")
    datos = actualizada.to_dict()
    assert datos["expensas"] == 35000.50
    assert datos["costo_total_mensual"] == 135000.50
    db_session.expunge_all()


def test_actualizar_expensas_admite_cero(db_session):
    """0 es un valor válido y representa 'sin expensas'."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    actualizada = propiedad_service.actualizar_expensas(
        propiedad.id, 0, cuenta_id=cuenta.id
    )

    assert actualizada.expensas == Decimal("0.00")
    assert actualizada.to_dict()["expensas"] == 0.0
    assert actualizada.to_dict()["costo_total_mensual"] == 100000.0
    db_session.expunge_all()


@pytest.mark.parametrize(
    "monto",
    ["-1", "-0.01", "abc", object()],
    ids=["negativo", "negativo_decimal", "texto", "objeto"],
)
def test_actualizar_expensas_invalidas_no_persisten(db_session, monto):
    """Importes inválidos lanzan ValueError y dejan el valor previo intacto."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    with pytest.raises(ValueError):
        propiedad_service.actualizar_expensas(
            propiedad.id, monto, cuenta_id=cuenta.id
        )

    db_session.expire_all()
    persistida = db_session.get(Propiedad, propiedad.id)
    assert persistida.expensas == Decimal("20000.00")
    db_session.expunge_all()


def test_actualizar_expensas_exige_tenant_correcto(db_session):
    """Otra cuenta no puede modificar las expensas (404 multi-tenant)."""
    cuenta = _cuenta(db_session)
    otra_cuenta = _cuenta(db_session, "Otra Cuenta")
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    with pytest.raises(ValueError, match="no encontrada"):
        propiedad_service.actualizar_expensas(
            propiedad.id, "30000", cuenta_id=otra_cuenta.id
        )
    db_session.expunge_all()


def test_patch_expensas_http_responde_200(entorno_http):
    """PATCH /api/propiedades/<id>/expensas actualiza y devuelve el detalle."""
    respuesta = entorno_http["client"].patch(
        _url_expensas(entorno_http["propiedad"].id),
        json={"expensas": "30000"},
        headers=_cabecera(entorno_http["token"]),
    )

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    assert datos["expensas"] == 30000.0
    assert datos["costo_total_mensual"] == 130000.0


def test_patch_expensas_http_admite_cero(entorno_http):
    """El endpoint acepta 0 como monto válido."""
    respuesta = entorno_http["client"].patch(
        _url_expensas(entorno_http["propiedad"].id),
        json={"expensas": 0},
        headers=_cabecera(entorno_http["token"]),
    )

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["expensas"] == 0.0


@pytest.mark.parametrize(
    "cuerpo",
    [{"expensas": "-500"}, {"expensas": "no-es-numero"}, {}],
    ids=["negativo", "texto", "sin_campo"],
)
def test_patch_expensas_http_invalidas_responden_400(entorno_http, cuerpo):
    """Monto negativo, no numérico o ausente responde 400 con error."""
    respuesta = entorno_http["client"].patch(
        _url_expensas(entorno_http["propiedad"].id),
        json=cuerpo,
        headers=_cabecera(entorno_http["token"]),
    )

    assert respuesta.status_code == 400
    assert "error" in respuesta.get_json()


def test_patch_expensas_http_propiedad_ajena_404(entorno_http, db_session):
    """Una propiedad de otra cuenta responde 404 (aislamiento estricto)."""
    otra_cuenta = _cuenta(db_session, "Cuenta Ajena Expensas")
    ajena = _propiedad(db_session, otra_cuenta, direccion="Ajena 456")
    db_session.commit()

    respuesta = entorno_http["client"].patch(
        _url_expensas(ajena.id),
        json={"expensas": "1000"},
        headers=_cabecera(entorno_http["token"]),
    )

    assert respuesta.status_code == 404


def test_expensas_impactan_cobros_futuros_sin_tocar_pagos(db_session):
    """El nuevo monto rige para períodos futuros; los pagos no se alteran."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta, expensas="20000")
    db_session.commit()
    contrato = _contrato_activo(db_session, cuenta, propiedad)

    pago_service.registrar_pago(
        contrato.id,
        "120000",
        date(2026, 1, 10),
        "2026-01",
        "efectivo",
        cuenta_id=cuenta.id,
    )

    propiedad_service.actualizar_expensas(
        contrato.propiedad_id, "35000", cuenta_id=cuenta.id
    )
    db_session.expire_all()

    pago_enero = Pago.query.filter_by(
        contrato_id=contrato.id, periodo="2026-01", concepto="ALQUILER"
    ).one()
    # El pago emitido conserva su monto histórico (sin efecto retroactivo).
    assert pago_enero.monto == Decimal("120000.00")

    contrato_recargado = db_session.get(Contrato, contrato.id)
    # El próximo período pendiente ya toma las expensas nuevas.
    assert pago_service._canon_pactado_periodo(
        contrato_recargado, "2026-02"
    ) == Decimal("135000.00")
    pendientes = pago_service.listar_cobros_pendientes(
        "2026-02", cuenta_id=cuenta.id
    )
    alquiler = next(
        fila
        for fila in pendientes["pendientes"]
        if fila["concepto"] == "ALQUILER"
        and fila["contrato_id"] == contrato.id
        and fila["periodo"] == "2026-02"
    )
    assert alquiler["monto_expensas"] == 35000.0
    db_session.expunge_all()


# ---------------------------------------------------------------------------
# 2. Motivo de mantenimiento: asignación, persistencia y limpieza
# ---------------------------------------------------------------------------


def test_motivo_persiste_al_pasar_a_mantenimiento(db_session):
    """Asignar estado mantenimiento con motivo lo persiste y lo expone."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id,
        {
            "estado": "mantenimiento",
            "motivo_mantenimiento": "  Reparación de cañerías en el baño  ",
        },
        cuenta_id=cuenta.id,
    )

    assert actualizada.estado == "mantenimiento"
    assert actualizada.motivo_mantenimiento == "Reparación de cañerías en el baño"
    assert actualizada.to_dict()["motivo_mantenimiento"] == (
        "Reparación de cañerías en el baño"
    )
    db_session.expunge_all()

    persistida = db_session.get(Propiedad, propiedad.id)
    assert persistida.motivo_mantenimiento == "Reparación de cañerías en el baño"
    db_session.expunge_all()


def test_motivo_se_conserva_en_edicion_parcial_de_mantenimiento(db_session):
    """Editar otro campo no borra el motivo mientras siga en mantenimiento."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(
        db_session,
        cuenta,
        estado="mantenimiento",
        motivo_mantenimiento="Pintura general",
    )
    db_session.commit()

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"direccion": "Nueva Dirección 789"}, cuenta_id=cuenta.id
    )

    assert actualizada.estado == "mantenimiento"
    assert actualizada.motivo_mantenimiento == "Pintura general"
    db_session.expunge_all()


def test_motivo_se_limpia_al_pasar_a_disponible(db_session):
    """Al volver a disponible el motivo deja de ser vigente y se limpia."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(
        db_session,
        cuenta,
        estado="mantenimiento",
        motivo_mantenimiento="Cambio de termotanque",
    )
    db_session.commit()

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"estado": "disponible"}, cuenta_id=cuenta.id
    )

    assert actualizada.estado == "disponible"
    assert actualizada.motivo_mantenimiento is None
    db_session.expunge_all()

    persistida = db_session.get(Propiedad, propiedad.id)
    assert persistida.motivo_mantenimiento is None
    db_session.expunge_all()


def test_motivo_se_limpia_al_pasar_a_alquilada(db_session):
    """El pasaje a alquilada (con contrato activo) descarta el motivo de mantenimiento."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(
        db_session,
        cuenta,
        estado="mantenimiento",
        motivo_mantenimiento="Reparación de filtraciones",
    )
    db_session.commit()
    _contrato_activo(db_session, cuenta, propiedad)

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"estado": "alquilada"}, cuenta_id=cuenta.id
    )

    assert actualizada.estado == "alquilada"
    assert actualizada.motivo_mantenimiento is None
    db_session.expunge_all()


def test_invariantes_estado_propiedad_con_y_sin_contrato(db_session):
    """No permite marcar alquilada sin contrato ni mantenimiento con contrato activo."""
    from app.utils.errores import ConflictoError

    cuenta = _cuenta(db_session)
    libre = _propiedad(db_session, cuenta, estado="disponible", direccion="Libre 1")
    alquilada = _propiedad(db_session, cuenta, estado="alquilada", direccion="Ocupada 2")
    db_session.commit()
    _contrato_activo(db_session, cuenta, alquilada)

    with pytest.raises(ConflictoError, match="sin un contrato activo"):
        propiedad_service.actualizar_propiedad(
            libre.id, {"estado": "alquilada"}, cuenta_id=cuenta.id
        )

    with pytest.raises(ConflictoError, match="contrato activo"):
        propiedad_service.actualizar_propiedad(
            alquilada.id,
            {"estado": "mantenimiento", "motivo_mantenimiento": "Pintura"},
            cuenta_id=cuenta.id,
        )
    db_session.expunge_all()


def test_motivo_no_persiste_fuera_de_mantenimiento(db_session):
    """Enviar un motivo con estado operativo se ignora (invariante de vigencia)."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id,
        {"estado": "disponible", "motivo_mantenimiento": "Texto inválido"},
        cuenta_id=cuenta.id,
    )

    assert actualizada.motivo_mantenimiento is None
    db_session.expunge_all()


def test_motivo_vacio_se_normaliza_a_none(db_session):
    """Un motivo vacío o con solo espacios equivale a no informarlo."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(
        db_session,
        cuenta,
        estado="mantenimiento",
        motivo_mantenimiento="Motivo previo",
    )
    db_session.commit()

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id,
        {"estado": "mantenimiento", "motivo_mantenimiento": "   "},
        cuenta_id=cuenta.id,
    )

    assert actualizada.motivo_mantenimiento is None
    db_session.expunge_all()


def test_motivo_excesivamente_largo_rechazado(db_session):
    """El motivo admite hasta 255 caracteres (alineado con la columna)."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    with pytest.raises(ValueError, match="255"):
        propiedad_service.actualizar_propiedad(
            propiedad.id,
            {"estado": "mantenimiento", "motivo_mantenimiento": "x" * 256},
            cuenta_id=cuenta.id,
        )
    db_session.expunge_all()


def test_actualizacion_sin_campos_sigue_rechazandose(db_session):
    """La regla del motivo no convierte un PUT vacío en una actualización no-op."""
    cuenta = _cuenta(db_session)
    propiedad = _propiedad(db_session, cuenta)
    db_session.commit()

    with pytest.raises(ValueError, match="No hay campos"):
        propiedad_service.actualizar_propiedad(
            propiedad.id, {}, cuenta_id=cuenta.id
        )
    db_session.expunge_all()


def test_patch_http_estado_mantenimiento_con_motivo(entorno_http):
    """PATCH /api/propiedades/<id> acepta estado + motivo y los expone."""
    respuesta = entorno_http["client"].patch(
        f"/api/propiedades/{entorno_http['propiedad'].id}",
        json={
            "estado": "mantenimiento",
            "motivo_mantenimiento": "Reparación de cañerías",
        },
        headers=_cabecera(entorno_http["token"]),
    )

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    assert datos["estado"] == "mantenimiento"
    assert datos["motivo_mantenimiento"] == "Reparación de cañerías"


def test_put_http_limpia_motivo_al_volver_a_disponible(entorno_http, db_session):
    """PUT de estado disponible limpia el motivo vigente."""
    cliente = entorno_http["client"]
    cabecera = _cabecera(entorno_http["token"])
    propiedad_id = entorno_http["propiedad"].id

    alta = cliente.put(
        f"/api/propiedades/{propiedad_id}",
        json={"estado": "mantenimiento", "motivo_mantenimiento": "Pintura"},
        headers=cabecera,
    )
    assert alta.status_code == 200
    assert alta.get_json()["data"]["motivo_mantenimiento"] == "Pintura"

    respuesta = cliente.put(
        f"/api/propiedades/{propiedad_id}",
        json={"estado": "disponible"},
        headers=cabecera,
    )
    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["motivo_mantenimiento"] is None
