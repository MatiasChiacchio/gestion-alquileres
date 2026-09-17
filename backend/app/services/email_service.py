"""Envío de correos SMTP (recuperación de contraseña) con smtplib."""
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from flask import current_app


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
