# -*- coding: utf-8 -*-
"""Sincronización manual de los índices IPC (INDEC) contra la base conectada.

Uso (desde `backend/` con el intérprete dedicado del venv):

    .\\venv\\Scripts\\python.exe scripts\\sync_indices_manual.py
    .\\venv\\Scripts\\python.exe scripts\\sync_indices_manual.py --limite-meses 24
    .\\venv\\Scripts\\python.exe scripts\\sync_indices_manual.py --anio 2026 --semilla

Pobla/actualiza la serie global `indices_economicos` (tipo IPC) derivando la
variación mensual de los niveles oficiales que publica la API de Datos
Argentina. Es idempotente: `registrar_indice` hace upsert por (tipo, período),
así que re-ejecutarlo corrige el dato provisorio sin duplicar filas.

`--semilla` cae al respaldo local (`IPC_SEMILLA`) solo si la fuente externa no
responde; sin esa bandera, un fallo de red termina con salida 1.

Conexión: usa `DATABASE_URL` del entorno. En CI, si no está definida, la arma
con los secrets `TIDB_HOST`/`TIDB_PORT`/`TIDB_USER`/`TIDB_PASSWORD`/`TIDB_NAME`
(con URL-encode de la clave y TLS obligatorio para TiDB Serverless).
"""
from __future__ import annotations

import argparse
import os
import sys
from datetime import date
from pathlib import Path
from urllib.parse import quote_plus

# No tocar el esquema en la sincronización: solo upsert de índices. El
# workflow de CI también lo fija (`RENTASIMPLE_SKIP_BOOTSTRAP=1`).
os.environ.setdefault("RENTASIMPLE_SKIP_BOOTSTRAP", "1")

# Permite importar el paquete `app` al ejecutar el script desde backend/.
RAIZ_BACKEND = Path(__file__).resolve().parents[1]
if str(RAIZ_BACKEND) not in sys.path:
    sys.path.insert(0, str(RAIZ_BACKEND))


def resolver_database_url(entorno=None) -> str | None:
    """Resuelve la URL de conexión a partir del entorno.

    Prioriza `DATABASE_URL`; si falta (o está vacía), la compone con las
    credenciales granulares de TiDB (secrets del repo en GitHub Actions).
    Usa el CA de ISRG Root X1 si está disponible (verificación de
    certificado) y, si no, TLS sin pinning. Devuelve None cuando no hay
    datos suficientes (el llamador decide el error).
    """
    entorno = os.environ if entorno is None else entorno
    url = (entorno.get("DATABASE_URL") or "").strip()
    if url:
        return url
    host = (entorno.get("TIDB_HOST") or "").strip()
    usuario = (entorno.get("TIDB_USER") or "").strip()
    nombre = (entorno.get("TIDB_NAME") or "").strip()
    if not (host and usuario and nombre):
        return None
    clave = entorno.get("TIDB_PASSWORD") or ""
    puerto = (entorno.get("TIDB_PORT") or "").strip() or "4000"
    # TiDB Serverless exige TLS en todas las conexiones (equivale a
    # --ssl-mode=REQUIRED del volcado de backup). Si el CA de ISRG Root X1
    # está presente (backend/certs/, descargado por el workflow), se verifica
    # el certificado; si no, se cifra sin pinning de CA.
    ca_candidatos = [
        (entorno.get("TIDB_SSL_CA") or "").strip(),
        str(RAIZ_BACKEND / "certs" / "isrgrootx1.pem"),
    ]
    ca = next((ruta for ruta in ca_candidatos if ruta and Path(ruta).exists()), None)
    tls = (
        f"ssl_ca={quote_plus(ca)}&ssl_verify_cert=true"
        if ca
        else "ssl=true"
    )
    return (
        f"mysql+pymysql://{usuario}:{quote_plus(clave)}@{host}:{puerto}/{nombre}"
        f"?charset=utf8mb4&{tls}"
    )


# Se fija ANTES de importar `app`: `Config` lee DATABASE_URL al importarse.
_url_resuelta = resolver_database_url()
if _url_resuelta:
    os.environ["DATABASE_URL"] = _url_resuelta

from app import create_app, db  # noqa: E402
from app.models.indice_economico import IndiceEconomico  # noqa: E402
from app.services import ajuste_service  # noqa: E402


def _parsear_argumentos(argv=None) -> argparse.Namespace:
    """Define la CLI: límite de meses, serie, año a resumir y semilla."""
    parser = argparse.ArgumentParser(
        description="Sincroniza y verifica los índices IPC en la base conectada.",
    )
    parser.add_argument(
        "--limite-meses",
        type=int,
        default=24,
        help="Ventana de meses a sincronizar (1..120; 24 por defecto cubre el año en curso).",
    )
    parser.add_argument(
        "--serie-id",
        default=None,
        help="ID de la serie de Datos Argentina (por defecto, SERIE_IPC_ID o la oficial).",
    )
    parser.add_argument(
        "--anio",
        type=int,
        default=date.today().year,
        help="Año a resumir en la verificación final (por defecto, el actual).",
    )
    parser.add_argument(
        "--semilla",
        action="store_true",
        help="Si la fuente externa falla, carga el respaldo local IPC_SEMILLA.",
    )
    return parser.parse_args(argv)


def _describir_destino() -> str:
    """Describe el destino de la conexión sin exponer usuario ni contraseña."""
    from flask import current_app
    from sqlalchemy.engine import make_url

    crudo = current_app.config.get("SQLALCHEMY_DATABASE_URI", "")
    try:
        url = make_url(crudo)
        query = dict(url.query)
        tls = "si" if (query.get("ssl") or query.get("ssl_ca")) else "no"
        # Sin credenciales: solo driver, host, puerto, base y modo TLS.
        return (
            f"{url.drivername}://***@{url.host or '-'}:{url.port or '-'}/{url.database or '-'}"
            f" | tls={tls}"
        )
    except Exception:
        return "(URL de conexión no interpretable)"


def _resumen_anio(anio: int) -> list[IndiceEconomico]:
    """Índices IPC del año pedido, ordenados por período ascendente."""
    return (
        IndiceEconomico.query.filter_by(tipo="IPC")
        .filter(
            IndiceEconomico.periodo >= date(anio, 1, 1),
            IndiceEconomico.periodo <= date(anio, 12, 31),
        )
        .order_by(IndiceEconomico.periodo.asc())
        .all()
    )


def _imprimir_tabla(anio: int, filas: list[IndiceEconomico]) -> None:
    """Muestra en consola el resumen de los índices del año y el total global."""
    print("=" * 58)
    print(f"Índices IPC {anio} en la base de datos")
    print("=" * 58)
    if not filas:
        print(f"(sin registros para {anio})")
    for indice in filas:
        publicacion = indice.fecha_publicacion or "-"
        print(f"{indice.periodo.isoformat()}   {float(indice.valor_mensual):>8.4f} %   pub: {publicacion}")
    print("-" * 58)
    print(f"Total {anio}: {len(filas)} mes(es)")
    print(f"Total serie IPC (histórica): {len(ajuste_service.listar_indices(tipo='IPC'))}")
    print("=" * 58)


def main(argv=None) -> int:
    """Sincroniza el IPC y verifica la persistencia del año configurado."""
    args = _parsear_argumentos(argv)
    if args.limite_meses < 1 or args.limite_meses > ajuste_service.LIMITE_MESES_MAXIMO:
        print(
            f"[ERROR] --limite-meses debe estar entre 1 y {ajuste_service.LIMITE_MESES_MAXIMO}."
        )
        return 2

    app = create_app()
    with app.app_context():
        print(f"Destino         : {_describir_destino()}")
        print(f"Serie           : {args.serie_id or ajuste_service.serie_ipc_configurada()}")
        print(f"Ventana         : últimos {args.limite_meses} meses")

        resultado = None
        try:
            resultado = ajuste_service.sincronizar_ipc_datos_argentina(
                serie_id=args.serie_id,
                limite_meses=args.limite_meses,
            )
            print(f"Sincronización  : OK -> {resultado}")
        except ajuste_service.ErrorSincronizacion as exc:
            print(f"[AVISO] Fuente externa no disponible ({exc.codigo_http}): {exc}")
            print(f"        detalle: {exc.detalle}")
            if not args.semilla:
                print("        Reintentá luego o usá --semilla para el respaldo local.")
                return 1
        except ValueError as exc:
            print(f"[ERROR] La fuente devolvió un formato inesperado: {exc}")
            if not args.semilla:
                return 1

        if resultado is None:
            resultado = ajuste_service.cargar_ipc_semilla()
            print(f"Respaldo local  : {resultado}")

        # Relee desde la base para verificar la persistencia real (commit).
        db.session.expire_all()
        filas = _resumen_anio(args.anio)
        _imprimir_tabla(args.anio, filas)
        return 0 if filas else 1


if __name__ == "__main__":
    sys.exit(main())
