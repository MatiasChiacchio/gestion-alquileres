"""Servicio de dominio para AuditoriaEvento (trazabilidad por tenant)."""
import json
import math
from typing import Any

from flask import g, has_app_context, request
from sqlalchemy.orm import joinedload

from app import db
from app.models.auditoria_evento import AuditoriaEvento

LIMITE_POR_PAGINA_DEFECTO = 50
LIMITE_POR_PAGINA_MAXIMO = 200


def _resolver_usuario_contexto(usuario_id: int | None) -> int | None:
    """Resuelve el actor desde parámetro explícito o `flask.g`."""
    if usuario_id is not None:
        try:
            return int(usuario_id)
        except (TypeError, ValueError):
            return None
    if has_app_context():
        valor = getattr(g, "usuario_id", None)
        if valor is not None:
            try:
                return int(valor)
            except (TypeError, ValueError):
                return None
    return None


def _resolver_ip_contexto(ip: str | None) -> str | None:
    """Resuelve la IP de origen desde parámetro o `request.remote_addr`."""
    if ip:
        return str(ip).strip()[:64]
    if has_app_context():
        try:
            remota = getattr(request, "remote_addr", None)
            if remota:
                return str(remota).strip()[:64]
        except RuntimeError:
            pass
    return None


def registrar_evento(
    cuenta_id: int,
    entidad: str,
    accion: str,
    entidad_id: int | None = None,
    usuario_id: int | None = None,
    detalle: dict[str, Any] | None = None,
    ip: str | None = None,
    confirmar: bool = False,
) -> AuditoriaEvento:
    """Registra un evento de auditoría dentro de la cuenta.

    Con `confirmar=False` (defecto) solo agrega a la sesión actual para que
    persista atómicamente junto a la operación principal del servicio.
    """
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    entidad_limpia = str(entidad or "").strip().lower()[:50]
    accion_limpia = str(accion or "").strip().upper()[:50]
    if not entidad_limpia or not accion_limpia:
        raise ValueError("Entidad y acción son obligatorias para auditoría.")

    detalle_serializado = None
    if detalle is not None:
        detalle_serializado = json.dumps(detalle, ensure_ascii=False, default=str)

    evento = AuditoriaEvento(
        cuenta_id=int(cuenta_id),
        usuario_id=_resolver_usuario_contexto(usuario_id),
        entidad=entidad_limpia,
        entidad_id=int(entidad_id) if entidad_id is not None else None,
        accion=accion_limpia,
        detalle_json=detalle_serializado,
        ip=_resolver_ip_contexto(ip),
    )
    db.session.add(evento)
    if confirmar:
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
            raise
    return evento


def listar_eventos(
    cuenta_id: int | None = None,
    entidad: str | None = None,
    accion: str | None = None,
    pagina: int = 1,
    por_pagina: int = LIMITE_POR_PAGINA_DEFECTO,
) -> dict:
    """Lista eventos de auditoría de la cuenta (fail-closed, paginado)."""
    if cuenta_id is None:
        raise ValueError("Cuenta de sesión no resuelta.")
    try:
        page = max(int(pagina or 1), 1)
    except (TypeError, ValueError):
        raise ValueError("El parámetro 'page' debe ser un entero positivo.")
    try:
        per_page = int(por_pagina or LIMITE_POR_PAGINA_DEFECTO)
    except (TypeError, ValueError):
        raise ValueError("El parámetro 'per_page' debe ser un entero positivo.")
    per_page = max(1, min(per_page, LIMITE_POR_PAGINA_MAXIMO))

    consulta = AuditoriaEvento.query.filter_by(cuenta_id=int(cuenta_id))
    if entidad is not None and str(entidad).strip():
        consulta = consulta.filter_by(entidad=str(entidad).strip().lower())
    if accion is not None and str(accion).strip():
        consulta = consulta.filter_by(accion=str(accion).strip().upper())

    total = consulta.count()
    items = (
        consulta.options(joinedload(AuditoriaEvento.usuario))
        .order_by(AuditoriaEvento.creado_en.desc(), AuditoriaEvento.id.desc())
        .offset((page - 1) * per_page)
        .limit(per_page)
        .all()
    )
    paginas = max(1, math.ceil(total / per_page)) if total else 1
    return {
        "items": items,
        "meta": {
            "total": total,
            "page": page,
            "per_page": per_page,
            "pages": paginas,
        },
    }
