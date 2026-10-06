"""Alta de propiedades tipo "Garage" sin 500 (regresión de producción).

Cubre:
- Creación mínima y con claves ajenas (`ambientes`, `banios`,
  `superficie` en 0, None o vacío): se ignoran sin error porque la
  tabla no las persiste.
- Endpoints HTTP: POST crea (201) y PUT cambia a Garage (200).
- La migración defensiva del arranque no rompe SQLite y es idempotente.
- Un error del driver que no sea IntegrityError (ej. ENUM histórico en
  MySQL que rechaza 'Garage' con DataError) se mapea a ValueError y el
  endpoint responde 400 JSON en lugar de 500.
"""
import pytest
from sqlalchemy.exc import DataError
from werkzeug.security import generate_password_hash

from app import db
from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services import propiedad_service


def _cuenta(db_session, nombre="Cuenta Garage"):
    """Cuenta activa para aislar el tenant de cada test."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username="garage_op"):
    """Operador activo de la cuenta con clave válida."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Operador Garage",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def _payload_garage(**extras):
    """Cuerpo mínimo de alta Garage más claves adicionales."""
    base = {
        "provincia": "Formosa",
        "localidad": "Formosa",
        "direccion": "Cochera 123",
        "tipo": "Garage",
        "precio_base": "50000",
    }
    base.update(extras)
    return base


def test_crear_garage_minimo(db_session):
    """Alta mínima tipo Garage: persiste el canónico."""
    cuenta = _cuenta(db_session)
    db_session.commit()

    propiedad = propiedad_service.crear_propiedad(
        _payload_garage(), cuenta_id=cuenta.id
    )

    assert propiedad.id is not None
    assert propiedad.tipo == "Garage"
    db.session.expunge_all()


@pytest.mark.parametrize(
    "extras",
    [
        {"ambientes": 0, "banios": 0, "superficie": 0},
        {"ambientes": None, "banios": None, "superficie": None},
        {"ambientes": "", "banios": "", "superficie": ""},
        {"ambientes": "0", "banios": "0", "superficie": "0"},
    ],
    ids=["ceros", "nones", "vacios", "ceros_texto"],
)
def test_crear_garage_tolera_extras_en_cero_none_vacio(db_session, extras):
    """Claves ajenas en 0/None/vacío se ignoran sin IntegrityError ni 500."""
    cuenta = _cuenta(db_session)
    db_session.commit()

    propiedad = propiedad_service.crear_propiedad(
        _payload_garage(**extras), cuenta_id=cuenta.id
    )

    assert propiedad.tipo == "Garage"
    assert float(propiedad.precio_base) == 50000.00
    db.session.expunge_all()


def test_actualizar_a_garage(db_session):
    """Una Casa existente puede cambiar su tipo a Garage."""
    cuenta = _cuenta(db_session)
    db_session.commit()
    propiedad = propiedad_service.crear_propiedad(
        _payload_garage(tipo="Casa"), cuenta_id=cuenta.id
    )

    actualizada = propiedad_service.actualizar_propiedad(
        propiedad.id, {"tipo": "Garage"}, cuenta_id=cuenta.id
    )

    assert actualizada.tipo == "Garage"
    db.session.expunge_all()


def test_migracion_esquema_idempotente_en_sqlite(db_session):
    """La rutina del arranque no falla en SQLite ni altera el alta."""
    cuenta = _cuenta(db_session)
    db_session.commit()

    propiedad_service.asegurar_esquema_propiedades()
    propiedad_service.asegurar_esquema_propiedades()

    propiedad = propiedad_service.crear_propiedad(
        _payload_garage(), cuenta_id=cuenta.id
    )
    assert propiedad.tipo == "Garage"
    db.session.expunge_all()


def test_dataerror_del_driver_mapea_a_valueerror(db_session, monkeypatch):
    """Un DataError (ENUM MySQL) no escapa: se convierte en ValueError.

    Sin este mapeo, el error caía en `except Exception: raise` y el
    manejador global respondía 500. Ahora la ruta responde 400.
    """
    cuenta = _cuenta(db_session)
    db_session.commit()
    fallo_enum = DataError(
        "INSERT INTO propiedades (tipo) VALUES (%s)",
        ("Garage",),
        Exception("Data truncated for column 'tipo'"),
    )
    monkeypatch.setattr(db.session, "commit", lambda: (_ for _ in ()).throw(fallo_enum))

    with pytest.raises(ValueError, match="No se pudo crear la propiedad"):
        propiedad_service.crear_propiedad(_payload_garage(), cuenta_id=cuenta.id)
    db.session.expunge_all()


@pytest.fixture()
def entorno_garage(app, client, db_session):
    """Cuenta, operador y token Bearer para los tests HTTP."""
    from app.services import auth_service

    cuenta = _cuenta(db_session, "Cuenta Garage HTTP")
    token = auth_service.generar_token(_usuario(db_session, cuenta, "garage_http"))
    return {"client": client, "token": token}


def _cabecera(token):
    """Encabezado Authorization Bearer para el test client."""
    return {"Authorization": f"Bearer {token}"}


def test_post_http_garage_responde_201(entorno_garage):
    """POST /api/propiedades/ con tipo Garage: 201 y tipo canónico."""
    respuesta = entorno_garage["client"].post(
        "/api/propiedades/",
        json=_payload_garage(),
        headers=_cabecera(entorno_garage["token"]),
    )

    assert respuesta.status_code == 201
    assert respuesta.get_json()["data"]["tipo"] == "Garage"


def test_post_http_garage_con_extras_responde_201(entorno_garage):
    """POST con ambientes/banios/superficie en 0/None: 201 sin 500."""
    respuesta = entorno_garage["client"].post(
        "/api/propiedades/",
        json=_payload_garage(ambientes=0, banios=None, superficie=""),
        headers=_cabecera(entorno_garage["token"]),
    )

    assert respuesta.status_code == 201
    assert respuesta.get_json()["data"]["tipo"] == "Garage"


def test_put_http_cambiar_a_garage_responde_200(entorno_garage):
    """PUT /api/propiedades/<id> cambiando el tipo a Garage: 200."""
    cliente = entorno_garage["client"]
    cabecera = _cabecera(entorno_garage["token"])
    creada = cliente.post(
        "/api/propiedades/", json=_payload_garage(tipo="Casa"), headers=cabecera
    )
    assert creada.status_code == 201
    propiedad_id = creada.get_json()["data"]["id"]

    respuesta = cliente.put(
        f"/api/propiedades/{propiedad_id}", json={"tipo": "Garage"}, headers=cabecera
    )

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["tipo"] == "Garage"


def test_post_http_error_driver_responde_400_no_500(entorno_garage, monkeypatch):
    """Un fallo del driver en el alta responde 400 JSON, nunca 500."""
    fallo_enum = DataError(
        "INSERT INTO propiedades (tipo) VALUES (%s)",
        ("Garage",),
        Exception("Data truncated for column 'tipo'"),
    )
    monkeypatch.setattr(db.session, "commit", lambda: (_ for _ in ()).throw(fallo_enum))

    respuesta = entorno_garage["client"].post(
        "/api/propiedades/",
        json=_payload_garage(),
        headers=_cabecera(entorno_garage["token"]),
    )

    assert respuesta.status_code == 400
    assert "error" in respuesta.get_json()
