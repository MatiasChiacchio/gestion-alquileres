"""Adjunto de contrato digitalizado: subida, reemplazo, descarga y aislamiento.

Reglas: solo .pdf/.png/.jpg/.jpeg/.webp hasta 10 MB; nombre único
`contrato_<id>_<uuid>.<ext>`; reemplazar o eliminar el contrato borra el
archivo previo del disco; toda operación exige JWT de la cuenta titular
(404 multi-tenant, 401 sin token, 404 sin adjunto registrado o ausente).
"""
import io
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from werkzeug.security import generate_password_hash

from app import db
from app.models.cuenta import Cuenta
from app.models.inquilino import Inquilino
from app.models.propiedad import Propiedad
from app.models.usuario import Usuario
from app.services import auth_service, contrato_service

CANON = Decimal("150000.00")
PDF_MINIMO = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"
PNG_MINIMO = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def _cuenta(db_session, nombre):
    """Crea una cuenta activa y la deja disponible en la sesión."""
    cuenta = Cuenta(nombre=nombre, activo=True)
    db_session.add(cuenta)
    db_session.flush()
    return cuenta


def _usuario(db_session, cuenta, username):
    """Crea un operador activo de la cuenta con clave válida."""
    usuario = Usuario(
        cuenta_id=cuenta.id,
        username=username,
        password_hash=generate_password_hash("clave-segura-123"),
        nombre="Operador Adjunto",
        rol="OPERADOR",
        activo=True,
        token_version=1,
    )
    db_session.add(usuario)
    db_session.flush()
    return usuario


def _contrato(db_session, cuenta, sufijo="1"):
    """Crea propiedad, inquilino y contrato activo de la cuenta."""
    propiedad = Propiedad(
        cuenta_id=cuenta.id, direccion=f"Calle Adjunto {sufijo}", precio_base=CANON
    )
    db_session.add(propiedad)
    db_session.flush()
    inquilino = Inquilino(
        cuenta_id=cuenta.id, nombre="Adj", apellido="Unto", dni=f"550000{sufijo}"
    )
    db_session.add(inquilino)
    db_session.flush()
    return contrato_service.crear_contrato(
        propiedad.id, inquilino.id, date(2026, 9, 1), date(2027, 9, 1), CANON,
        dia_pago=10, porcentaje_mora_diaria="1.00", cuenta_id=cuenta.id,
    )


def _cabecera(token):
    """Encabezado Authorization Bearer para el test client."""
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def entorno(app, client, db_session, tmp_path):
    """Cuenta, contrato, token y disco aislado para los tests HTTP."""
    app.config["CARPETA_ADJUNTOS"] = str(tmp_path / "adjuntos")
    cuenta = _cuenta(db_session, "Cuenta Adjunto")
    contrato = _contrato(db_session, cuenta)
    token = auth_service.generar_token(_usuario(db_session, cuenta, "adjunto_op"))
    return {"app": app, "client": client, "cuenta": cuenta, "contrato": contrato, "token": token}


def _subir(client, contrato_id, token, contenido, nombre):
    """POST multipart del adjunto al endpoint dedicado."""
    return client.post(
        f"/api/contratos/{contrato_id}/adjunto",
        data={"archivo": (io.BytesIO(contenido), nombre)},
        headers=_cabecera(token),
    )


def test_subir_pdf_guarda_en_disco_y_expone_entidad(entorno):
    """El upload válido persiste con nombre único y lo expone en to_dict."""
    respuesta = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PDF_MINIMO, "contrato.pdf")

    assert respuesta.status_code == 200
    datos = respuesta.get_json()["data"]
    nombre = datos["archivo_adjunto"]
    assert nombre.startswith(f"contrato_{entorno['contrato'].id}_")
    assert nombre.endswith(".pdf")
    assert (Path(entorno["app"].config["CARPETA_ADJUNTOS"]) / nombre).read_bytes() == PDF_MINIMO
    assert contrato_service.obtener_contrato_por_id(
        entorno["contrato"].id, cuenta_id=entorno["cuenta"].id
    ).to_dict()["archivo_adjunto"] == nombre
    db.session.expunge_all()


def test_descargar_adjunto_inline(entorno):
    """La descarga sirve el bytes exacto como inline con su mimetype."""
    _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PDF_MINIMO, "contrato.pdf")

    respuesta = entorno["client"].get(
        f"/api/contratos/{entorno['contrato'].id}/adjunto", headers=_cabecera(entorno["token"])
    )

    assert respuesta.status_code == 200
    assert respuesta.data == PDF_MINIMO
    assert respuesta.content_type == "application/pdf"
    assert "inline" in respuesta.headers.get("Content-Disposition", "")


def test_imagen_png_con_extension_mayuscula(entorno):
    """PNG con extensión en mayúsculas se acepta y sirve como imagen."""
    respuesta = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PNG_MINIMO, "foto_CONTRATO.PNG")

    assert respuesta.status_code == 200
    assert respuesta.get_json()["data"]["archivo_adjunto"].endswith(".png")
    descarga = entorno["client"].get(
        f"/api/contratos/{entorno['contrato'].id}/adjunto", headers=_cabecera(entorno["token"])
    )
    assert descarga.status_code == 200
    assert descarga.content_type == "image/png"
    db.session.expunge_all()


@pytest.mark.parametrize("nombre", ["contrato.exe", "notas.txt", "script.bat", "sin_extension"])
def test_extension_no_permitida_rechaza(entorno, nombre):
    """Extensiones fuera de la lista responden 400 sin persistir nada."""
    respuesta = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], b"contenido", nombre)

    assert respuesta.status_code == 400
    assert "permitidas" in respuesta.get_json()["error"].lower()
    assert list(Path(entorno["app"].config["CARPETA_ADJUNTOS"]).glob("*")) == []
    db.session.expunge_all()


def test_archivo_sobretamano_rechaza(entorno):
    """Más de 10 MB responde 400 sin escribir en el disco."""
    respuesta = _subir(
        entorno["client"], entorno["contrato"].id, entorno["token"],
        b"\x00" * (10 * 1024 * 1024 + 1), "grande.pdf",
    )

    assert respuesta.status_code == 400
    assert "10 MB" in respuesta.get_json()["error"]
    assert list(Path(entorno["app"].config["CARPETA_ADJUNTOS"]).glob("*")) == []
    db.session.expunge_all()


@pytest.mark.parametrize("contenido,nombre", [(b"vacio", ""), (b"", "vacio.pdf")])
def test_archivo_ausente_o_vacio_rechaza(entorno, contenido, nombre):
    """Campo ausente, nombre vacío o cero bytes responden 400."""
    if nombre == "" and contenido == b"vacio":
        respuesta = entorno["client"].post(
            f"/api/contratos/{entorno['contrato'].id}/adjunto",
            data={},
            headers=_cabecera(entorno["token"]),
        )
    else:
        respuesta = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], contenido, nombre)

    assert respuesta.status_code == 400
    db.session.expunge_all()


def test_reemplazo_elimina_previo_del_disco(entorno):
    """Subir un segundo archivo borra físicamente el anterior."""
    primero = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PDF_MINIMO, "a.pdf")
    nombre_previo = primero.get_json()["data"]["archivo_adjunto"]
    carpeta = Path(entorno["app"].config["CARPETA_ADJUNTOS"])
    assert (carpeta / nombre_previo).is_file()

    segundo = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PNG_MINIMO, "b.png")

    assert segundo.status_code == 200
    nombre_nuevo = segundo.get_json()["data"]["archivo_adjunto"]
    assert nombre_nuevo != nombre_previo
    assert not (carpeta / nombre_previo).exists()
    assert (carpeta / nombre_nuevo).read_bytes() == PNG_MINIMO
    db.session.expunge_all()


def test_descargar_sin_adjunto_404(entorno):
    """Contrato sin adjunto registrado responde 404."""
    respuesta = entorno["client"].get(
        f"/api/contratos/{entorno['contrato'].id}/adjunto", headers=_cabecera(entorno["token"])
    )

    assert respuesta.status_code == 404


def test_archivo_faltante_en_disco_404(entorno):
    """Adjunto registrado pero borrado del disco responde 404."""
    respuesta = _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PDF_MINIMO, "a.pdf")
    (Path(entorno["app"].config["CARPETA_ADJUNTOS"]) / respuesta.get_json()["data"]["archivo_adjunto"]).unlink()

    descarga = entorno["client"].get(
        f"/api/contratos/{entorno['contrato'].id}/adjunto", headers=_cabecera(entorno["token"])
    )

    assert descarga.status_code == 404
    db.session.expunge_all()


def test_aislamiento_multitenant_404(entorno, db_session):
    """Otra cuenta no puede subir ni descargar el adjunto ajeno."""
    otra = _cuenta(db_session, "Cuenta Vecina")
    token_vecino = auth_service.generar_token(_usuario(db_session, otra, "vecino_op"))

    assert _subir(entorno["client"], entorno["contrato"].id, token_vecino, PDF_MINIMO, "a.pdf").status_code == 404
    assert entorno["client"].get(
        f"/api/contratos/{entorno['contrato'].id}/adjunto", headers=_cabecera(token_vecino)
    ).status_code == 404
    db.session.expunge_all()


def test_sin_token_401(entorno):
    """Sin JWT la subida y la descarga responden 401."""
    assert entorno["client"].get(f"/api/contratos/{entorno['contrato'].id}/adjunto").status_code == 401
    respuesta = entorno["client"].post(
        f"/api/contratos/{entorno['contrato'].id}/adjunto",
        data={"archivo": (io.BytesIO(PDF_MINIMO), "a.pdf")},
    )
    assert respuesta.status_code == 401


def test_eliminar_contrato_limpia_adjunto(entorno, db_session):
    """Eliminar el contrato (sin pagos) borra su adjunto del disco."""
    _subir(entorno["client"], entorno["contrato"].id, entorno["token"], PDF_MINIMO, "a.pdf")
    carpeta = Path(entorno["app"].config["CARPETA_ADJUNTOS"])
    assert len(list(carpeta.glob("*"))) == 1

    contrato_service.finalizar_contrato(entorno["contrato"].id, cuenta_id=entorno["cuenta"].id)
    contrato_service.eliminar_contrato(entorno["contrato"].id, cuenta_id=entorno["cuenta"].id)

    assert list(carpeta.glob("*")) == []
    db.session.expunge_all()
