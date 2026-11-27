"""Jerarquía tipada de errores de dominio compatible con ValueError."""
from __future__ import annotations


class ErrorDominio(ValueError):
    """Excepción base de negocio con código HTTP semántico."""

    codigo_http: int = 400

    def __init__(
        self,
        mensaje: str,
        codigo_http: int | None = None,
        detalle: str | None = None,
    ):
        super().__init__(mensaje)
        if codigo_http is not None:
            self.codigo_http = int(codigo_http)
        self.detalle = detalle


class ValidacionError(ErrorDominio):
    """Error de formato o datos de entrada inválidos (HTTP 400)."""

    codigo_http = 400


class PermisoError(ErrorDominio):
    """Error de autorización o permisos insuficientes (HTTP 403)."""

    codigo_http = 403


class NoEncontradoError(ErrorDominio):
    """Recurso inexistente o perteneciente a otro tenant (HTTP 404)."""

    codigo_http = 404


class ConflictoError(ErrorDominio):
    """Conflicto de estado, duplicado o restricción referencial (HTTP 409)."""

    codigo_http = 409


class ReglaNegocioError(ErrorDominio):
    """Regla financiera o de negocio incumplida con datos bien formados (HTTP 422)."""

    codigo_http = 422


_MARCAS_CONFLICTO = (
    "duplicad",
    "ya se encuentra archivad",
    "no se puede eliminar",
    "no se puede archivar",
    "no se puede dar de baja",
    "no se puede anular",
    "no se puede editar",
    "inmutables",
    "ya está en uso",
    "ya está registrado",
    "ya fue liquidado",
)


def codigo_http_para_error(exc: Exception, default: int = 400) -> int:
    """Resuelve el código HTTP desde ErrorDominio o por compatibilidad legacy."""
    if isinstance(exc, ErrorDominio):
        return int(exc.codigo_http)
    texto = str(exc).lower()
    if "no encontrad" in texto:
        return 404
    if any(marca in texto for marca in _MARCAS_CONFLICTO):
        return 409
    return default
