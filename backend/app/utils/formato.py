"""Helpers puros de formateo compartidos entre modelos, servicios y PDFs."""
from __future__ import annotations


def _texto(valor) -> str:
    """Texto plano sin espacios laterales (None/ausente -> cadena vacía)."""
    if valor is None:
        return ""
    return str(valor).strip()


def formatear_direccion_completa(propiedad, incluir_ubicacion: bool = False) -> str:
    """Dirección legible con unidad (piso / dpto. / torre) sin importar servicios."""
    if propiedad is None:
        return ""
    base = _texto(getattr(propiedad, "direccion", None)) or "—"
    piso = _texto(getattr(propiedad, "piso", None))
    numero = _texto(getattr(propiedad, "numero_depto", None))
    torre = _texto(getattr(propiedad, "torre", None))
    partes = []
    if piso:
        partes.append(f"Piso {piso}")
    if numero:
        partes.append(f"Dpto. {numero}")
    if torre:
        partes.append(f"Torre {torre}")
    nucleo = f"{base} — {', '.join(partes)}" if partes else base
    if not incluir_ubicacion:
        return nucleo
    localidad = _texto(getattr(propiedad, "localidad", None))
    provincia = _texto(getattr(propiedad, "provincia", None))
    return ", ".join(parte for parte in (nucleo, localidad, provincia) if parte)
