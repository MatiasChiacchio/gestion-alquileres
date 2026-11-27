"""Ajustes de compatibilidad DDL entre TiDB Serverless y MariaDB."""
from __future__ import annotations

import re

from sqlalchemy.ext.compiler import compiles
from sqlalchemy.schema import CreateTable

_PATRON_AUTO_ID_CACHE = re.compile(r"\s*AUTO_ID_CACHE\s*=\s*\d+", re.IGNORECASE)


@compiles(CreateTable, "mysql", "mariadb")
def _compilar_create_table_mariadb(element, compiler, **kw) -> str:
    """Omite ``AUTO_ID_CACHE`` (propio de TiDB) cuando el dialecto destino es MariaDB."""
    sql = compiler.visit_create_table(element, **kw)
    if getattr(compiler.dialect, "is_mariadb", False):
        return _PATRON_AUTO_ID_CACHE.sub("", sql)
    return sql


def activar_compatibilidad_ddl() -> None:
    """Asegura el registro del compilador DDL adaptado por dialecto."""
    return None
