"""Envío de correos (recuperación y recordatorios) vía API HTTP de Resend."""
from decimal import Decimal
import concurrent.futures
import html
import logging
import os
import re
import threading

import resend
from flask import current_app

from app import db
from app.models.contrato import Contrato
from app.models.cuenta import Cuenta
from app.models.usuario import Usuario
from app.services.mercadopago_service import crear_orden_pago
from app.services.pago_service import (
    MEDIOS_PAGO,
    _total_deposito_cobrado,
    obtener_estado_saldo,
    periodo_corriente,
)
from app.utils.fechas import hoy_local
from app.utils.formato import formatear_direccion_completa

logger = logging.getLogger(__name__)
_EXECUTOR_CORREO = concurrent.futures.ThreadPoolExecutor(
    max_workers=4, thread_name_prefix="resend-mail"
)
_CANDADO_RESEND = threading.Lock()

# Remitente de prueba de Resend (solo entrega al correo del titular de la
# cuenta). Se usa cuando no hay remitente definido en la configuración.
_REMITENTE_RESEND_POR_DEFECTO = "onboarding@resend.dev"

_PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def email_valido(email) -> bool:
    """Valida formato básico de email (texto no vacío con @ y dominio)."""
    return bool(email) and bool(_PATRON_EMAIL.match(str(email).strip()))


def _esc(valor) -> str:
    """Escapa texto dinámico para plantillas HTML (previene inyección markup)."""
    return html.escape("" if valor is None else str(valor), quote=True)


def _remitente_configurado() -> str:
    """Retorna el remitente por defecto (MAIL_FROM / MAIL_DEFAULT_SENDER).

    Si no hay remitente definido, usa el remitente de prueba de Resend.
    """
    remitente = (
        current_app.config.get("MAIL_DEFAULT_SENDER")
        or current_app.config.get("MAIL_FROM")
        or _REMITENTE_RESEND_POR_DEFECTO
    ).strip()
    if "<" not in remitente:
        remitente = f"RentaSimple <{remitente}>"
    return remitente


def _api_key_resend() -> str:
    """Retorna la API key de Resend configurada (vacía si falta)."""
    return (current_app.config.get("RESEND_API_KEY") or "").strip()


def _timeout_envio_segundos() -> int:
    """Cota máxima del envío Resend (default 8s, env RESEND_TIMEOUT_SEGUNDOS).

    El SDK oficial no expone timeout: se acota con un hilo daemon y
    `join(timeout)`. Rango permitido 1-30 segundos.
    """
    try:
        crudo = (os.getenv("RESEND_TIMEOUT_SEGUNDOS") or "").strip()
        segundos = int(crudo) if crudo else 8
    except (TypeError, ValueError):
        return 8
    return max(1, min(30, segundos))


def _extraer_email(remitente: str) -> str:
    """Extrae la dirección pura de un remitente 'Nombre <email>'."""
    texto = str(remitente or "").strip()
    if "<" in texto and ">" in texto:
        return texto.split("<", 1)[1].split(">", 1)[0].strip() or texto
    return texto


def enviar_correo(
    destinatario: str, asunto: str, html: str, texto_plano: str | None = None
) -> bool:
    """Envía un correo vía API HTTP de Resend (SDK oficial).

    Retorna True si Resend aceptó el envío. Ante falta de API key,
    timeout (máximo 8 segundos por defecto) o fallos de red/servicio
    registra el error con logging y retorna False sin lanzar
    excepciones (no interrumpe a quien llama ni cuelga el request).
    """
    if not _api_key_resend():
        logger.error("Envío de correo omitido: falta configurar RESEND_API_KEY en el .env.")
        return False
    asunto_limpio = str(asunto or "").replace("\r", " ").replace("\n", " ").strip()
    parametros = {
        "from": _remitente_configurado(),
        "to": [destinatario],
        "subject": asunto_limpio,
        "html": html,
    }
    if texto_plano:
        parametros["text"] = texto_plano
    segundos = _timeout_envio_segundos()
    api_key = _api_key_resend()

    def _enviar():
        with _CANDADO_RESEND:
            if resend.api_key != api_key:
                resend.api_key = api_key
        return resend.Emails.send(parametros)

    futuro = _EXECUTOR_CORREO.submit(_enviar)
    try:
        respuesta = futuro.result(timeout=segundos) or {}
    except concurrent.futures.TimeoutError:
        logger.warning(
            "Timeout de %ss enviando correo a %s vía Resend (se aborta la espera).",
            segundos, destinatario,
        )
        return False
    except Exception as exc:  # noqa: BLE001 - se registra y se retorna False
        logger.error("No se pudo enviar el correo a %s vía Resend: %s", destinatario, exc)
        return False
    try:
        identificador = respuesta.get("id")
    except AttributeError:
        identificador = getattr(respuesta, "id", "?")
    logger.info("Correo enviado a %s (id=%s).", destinatario, identificador)
    return True


_MESES = (
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
)
_ETIQUETAS_MEDIO_PAGO = {
    "efectivo": "Efectivo",
    "transferencia": "Transferencia",
    "deposito": "Depósito",
    "mercadopago": "Mercado Pago",
}


def formatear_moneda(monto) -> str:
    """Formatea un importe en convención es-AR (punto para miles).

    Enteros como "$ 200.000"; con centavos como "$200.000,50".
    Resiliente: ante entradas inválidas retorna el valor como texto.
    """
    try:
        numero = float(monto)
    except (ValueError, TypeError):
        return str(monto)
    if numero == int(numero):
        return f"$ {int(numero):,}".replace(",", ".")
    return f"${numero:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


_FRONTEND_URL_POR_DEFECTO = "https://rentasimple.vercel.app"


def _limpiar_base_frontend(valor) -> str:
    """Sanea FRONTEND_URL: quita espacios, asteriscos, comillas y < >.

    Si el valor viene vacío, con markdown (**url**), con espacios internos
    o sin esquema http(s), retorna el fallback seguro de producción.
    """
    base = str(valor or "").strip()
    # Envoltorios típicos de copiar/pegar desde docs o chats: **url**, *url*.
    base = base.strip().strip("*").strip()
    base = base.strip("\"'<> ").strip()
    # Si quedó markdown tipo [texto](url), conserva solo la URL interior.
    if "](" in base and base.endswith(")"):
        base = base.rsplit("](", 1)[1][:-1].strip().strip("*\"'<> ")
    base = base.strip().rstrip("/")
    if not base or "*" in base or " " in base:
        return _FRONTEND_URL_POR_DEFECTO
    if not base.startswith(("http://", "https://")):
        return _FRONTEND_URL_POR_DEFECTO
    return base


def _enlace_recuperacion(token: str) -> str:
    """Arma el enlace público hacia /reset-password con el token dado."""
    base = _limpiar_base_frontend(current_app.config.get("FRONTEND_URL"))
    token_limpio = str(token or "").strip().strip("*\"'<> ")
    return f"{base.rstrip('/')}/reset-password?token={token_limpio}"


def enviar_correo_recuperacion(destinatario: str, nombre: str, token: str) -> None:
    """Envía el correo HTML + texto plano con el enlace de recuperación.

    Lanza RuntimeError si falta la API key (RESEND_API_KEY) o Resend
    rechaza el envío.
    """
    if not _api_key_resend():
        raise RuntimeError("Falta configurar RESEND_API_KEY en el .env.")

    enlace = _enlace_recuperacion(token)
    texto_plano = (
        f"Hola {nombre}:\n\n"
        "Recibimos una solicitud para restablecer tu contraseña de RentaSimple.\n"
        "Para restablecer su contraseña, ingrese al siguiente enlace "
        "(válido por 15 minutos):\n"
        f"{enlace}\n\n"
        "Si no fuiste vos, ignorá este mensaje.\n"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:480px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {_esc(nombre)}</h2>"
        "<p>Recibimos una solicitud para restablecer tu contraseña de "
        "<strong>RentaSimple</strong>.</p>"
        f"<p><a href=\"{_esc(enlace)}\" target=\"_blank\" rel=\"noopener noreferrer\" "
        "style=\"display:inline-block;background:#059669;color:#fff;"
        "padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold\">"
        "Restablecer contraseña</a></p>"
        "<p style=\"font-size:12px;color:#64748b\">El enlace vence en 15 minutos. "
        f"Si el botón no funciona, copiá esta dirección:<br><a href=\"{_esc(enlace)}\" "
        f"target=\"_blank\" rel=\"noopener noreferrer\">{_esc(enlace)}</a></p>"
        "<p style=\"font-size:12px;color:#64748b\">Si no fuiste vos, ignorá este mensaje.</p>"
        "</div>"
    )

    asunto = "[RentaSimple] Restablecer contraseña"
    if not enviar_correo(destinatario, asunto, html, texto_plano):
        raise RuntimeError(
            f"No se pudo enviar el correo de recuperación a {destinatario} vía Resend."
        )


def _periodo_legible(periodo: str) -> str:
    """Convierte YYYY-MM a 'Septiembre 2026'."""
    return f"{_MESES[int(periodo[5:7]) - 1]} {int(periodo[:4])}"


def _fecha_legible(fecha_iso: str) -> str:
    """Convierte YYYY-MM-DD a DD/MM/YYYY (devuelve el original si falla)."""
    try:
        anio, mes, dia = fecha_iso.split("-")
        return f"{int(dia):02d}/{int(mes):02d}/{int(anio):04d}"
    except (ValueError, AttributeError):
        return str(fecha_iso)


def _direccion_completa(propiedad) -> str:
    """Dirección con detalle de unidad cuando corresponde."""
    if propiedad is None:
        return "Propiedad no disponible"
    return formatear_direccion_completa(propiedad) or "Propiedad sin dirección"


def _datos_bancarios(cuenta_id: int | None = None) -> dict:
    """Lee Alias/CBU/Banco/Titular propios del tenant (nunca filtra de otro).

    Si la cuenta tiene datos bancarios configurados, usa esos. Solo la cuenta
    principal legacy (id=1) cae a las variables TRANSFER_* del entorno si
    sus campos propios están vacíos.
    """
    datos = {"banco": "", "cbu": "", "alias": "", "titular": ""}
    if cuenta_id is not None:
        cuenta = db.session.get(Cuenta, int(cuenta_id))
        if cuenta is not None:
            datos = {
                "banco": (getattr(cuenta, "transfer_banco", None) or "").strip(),
                "cbu": (getattr(cuenta, "transfer_cbu", None) or "").strip(),
                "alias": (getattr(cuenta, "transfer_alias", None) or "").strip(),
                "titular": (getattr(cuenta, "transfer_titular", None) or "").strip(),
            }
    if any(datos.values()):
        return datos
    if cuenta_id is not None and int(cuenta_id) != 1:
        return datos
    return {
        "banco": (current_app.config.get("TRANSFER_BANCO") or "").strip(),
        "cbu": (current_app.config.get("TRANSFER_CBU") or "").strip(),
        "alias": (current_app.config.get("TRANSFER_ALIAS") or "").strip(),
        "titular": (current_app.config.get("TRANSFER_TITULAR") or "").strip(),
    }


def _plantillas_recordatorio(
    datos: dict, link_pago: str | None = None, banco: dict | None = None
) -> tuple[str, str]:
    """Genera (texto_plano, html) del recordatorio de vencimiento.

    Si hay link_pago válido, suma el botón "Pagar con Mercado Pago";
    siempre conserva la transferencia como alternativa de pago.
    """
    linea_mora = ""
    if datos["dias_retraso"] > 0:
        linea_mora = (
            f"\nA la fecha registra {datos['dias_retraso']} días de atraso, "
            f"con un recargo punitorio estimado de {formatear_moneda(datos['interes_estimado'])}."
        )
        linea_mora_html = (
            f"<p style=\"color:#b91c1c\">A la fecha registra "
            f"<strong>{datos['dias_retraso']} días de atraso</strong>, con un recargo "
            f"punitorio estimado de <strong>{formatear_moneda(datos['interes_estimado'])}</strong>.</p>"
        )
    else:
        linea_mora_html = (
            "<p style=\"color:#059669\">El período se encuentra al día, sin recargos.</p>"
        )
    medios = ", ".join(
        _ETIQUETAS_MEDIO_PAGO.get(medio, medio) for medio in MEDIOS_PAGO
    )
    banco = banco or {}
    lineas_banco = [
        ("Banco", banco.get("banco", "")),
        ("CBU", banco.get("cbu", "")),
        ("Alias", banco.get("alias", "")),
        ("Titular", banco.get("titular", "")),
    ]
    lineas_banco = [(etiqueta, valor) for etiqueta, valor in lineas_banco if valor]
    if lineas_banco:
        bloque_banco_texto = "\n".join(f"{etiqueta}: {valor}" for etiqueta, valor in lineas_banco)
        filas_banco_html = "".join(
            f"<tr><td style=\"padding:6px 8px;border:1px solid #e2e8f0;color:#64748b\">"
            f"{_esc(etiqueta)}</td><td style=\"padding:6px 8px;border:1px solid #e2e8f0\">"
            f"{_esc(valor)}</td></tr>"
            for etiqueta, valor in lineas_banco
        )
        bloque_banco_html = (
            "<p style=\"font-size:13px;color:#475569;margin-bottom:4px\">"
            "O por transferencia a la siguiente cuenta:</p>"
            f"<table style=\"width:100%;border-collapse:collapse;margin:8px 0;font-size:13px\">"
            f"{filas_banco_html}</table>"
        )
    else:
        bloque_banco_texto = (
            "O por transferencia a los datos habituales "
            "(coordiná los datos con la administración)."
        )
        bloque_banco_html = (
            "<p style=\"font-size:13px;color:#475569\">O por transferencia a los datos "
            "habituales (coordiná los datos con la administración).</p>"
        )
    if link_pago:
        bloque_pago_texto = (
            f"\nPagá online con Mercado Pago en el siguiente enlace:\n{link_pago}\n"
        )
        bloque_pago_html = (
            "<p style=\"text-align:center;margin:16px 0\">"
            f"<a href=\"{_esc(link_pago)}\" style=\"display:inline-block;background:#00a650;"
            "color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;"
            "font-weight:bold\">Pagar con Mercado Pago</a></p>"
        )
    else:
        bloque_pago_texto = ""
        bloque_pago_html = ""
    texto_plano = (
        f"Hola {datos['inquilino_nombre']}:\n\n"
        f"Te recordamos que el alquiler de la propiedad ubicada en "
        f"{datos['propiedad_direccion']} correspondiente al período "
        f"{datos['periodo_legible']} tiene como fecha de vencimiento el "
        f"{datos['vencimiento_legible']}.\n"
        f"Saldo a abonar: {formatear_moneda(datos['saldo_restante'])}."
        f"{linea_mora}\n"
        f"{bloque_pago_texto}\n"
        f"{bloque_banco_texto}\n"
        f"Medios de pago habilitados: {medios}.\n"
        "Coordiná el pago con la administración para mantener tu cuenta al día.\n\n"
        "Saludos,\nRentaSimple"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:560px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {_esc(datos['inquilino_nombre'])}</h2>"
        "<p>Te recordamos que el alquiler de la propiedad ubicada en "
        f"<strong>{_esc(datos['propiedad_direccion'])}</strong> correspondiente al período "
        f"<strong>{_esc(datos['periodo_legible'])}</strong> vence el "
        f"<strong>{_esc(datos['vencimiento_legible'])}</strong>.</p>"
        "<table style=\"width:100%;border-collapse:collapse;margin:12px 0\">"
        "<tr><td style=\"padding:8px;border:1px solid #e2e8f0;color:#64748b\">Saldo a abonar</td>"
        f"<td style=\"padding:8px;border:1px solid #e2e8f0;font-weight:bold\">"
        f"{formatear_moneda(datos['saldo_restante'])}</td></tr>"
        "</table>"
        f"{linea_mora_html}"
        f"{bloque_pago_html}"
        f"{bloque_banco_html}"
        f"<p style=\"font-size:13px;color:#475569\">Medios de pago habilitados: {medios}. "
        "Coordiná el pago con la administración para mantener tu cuenta al día.</p>"
        "<p style=\"font-size:12px;color:#64748b\">Saludos,<br>RentaSimple</p>"
        "</div>"
    )
    return texto_plano, html


def enviar_recordatorio_vencimiento(contrato_id: int, periodo: str | None = None, cuenta_id: int | None = None) -> str:
    """Envía al inquilino el recordatorio de vencimiento del período.

    Reutiliza el cálculo RF05/mora de pago_service. Solo lee la base de
    datos: si el envío falla, no se persiste ni se altera ningún
    saldo. Retorna el email destinatario. Con cuenta_id, el contrato debe
    pertenecer a esa cuenta (404 multi-tenant).

    Lanza ValueError ante reglas de negocio (contrato inexistente/inactivo,
    email faltante o período saldado) y RuntimeError ante falta de
    RESEND_API_KEY o fallos de la API de Resend.
    """
    periodo_normalizado = (str(periodo).strip() if periodo else "") or periodo_corriente()
    if not _api_key_resend():
        raise RuntimeError("Falta configurar RESEND_API_KEY en el .env.")

    if cuenta_id is None:
        contrato = db.session.get(Contrato, contrato_id)
    else:
        contrato = Contrato.query.filter_by(
            id=contrato_id, cuenta_id=int(cuenta_id)
        ).first()
    if contrato is None:
        raise ValueError(f"Contrato con id {contrato_id} no encontrado.")
    if contrato.estado != "activo":
        raise ValueError(
            "Solo se envían recordatorios para contratos activos "
            f"(estado actual: {contrato.estado})."
        )

    inquilino = contrato.inquilino
    nombre = (
        f"{inquilino.nombre} {inquilino.apellido}".strip()
        if inquilino is not None
        else f"Inquilino {contrato.inquilino_id}"
    )
    email = (inquilino.email if inquilino is not None else "") or ""
    email = email.strip()
    if not email_valido(email):
        raise ValueError(
            f"El inquilino {nombre} no tiene un email válido registrado; "
            "actualizá sus datos antes de enviar el recordatorio."
        )

    estado = obtener_estado_saldo(contrato.id, periodo_normalizado, cuenta_id=cuenta_id)
    if estado["saldo_restante"] <= 0:
        raise ValueError(
            f"El período {periodo_normalizado} ya se encuentra totalmente saldado; "
            "no corresponde enviar un recordatorio."
        )

    datos = {
        "inquilino_nombre": nombre,
        "propiedad_direccion": _direccion_completa(contrato.propiedad),
        "periodo_legible": _periodo_legible(estado["periodo"]),
        "vencimiento_legible": _fecha_legible(estado["fecha_vencimiento"]),
        "saldo_restante": estado["saldo_restante"],
        "dias_retraso": estado["dias_retraso"],
        "interes_estimado": estado["interes_estimado"],
    }
    # Botón de pago online solo con credenciales del tenant dueño del
    # contrato: jamás se usa un token global ajeno a su cuenta. Sin
    # vinculación el correo sale igual, solo con transferencia.
    from app.services import mercadopago_config_service

    cuenta_cobro = cuenta_id if cuenta_id is not None else contrato.cuenta_id
    if mercadopago_config_service.obtener_configuracion(cuenta_cobro) is None:
        logger.info(
            "Recordatorio contrato %s sin Mercado Pago vinculado: correo sin botón de pago.",
            contrato.id,
        )
        link_pago = None
    else:
        link_pago = crear_orden_pago(contrato, estado["saldo_restante"], estado["periodo"], cuenta_id)
    texto_plano, html = _plantillas_recordatorio(datos, link_pago, _datos_bancarios(cuenta_cobro))

    asunto = (
        f"[RentaSimple] Recordatorio de alquiler · {datos['periodo_legible']}"
    )
    if not enviar_correo(email, asunto, html, texto_plano):
        raise RuntimeError(f"No se pudo enviar el recordatorio a {email} vía Resend.")
    return email


def enviar_aviso_vencimiento_contrato(contrato) -> str:
    """Avisa al inquilino que su contrato vence pronto (solo envío, sin persistencia).

    Incluye fecha de fin, días restantes, dirección y canal de contacto
    para coordinar renovación o entrega. No persiste nada: la marca de
    idempotencia la gestiona el orquestador. Retorna el email destinatario.

    Lanza ValueError si el inquilino no tiene email válido y RuntimeError
    ante falta de RESEND_API_KEY o fallos de la API de Resend.
    """
    if not _api_key_resend():
        raise RuntimeError("Falta configurar RESEND_API_KEY en el .env.")
    inquilino = getattr(contrato, "inquilino", None)
    nombre = (
        f"{inquilino.nombre} {inquilino.apellido}".strip()
        if inquilino is not None
        else f"Inquilino {contrato.inquilino_id}"
    )
    email = ((inquilino.email if inquilino is not None else "") or "").strip()
    if not email_valido(email):
        raise ValueError(
            f"El inquilino {nombre} no tiene un email válido registrado; "
            "actualizá sus datos antes de enviar el aviso."
        )

    fecha_fin = contrato.fecha_fin
    hoy = hoy_local()
    dias_restantes = (fecha_fin - hoy).days if fecha_fin is not None else 0
    fin_legible = _fecha_legible(fecha_fin.isoformat()) if fecha_fin is not None else "-"
    direccion = _direccion_completa(getattr(contrato, "propiedad", None))
    contacto = _extraer_email(_remitente_configurado())

    texto_plano = (
        f"Hola {nombre}:\n\n"
        f"Te avisamos que tu contrato de alquiler de la propiedad ubicada en "
        f"{direccion} finaliza el {fin_legible} "
        f"(quedan {dias_restantes} días).\n\n"
        "Coordinemos la renovación del contrato o la entrega del inmueble "
        "antes de esa fecha.\n"
        f"Canal de contacto: respondé este correo o escribinos a {contacto}.\n\n"
        "Saludos,\nRentaSimple"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:560px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {_esc(nombre)}</h2>"
        "<p>Te avisamos que tu contrato de alquiler de la propiedad ubicada en "
        f"<strong>{_esc(direccion)}</strong> finaliza el <strong>{_esc(fin_legible)}</strong> "
        f"(quedan <strong>{int(dias_restantes)} días</strong>).</p>"
        "<p>Coordinemos la <strong>renovación del contrato</strong> o la "
        "<strong>entrega del inmueble</strong> antes de esa fecha.</p>"
        f"<p style=\"font-size:13px;color:#475569\">Canal de contacto: respondé este "
        f"correo o escribinos a {_esc(contacto)}.</p>"
        "<p style=\"font-size:12px;color:#64748b\">Saludos,<br>RentaSimple</p>"
        "</div>"
    )

    asunto = f"[RentaSimple] Aviso de próximo vencimiento de contrato - {direccion}"
    if not enviar_correo(email, asunto, html, texto_plano):
        raise RuntimeError(f"No se pudo enviar el aviso a {email} vía Resend.")
    return email


def _email_administrador_cuenta(cuenta_id) -> str:
    """Retorna el email del administrador/inmobiliaria de la cuenta.

    Prioriza el primer ADMIN activo de la cuenta con email válido; si
    no hay ninguno, usa el remitente configurado (MAIL_FROM /
    MAIL_DEFAULT_SENDER) como alternativa. Lanza ValueError si no hay
    ningún destinatario válido disponible.
    """
    if cuenta_id is not None:
        administrador = (
            Usuario.query.filter_by(
                cuenta_id=int(cuenta_id), rol="ADMIN", activo=True
            )
            .order_by(Usuario.id.asc())
            .all()
        )
        for candidato in administrador:
            correo = (candidato.email or "").strip()
            if email_valido(correo):
                return correo
    alternativo = _extraer_email(_remitente_configurado())
    if email_valido(alternativo):
        return alternativo
    raise ValueError(
        "No hay un email de administrador válido para avisar la "
        "liquidación del depósito (registrá el email de un ADMIN o "
        "configurá MAIL_FROM)."
    )


def enviar_aviso_liquidacion_deposito(contrato) -> str:
    """Avisa al administrador que un contrato finalizó con depósito en custodia.

    Incluye contrato, propiedad, inquilino, monto recibido, fecha de fin
    y el recordatorio de inspeccionar y liquidar (devolución total o
    retenciones). Solo envío: no persiste nada. Retorna el destinatario.

    Lanza ValueError sin destinatario válido y RuntimeError ante falta
    de RESEND_API_KEY o fallos de la API de Resend.
    """
    if not _api_key_resend():
        raise RuntimeError("Falta configurar RESEND_API_KEY en el .env.")
    destinatario = _email_administrador_cuenta(
        getattr(contrato, "cuenta_id", None)
    )

    inquilino = getattr(contrato, "inquilino", None)
    nombre_inquilino = (
        f"{inquilino.nombre} {inquilino.apellido}".strip()
        if inquilino is not None
        else f"Inquilino {contrato.inquilino_id}"
    )
    contactos = []
    correo_inquilino = ((inquilino.email if inquilino is not None else "") or "").strip()
    if correo_inquilino:
        contactos.append(f"Email: {correo_inquilino}")
    telefono = ((inquilino.telefono if inquilino is not None else "") or "").strip()
    if telefono:
        contactos.append(f"Teléfono: {telefono}")
    contacto_legible = " · ".join(contactos) if contactos else "Sin contacto registrado"
    direccion = _direccion_completa(getattr(contrato, "propiedad", None))
    pactado = Decimal(str(getattr(contrato, "deposito_monto", 0) or 0))
    cobrado = Decimal("0.00")
    if getattr(contrato, "id", None) is not None:
        try:
            cobrado = _total_deposito_cobrado(contrato.id)
        except Exception:
            cobrado = Decimal("0.00")
    if cobrado > Decimal("0.00"):
        monto = formatear_moneda(cobrado)
        if pactado > cobrado:
            monto += f" (cobro parcial de {formatear_moneda(pactado)} pactados)"
    else:
        monto = formatear_moneda(pactado)
    estado = str(getattr(contrato, "estado", "") or "").lower()
    if estado == "rescindido" and getattr(contrato, "fecha_rescision", None) is not None:
        fin_legible = _fecha_legible(contrato.fecha_rescision.isoformat())
        motivo = (getattr(contrato, "motivo_rescision", "") or "").strip()
        cierre = f"rescindido el {fin_legible}" + (f" (motivo: {motivo})" if motivo else "")
    else:
        fin = getattr(contrato, "fecha_fin", None)
        fin_legible = _fecha_legible(fin.isoformat()) if fin is not None else "-"
        cierre = f"finalizado el {fin_legible}"

    texto_plano = (
        f"Contrato #{contrato.id} {cierre}.\n\n"
        f"El contrato mantiene un depósito en garantía en custodia "
        f"pendiente de liquidación.\n\n"
        f"Propiedad: {direccion}\n"
        f"Inquilino: {nombre_inquilino} ({contacto_legible})\n"
        f"Depósito recibido: {monto}\n"
        f"Fecha de cierre: {fin_legible}\n\n"
        "Acción requerida: inspeccioná la propiedad y liquidá el depósito "
        "(reintegro total o retenciones por daños/deudas) desde Contratos > "
        "Historial > Liquidar.\n\n"
        "Saludos,\nRentaSimple"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:560px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Liquidación de depósito · Contrato #{int(contrato.id)}</h2>"
        f"<p>El contrato <strong>{_esc(cierre)}</strong> y mantiene un depósito en "
        "garantía en custodia <strong>pendiente de liquidación</strong>.</p>"
        "<table style=\"width:100%;border-collapse:collapse;margin:12px 0\">"
        "<tr><td style=\"padding:8px;border:1px solid #e2e8f0;color:#64748b\">Propiedad</td>"
        f"<td style=\"padding:8px;border:1px solid #e2e8f0;font-weight:bold\">"
        f"{_esc(direccion)}</td></tr>"
        "<tr><td style=\"padding:8px;border:1px solid #e2e8f0;color:#64748b\">Inquilino</td>"
        f"<td style=\"padding:8px;border:1px solid #e2e8f0\">{_esc(nombre_inquilino)}<br>"
        f"<span style=\"font-size:13px;color:#475569\">{_esc(contacto_legible)}</span></td></tr>"
        "<tr><td style=\"padding:8px;border:1px solid #e2e8f0;color:#64748b\">Depósito recibido</td>"
        f"<td style=\"padding:8px;border:1px solid #e2e8f0;font-weight:bold\">"
        f"{_esc(monto)}</td></tr>"
        "<tr><td style=\"padding:8px;border:1px solid #e2e8f0;color:#64748b\">Fecha de cierre</td>"
        f"<td style=\"padding:8px;border:1px solid #e2e8f0\">{_esc(fin_legible)}</td></tr>"
        "</table>"
        "<p style=\"color:#b45309\"><strong>Acción requerida:</strong> inspeccioná "
        "la propiedad y liquidá el depósito (reintegro total o retenciones por "
        "daños/deudas) desde Contratos &gt; Historial &gt; Liquidar.</p>"
        "<p style=\"font-size:12px;color:#64748b\">Saludos,<br>RentaSimple</p>"
        "</div>"
    )

    asunto = f"[RentaSimple] Liquidación de Depósito - Contrato #{contrato.id}"
    if not enviar_correo(destinatario, asunto, html, texto_plano):
        raise RuntimeError(
            f"No se pudo enviar el aviso de liquidación a {destinatario} vía Resend."
        )
    return destinatario
