"""Envío de correos SMTP (recuperación y recordatorios) con smtplib."""
import re
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr

from flask import current_app

from app import db
from app.models.contrato import Contrato
from app.services.mercadopago_service import crear_orden_pago
from app.services.pago_service import (
    MEDIOS_PAGO,
    obtener_estado_saldo,
    periodo_corriente,
)

_PATRON_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def email_valido(email) -> bool:
    """Valida formato básico de email (texto no vacío con @ y dominio)."""
    return bool(email) and bool(_PATRON_EMAIL.match(str(email).strip()))
_MESES = (
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
)
_ETIQUETAS_MEDIO_PAGO = {
    "efectivo": "Efectivo",
    "transferencia": "Transferencia",
    "deposito": "Depósito",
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


def _enlace_recuperacion(token: str) -> str:
    """Arma el enlace público hacia /reset-password con el token dado."""
    base = current_app.config["FRONTEND_URL"]
    return f"{base}/reset-password?token={token}"


def enviar_correo_recuperacion(destinatario: str, nombre: str, token: str) -> None:
    """Envía el correo HTML + texto plano con el enlace de recuperación.

    Lanza RuntimeError si el servidor SMTP rechaza el envío o falta
    configuración (MAIL_USERNAME / MAIL_PASSWORD).
    """
    servidor = current_app.config["MAIL_SERVER"]
    puerto = current_app.config["MAIL_PORT"]
    usar_tls = current_app.config["MAIL_USE_TLS"]
    remitente = current_app.config["MAIL_DEFAULT_SENDER"] or current_app.config["MAIL_USERNAME"]
    clave = current_app.config["MAIL_PASSWORD"]
    if not current_app.config["MAIL_USERNAME"] or not clave:
        raise RuntimeError("Falta configurar MAIL_USERNAME / MAIL_PASSWORD en el .env.")

    enlace = _enlace_recuperacion(token)
    texto_plano = (
        f"Hola {nombre}:\n\n"
        "Recibimos una solicitud para restablecer tu contraseña de Gestión de Alquileres.\n"
        f"Ingresá al siguiente enlace (válido por 15 minutos):\n{enlace}\n\n"
        "Si no fuiste vos, ignorá este mensaje.\n"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:480px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {nombre}</h2>"
        "<p>Recibimos una solicitud para restablecer tu contraseña de "
        "<strong>Gestión de Alquileres</strong>.</p>"
        "<p><a href=\"" + enlace + "\" style=\"display:inline-block;background:#059669;color:#fff;"
        "padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold\">"
        "Restablecer contraseña</a></p>"
        f"<p style=\"font-size:12px;color:#64748b\">El enlace vence en 15 minutos. "
        f"Si el botón no funciona, copiá esta dirección:<br>{enlace}</p>"
        "<p style=\"font-size:12px;color:#64748b\">Si no fuiste vos, ignorá este mensaje.</p>"
        "</div>"
    )

    mensaje = MIMEMultipart("alternative")
    mensaje["Subject"] = "Recuperación de contraseña · Gestión de Alquileres"
    mensaje["From"] = remitente
    mensaje["To"] = destinatario
    mensaje.attach(MIMEText(texto_plano, "plain", "utf-8"))
    mensaje.attach(MIMEText(html, "html", "utf-8"))

    try:
        with smtplib.SMTP(servidor, puerto, timeout=15) as smtp:
            smtp.ehlo()
            if usar_tls:
                smtp.starttls()
                smtp.ehlo()
            smtp.login(current_app.config["MAIL_USERNAME"], clave)
            smtp.send_message(mensaje)
    except (smtplib.SMTPException, OSError) as exc:
        raise RuntimeError(f"No se pudo enviar el correo de recuperación: {exc}") from exc


def _remitente_configurado() -> tuple[str, str]:
    """Retorna (usuario_smtp, remitente) exigiendo credenciales en el .env."""
    usuario = (current_app.config["MAIL_USERNAME"] or "").strip()
    clave = current_app.config["MAIL_PASSWORD"] or ""
    if not usuario or not clave:
        raise RuntimeError("Falta configurar MAIL_USERNAME / MAIL_PASSWORD en el .env.")
    remitente = (current_app.config["MAIL_DEFAULT_SENDER"] or usuario).strip()
    if "<" not in remitente:
        remitente = formataddr(("Gestión de Alquileres", remitente))
    return usuario, remitente, clave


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
    """Dirección con detalle de departamento cuando corresponde."""
    if propiedad is None:
        return "Propiedad no disponible"
    direccion = (propiedad.direccion or "").strip() or "Propiedad sin dirección"
    if str(getattr(propiedad, "tipo", "") or "").lower() == "departamento":
        piso = getattr(propiedad, "piso", None)
        depto = getattr(propiedad, "numero_depto", None)
        extras = []
        if piso not in (None, ""):
            extras.append(f"Piso {piso}")
        if depto not in (None, ""):
            extras.append(f"Dpto. {depto}")
        if extras:
            direccion += f" — {', '.join(extras)}"
    return direccion


def _datos_bancarios() -> dict:
    """Lee Alias/CBU/Banco/Titular opcionales desde la configuración."""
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
            f"{etiqueta}</td><td style=\"padding:6px 8px;border:1px solid #e2e8f0\">"
            f"{valor}</td></tr>"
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
            f"<a href=\"{link_pago}\" style=\"display:inline-block;background:#00a650;"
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
        "Saludos,\nGestión de Alquileres"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:560px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {datos['inquilino_nombre']}</h2>"
        "<p>Te recordamos que el alquiler de la propiedad ubicada en "
        f"<strong>{datos['propiedad_direccion']}</strong> correspondiente al período "
        f"<strong>{datos['periodo_legible']}</strong> vence el "
        f"<strong>{datos['vencimiento_legible']}</strong>.</p>"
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
        "<p style=\"font-size:12px;color:#64748b\">Saludos,<br>Gestión de Alquileres</p>"
        "</div>"
    )
    return texto_plano, html


def enviar_recordatorio_vencimiento(contrato_id: int, periodo: str | None = None) -> str:
    """Envía al inquilino el recordatorio de vencimiento del período.

    Reutiliza el cálculo RF05/mora de pago_service. Solo lee la base de
    datos: si el envío SMTP falla, no se persiste ni se altera ningún
    saldo. Retorna el email destinatario.

    Lanza ValueError ante reglas de negocio (contrato inexistente/inactivo,
    email faltante o período saldado) y RuntimeError ante falta de
    configuración SMTP o fallos de conexión.
    """
    periodo_normalizado = (str(periodo).strip() if periodo else "") or periodo_corriente()
    usuario, remitente, clave = _remitente_configurado()

    contrato = db.session.get(Contrato, contrato_id)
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

    estado = obtener_estado_saldo(contrato.id, periodo_normalizado)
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
    # Link de pago dinámico: si Mercado Pago falla o no hay token, el
    # correo sale igual con la transferencia como alternativa (resiliente).
    link_pago = crear_orden_pago(contrato, estado["saldo_restante"], estado["periodo"])
    texto_plano, html = _plantillas_recordatorio(datos, link_pago, _datos_bancarios())

    mensaje = MIMEMultipart("alternative")
    mensaje["Subject"] = (
        f"Recordatorio de alquiler · {datos['periodo_legible']} · Gestión de Alquileres"
    )
    mensaje["From"] = remitente
    mensaje["To"] = email
    mensaje.attach(MIMEText(texto_plano, "plain", "utf-8"))
    mensaje.attach(MIMEText(html, "html", "utf-8"))

    try:
        with smtplib.SMTP(
            current_app.config["MAIL_SERVER"],
            current_app.config["MAIL_PORT"],
            timeout=15,
        ) as smtp:
            smtp.ehlo()
            if current_app.config["MAIL_USE_TLS"]:
                smtp.starttls()
                smtp.ehlo()
            smtp.login(usuario, clave)
            smtp.send_message(mensaje)
    except (smtplib.SMTPException, OSError) as exc:
        raise RuntimeError(f"No se pudo enviar el recordatorio a {email}: {exc}") from exc
    return email


def enviar_aviso_vencimiento_contrato(contrato) -> str:
    """Avisa al inquilino que su contrato vence pronto (solo envío SMTP).

    Incluye fecha de fin, días restantes, dirección y canal de contacto
    para coordinar renovación o entrega. No persiste nada: la marca de
    idempotencia la gestiona el orquestador. Retorna el email destinatario.

    Lanza ValueError si el inquilino no tiene email válido y RuntimeError
    ante falta de configuración SMTP o fallos de conexión.
    """
    from datetime import date

    usuario, remitente, clave = _remitente_configurado()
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
    hoy = date.today()
    dias_restantes = (fecha_fin - hoy).days if fecha_fin is not None else 0
    fin_legible = _fecha_legible(fecha_fin.isoformat()) if fecha_fin is not None else "-"
    direccion = _direccion_completa(getattr(contrato, "propiedad", None))
    contacto = (current_app.config["MAIL_USERNAME"] or "").strip()

    texto_plano = (
        f"Hola {nombre}:\n\n"
        f"Te avisamos que tu contrato de alquiler de la propiedad ubicada en "
        f"{direccion} finaliza el {fin_legible} "
        f"(quedan {dias_restantes} días).\n\n"
        "Coordinemos la renovación del contrato o la entrega del inmueble "
        "antes de esa fecha.\n"
        f"Canal de contacto: respondé este correo o escribinos a {contacto}.\n\n"
        "Saludos,\nGestión de Alquileres"
    )
    html = (
        "<div style=\"font-family:sans-serif;max-width:560px;margin:auto;color:#0f172a\">"
        f"<h2 style=\"margin-bottom:8px\">Hola {nombre}</h2>"
        "<p>Te avisamos que tu contrato de alquiler de la propiedad ubicada en "
        f"<strong>{direccion}</strong> finaliza el <strong>{fin_legible}</strong> "
        f"(quedan <strong>{dias_restantes} días</strong>).</p>"
        "<p>Coordinemos la <strong>renovación del contrato</strong> o la "
        "<strong>entrega del inmueble</strong> antes de esa fecha.</p>"
        f"<p style=\"font-size:13px;color:#475569\">Canal de contacto: respondé este "
        f"correo o escribinos a {contacto}.</p>"
        "<p style=\"font-size:12px;color:#64748b\">Saludos,<br>Gestión de Alquileres</p>"
        "</div>"
    )

    mensaje = MIMEMultipart("alternative")
    mensaje["Subject"] = f"Aviso de próximo vencimiento de contrato - {direccion}"
    mensaje["From"] = remitente
    mensaje["To"] = email
    mensaje.attach(MIMEText(texto_plano, "plain", "utf-8"))
    mensaje.attach(MIMEText(html, "html", "utf-8"))

    try:
        with smtplib.SMTP(
            current_app.config["MAIL_SERVER"],
            current_app.config["MAIL_PORT"],
            timeout=15,
        ) as smtp:
            smtp.ehlo()
            if current_app.config["MAIL_USE_TLS"]:
                smtp.starttls()
                smtp.ehlo()
            smtp.login(usuario, clave)
            smtp.send_message(mensaje)
    except (smtplib.SMTPException, OSError) as exc:
        raise RuntimeError(f"No se pudo enviar el aviso a {email}: {exc}") from exc
    return email
