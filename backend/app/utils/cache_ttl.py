"""Caché TTL en memoria (por proceso) para agregaciones costosas.

Pensada para paneles de solo lectura que recorren toda la cartera de un
tenant (centro de alertas, bandeja de cobros). Guarda resultados YA
serializados (dicts primitivos), nunca objetos ORM, para no compartir
estado de sesión entre peticiones.

Seguridad de consistencia:
- La caché se deshabilita por completo cuando ``TESTING`` está activo, de
  modo que la suite nunca observe datos *stale*.
- Cualquier ``commit`` de SQLAlchemy la invalida (ver
  ``registrar_invalidacion_por_sesion``): un cobro, alta o baja jamás
  queda oculto por una entrada previa.
- Además, cada clave expira a los ``CACHE_TTL_SEGUNDOS`` como red de
  seguridad ante escrituras fuera de sesión.
"""
from __future__ import annotations

import threading
import time

_ALMACEN: dict = {}
_CANDADO = threading.Lock()
_INVALIDACION_REGISTRADA = False


def _ttl_configurado() -> int:
    """TTL efectivo en segundos (0 desactiva la caché)."""
    try:
        from flask import current_app, has_app_context

        if not has_app_context():
            return 0
        if current_app.config.get("TESTING"):
            return 0
        return max(int(current_app.config.get("CACHE_TTL_SEGUNDOS", 30) or 0), 0)
    except (TypeError, ValueError, RuntimeError):
        return 0


def obtener(clave):
    """Retorna el valor vigente de ``clave`` o None si no existe/expiró."""
    if _ttl_configurado() <= 0:
        return None
    with _CANDADO:
        entrada = _ALMACEN.get(clave)
        if entrada is None:
            return None
        expira, valor = entrada
        if expira < time.monotonic():
            _ALMACEN.pop(clave, None)
            return None
        return valor


def guardar(clave, valor) -> None:
    """Guarda ``valor`` bajo ``clave`` por el TTL configurado (no-op si 0)."""
    ttl = _ttl_configurado()
    if ttl <= 0:
        return
    with _CANDADO:
        _ALMACEN[clave] = (time.monotonic() + ttl, valor)


def invalidar() -> None:
    """Vacía la caché (llamada tras cualquier commit de la sesión)."""
    with _CANDADO:
        _ALMACEN.clear()


def registrar_invalidacion_por_sesion() -> None:
    """Invalida la caché ante cualquier commit (una sola vez por proceso).

    Un único punto de enganche con SQLAlchemy cubre todas las escrituras
    presentes y futuras sin dispersar llamadas de invalidación por los
    servicios. La marca módulo evita registrar el listener N veces cuando
    ``create_app`` se invoca en cada test.
    """
    global _INVALIDACION_REGISTRADA
    if _INVALIDACION_REGISTRADA:
        return
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    @event.listens_for(Session, "after_commit")
    def _invalidar_tras_commit(session) -> None:  # noqa: ARG001 (firma obligatoria)
        invalidar()

    _INVALIDACION_REGISTRADA = True
