"""Observabilidad: Request ID y saneamiento de datos sensibles en logs.

Cada request recibe un identificador (`X-Request-ID` entrante o generado
con `uuid4().hex`) que viaja en `g.request_id`, se propaga en todas las
respuestas y se antepone a cada línea de log como `[request_id]`.
`SensitiveDataFilter` enmascara credenciales y tokens antes de escribir
a consola o archivo: ningún Bearer, clave, JWT ni API key llega al disco.
"""
import logging
import re
import uuid

from flask import g, has_request_context, request

NOMBRE_HEADER_REQUEST_ID = "X-Request-ID"
LONGITUD_MAXIMA_REQUEST_ID = 128
FORMATO_OBSERVABILIDAD = "%(asctime)s [%(request_id)s] %(levelname)s %(message)s"

_PATRON_BEARER = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/=]+")
_PATRON_BASIC = re.compile(r"Basic\s+[A-Za-z0-9+/=]+")
_PATRON_JWT = re.compile(r"eyJ[A-Za-z0-9_\-]+\.eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+")
_PATRON_RESEND = re.compile(r"\bre_[A-Za-z0-9_]{8,}")
_PATRON_CLAVE_VALOR = re.compile(
    r"(?i)(\"?(?:password|passwd|clave|refresh_token|access_token|api[_-]?key"
    r"|secret|token)\"?\s*[:=]\s*\"?)([^\"',\s\}\];*]+)"
)
# Authorization solo si NO trae esquema Bearer/Basic (esos los cubren sus
# patrones dedicados conservando el esquema visible: "Bearer ***").
_PATRON_AUTH_VALOR = re.compile(
    r"(?i)(\"?(?:authorization)\"?\s*[:=]\s*\"?)"
    r"(?!\s*\"?(?:Bearer|Basic)\b)([^\"',\s\}\];*]+)"
)


def sanear_texto_log(texto) -> str:
    """Enmascara credenciales y tokens en un texto destinado al log."""
    if texto is None:
        return ""
    saneado = str(texto)
    saneado = _PATRON_BEARER.sub("Bearer ***", saneado)
    saneado = _PATRON_BASIC.sub("Basic ***", saneado)
    saneado = _PATRON_JWT.sub("***", saneado)
    saneado = _PATRON_RESEND.sub("re_***", saneado)
    saneado = _PATRON_CLAVE_VALOR.sub(r"\1***", saneado)
    saneado = _PATRON_AUTH_VALOR.sub(r"\1***", saneado)
    return saneado


class SensitiveDataFilter(logging.Filter):
    """Reescribe el mensaje del registro enmascarando datos sensibles.

    Se aplica sobre el mensaje ya renderizado (`getMessage`), por lo que
    cubre tanto `msg` como `args` interpolados, sin alterar el flujo
    (siempre retorna True).
    """

    def filter(self, registro: logging.LogRecord) -> bool:
        try:
            mensaje = registro.getMessage()
        except Exception:
            return True
        registro.msg = sanear_texto_log(mensaje)
        registro.args = ()
        return True


def generar_request_id(entrante: str | None = None) -> str:
    """Valida el X-Request-ID entrante o genera uno nuevo (`uuid4().hex`).

    El valor externo se limita a 128 caracteres y se despoja de CR/LF
    para impedir inyección de líneas en logs y cabeceras.
    """
    texto = ((entrante or "").strip().replace("\r", "").replace("\n", ""))
    if texto:
        return texto[:LONGITUD_MAXIMA_REQUEST_ID]
    return uuid.uuid4().hex


def obtener_request_id() -> str:
    """Resuelve el request id del contexto o "-" fuera de request."""
    try:
        if has_request_context():
            actual = getattr(g, "request_id", None)
            if actual:
                return str(actual)
            encabezado = (request.headers.get(NOMBRE_HEADER_REQUEST_ID) or "").strip()
            if encabezado:
                return encabezado[:LONGITUD_MAXIMA_REQUEST_ID]
    except RuntimeError:
        pass
    return "-"


class FormatoObservabilidad(logging.Formatter):
    """Antepone [request_id] y sanea el texto final (incluidos tracebacks y loggers hijos)."""

    def format(self, registro: logging.LogRecord) -> str:
        if not getattr(registro, "request_id", None):
            registro.request_id = obtener_request_id()
        return sanear_texto_log(super().format(registro))


def registrar_observabilidad(app) -> None:
    """Cablea filtros, formato y hooks de Request ID en la app Flask."""
    from app.extensions import security_logger

    filtro_sensible = SensitiveDataFilter()
    formato = FormatoObservabilidad(FORMATO_OBSERVABILIDAD)
    for registrador in (
        app.logger,
        logging.getLogger("werkzeug"),
        security_logger,
        logging.getLogger(),
    ):
        if not any(isinstance(f, SensitiveDataFilter) for f in registrador.filters):
            registrador.addFilter(filtro_sensible)
        for manejador in registrador.handlers:
            manejador.setFormatter(formato)
            if not any(isinstance(f, SensitiveDataFilter) for f in manejador.filters):
                manejador.addFilter(filtro_sensible)

    @app.before_request
    def asignar_request_id():
        g.request_id = generar_request_id(
            request.headers.get(NOMBRE_HEADER_REQUEST_ID)
        )

    @app.after_request
    def propagar_request_id(respuesta):
        respuesta.headers[NOMBRE_HEADER_REQUEST_ID] = obtener_request_id()
        return respuesta
