"""Sanitización de valores interpolados en logs de seguridad."""
import re

_PATRON_SALTO_LINEA = re.compile(r"[\r\n]")


def texto_seguro_log(valor) -> str:
    """Remueve CR/LF para impedir inyección de líneas forjadas en el log."""
    return _PATRON_SALTO_LINEA.sub("", "" if valor is None else str(valor))
