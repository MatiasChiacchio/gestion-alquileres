"""Caché HTTP para respuestas JSON de solo lectura.

Diseñada para endpoints autenticados de baja mutación (series de índices,
configuración): habilita ``ETag`` y ``Cache-Control`` sin filtrar datos
entre tenants ni entre sesiones.
"""
from __future__ import annotations

import hashlib
import json

from flask import jsonify, request


def json_cacheable(datos, max_age: int = 300):
    """Serializa ``datos`` como JSON con ETag y caché privada.

    - ``Cache-Control: private`` evita que la respuesta se almacene en
      proxies compartidos o CDN (puede depender de la sesión autenticada).
    - ``Vary: Authorization`` separa la caché por credenciales.
    - ``ETag`` + ``If-None-Match`` permiten responder ``304`` sin reenviar
      el cuerpo cuando el recurso no cambió.
    """
    cuerpo = json.dumps(
        datos,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    etiqueta = hashlib.sha256(cuerpo.encode("utf-8")).hexdigest()
    respuesta = jsonify(datos)
    respuesta.headers["Cache-Control"] = f"private, max-age={int(max_age)}"
    respuesta.headers.add("Vary", "Authorization")
    respuesta.set_etag(etiqueta)
    # Responde 304 si el cliente ya tiene la misma versión (cuerpo no reenviado).
    respuesta.make_conditional(request.environ)
    return respuesta
