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
MAX_ENTRADAS = 1024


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
    """Guarda ``valor`` bajo ``clave`` por el TTL configurado (no-op si 0).

    Mantiene el almacén acotado a ``MAX_ENTRADAS`` purgando primero las
    entradas expiradas y, si aún supera el tope, expulsando las más antiguas.
    """
    ttl = _ttl_configurado()
    if ttl <= 0:
        return
    ahora = time.monotonic()
    with _CANDADO:
        if clave not in _ALMACEN and len(_ALMACEN) >= MAX_ENTRADAS:
            expiradas = [k for k, (exp, _) in _ALMACEN.items() if exp < ahora]
            for k in expiradas:
                _ALMACEN.pop(k, None)
            while len(_ALMACEN) >= MAX_ENTRADAS:
                _ALMACEN.pop(next(iter(_ALMACEN)), None)
        _ALMACEN[clave] = (ahora + ttl, valor)


def invalidar(cuenta_id: int | None = None) -> None:
    """Vacía la caché global o únicamente las claves del tenant indicado."""
    with _CANDADO:
        if cuenta_id is None:
            _ALMACEN.clear()
            return
        try:
            objetivo = int(cuenta_id)
        except (TypeError, ValueError):
            _ALMACEN.clear()
            return
        claves_objetivo = [
            clave
            for clave in _ALMACEN
            if isinstance(clave, tuple) and len(clave) >= 2 and clave[1] == objetivo
        ]
        for clave in claves_objetivo:
            _ALMACEN.pop(clave, None)


def registrar_invalidacion_por_sesion() -> None:
    """Invalida la caché por tenant (o global si toca datos globales) al hacer commit."""
    global _INVALIDACION_REGISTRADA
    if _INVALIDACION_REGISTRADA:
        return
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    @event.listens_for(Session, "before_commit")
    def _registrar_cuentas_afectadas(session) -> None:
        cuentas: set[int] = set()
        toca_global = False
        objetos = list(session.new) + list(session.dirty) + list(session.deleted)
        for obj in objetos:
            cid = getattr(obj, "cuenta_id", None)
            if cid is not None:
                try:
                    cuentas.add(int(cid))
                    continue
                except (TypeError, ValueError):
                    toca_global = True
                    break
            if obj.__class__.__name__ == "Cuenta" and getattr(obj, "id", None) is not None:
                try:
                    cuentas.add(int(obj.id))
                    continue
                except (TypeError, ValueError):
                    pass
            toca_global = True
            break
        if toca_global or not cuentas:
            session.info["_cache_invalidar_cuentas"] = None
        else:
            previo = session.info.get("_cache_invalidar_cuentas")
            if "_cache_invalidar_cuentas" in session.info and previo is None:
                return
            session.info["_cache_invalidar_cuentas"] = (previo or set()) | cuentas

    @event.listens_for(Session, "after_commit")
    def _invalidar_tras_commit(session) -> None:
        cuentas = session.info.pop("_cache_invalidar_cuentas", None)
        if not cuentas:
            invalidar(None)
            return
        for cid in cuentas:
            invalidar(cid)

    @event.listens_for(Session, "after_rollback")
    def _limpiar_marca_rollback(session) -> None:
        session.info.pop("_cache_invalidar_cuentas", None)

    _INVALIDACION_REGISTRADA = True
