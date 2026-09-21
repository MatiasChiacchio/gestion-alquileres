"""Saneamiento durable del AUTO_INCREMENT en TiDB (gestion-alquileres).

Causa raíz: TiDB reserva los AUTO_INCREMENT en lotes de 30000 por nodo
(AUTO_ID_CACHE=30000). Cada lote nuevo salta +30000 aunque la tabla tenga 3
filas: de ahí inquilinos [1,2,30001], contratos [1,30001,30002] y pagos
[1,2,30001,60001]. En TiDB el rebase hacia abajo (ALTER ... AUTO_INCREMENT) se
ignora y el cambio a AUTO_ID_CACHE=1 vía ALTER está prohibido incluso en
tablas nuevas: la única vía es recrear la tabla con la cláusula en el CREATE.

Lo que hace (por tabla, en orden padres -> hijas):
  1. CREATE TABLE <t>_nueva con la misma definición + AUTO_ID_CACHE = 1.
  2. Copia exacta fila por fila con ids explícitos (las FK quedan intactas).
  3. Verifica conteo y rango; luego swap atómico RENAME (<t> -> respaldo,
     <t>_nueva -> <t>). Las FK por nombre siguen resolviendo a <t> (la nueva).
  4. Verificación global (conteos + 0 huérfanos). Los respaldos se conservan
     hasta que el operador los elimine explícitamente.

No renumera ningún id: los comprobantes ya emitidos (#30001, #60001, ...)
conservan sus números. Los huecos históricos son inofensivos.

Uso (ventana de mantenimiento, con backup previo via mysqldump):
  backend\\venv\\Scripts\\python.exe backend\\saneamiento_auto_id_cache.py            # solo diagnostica
  backend\\venv\\Scripts\\python.exe backend\\saneamiento_auto_id_cache.py --aplicar  # ejecuta el swap
  backend\\venv\\Scripts\\python.exe backend\\saneamiento_auto_id_cache.py --eliminar-respaldos

Requiere las credenciales de backend/.env (DATABASE_URL). Idempotente: las
tablas que ya tienen AUTO_ID_CACHE = 1 se omiten.
"""

import os
import re
import sys

TABLAS = ["usuarios", "propiedades", "inquilinos", "contratos", "pagos"]


def conectar():
    import pymysql
    from dotenv import load_dotenv

    raiz_backend = os.path.dirname(os.path.abspath(__file__))
    load_dotenv(os.path.join(raiz_backend, ".env"))
    url = os.getenv("DATABASE_URL", "")
    if not url:
        raise SystemExit("Sin DATABASE_URL en backend/.env")
    rest = url.split("://", 1)[1]
    cred, hostdb = rest.split("@", 1)
    usuario, clave = (cred.split(":", 1) + [""])[:2]
    hostport, base = hostdb.split("/", 1)
    host, puerto = (hostport.split(":", 1) + ["3306"])[:2]
    return pymysql.connect(
        host=host, port=int(puerto), user=usuario, password=clave,
        database=base.split("?")[0],
    )


def existe_tabla(cur, tabla: str) -> bool:
    cur.execute(
        "SELECT COUNT(*) FROM information_schema.TABLES "
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s",
        (tabla,),
    )
    return cur.fetchone()[0] > 0


def tiene_cache_uno(cur, tabla: str) -> bool:
    # TiDB lo normaliza como comentario versionado: /*T![auto_id_cache] AUTO_ID_CACHE=1 */
    cur.execute(f"SHOW CREATE TABLE `{tabla}`")
    return "AUTO_ID_CACHE=1" in cur.fetchone()[1]


def columnas(cur, tabla: str) -> list:
    cur.execute(
        "SELECT COLUMN_NAME FROM information_schema.COLUMNS "
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s "
        "ORDER BY ORDINAL_POSITION",
        (tabla,),
    )
    return [fila[0] for fila in cur.fetchall()]


def resumen(cur, tabla: str) -> tuple:
    cur.execute(f"SELECT COUNT(*), COALESCE(MIN(id), 0), COALESCE(MAX(id), 0) FROM `{tabla}`")
    return cur.fetchone()


def ddl_nueva(cur, tabla: str) -> str:
    cur.execute(f"SHOW CREATE TABLE `{tabla}`")
    ddl = cur.fetchone()[1]
    nueva = f"{tabla}_nueva"
    ddl, n = re.subn(f"CREATE TABLE `{tabla}`", f"CREATE TABLE `{nueva}`", ddl, count=1)
    assert n == 1, f"No se pudo renombrar la definición de {tabla}"
    ddl, n = re.subn(r" AUTO_INCREMENT=\d+", "", ddl, count=1)
    assert n == 1, f"No se encontró AUTO_INCREMENT en {tabla}"
    ddl, n = re.subn("ENGINE=", "AUTO_ID_CACHE = 1 ENGINE=", ddl, count=1)
    assert n == 1, f"No se pudo inyectar AUTO_ID_CACHE en {tabla}"
    return ddl


def diagnosticar(cn) -> None:
    with cn.cursor() as cur:
        cur.execute("SELECT VERSION()")
        print("Motor:", cur.fetchone()[0])
        cur.execute("SELECT @@auto_increment_increment, @@auto_increment_offset")
        print("increment/offset:", cur.fetchone())
        for tabla in TABLAS:
            filas, minimo, maximo = resumen(cur, tabla)
            cur.execute(f"SHOW CREATE TABLE `{tabla}`")
            ddl = cur.fetchone()[1]
            base = re.search(r"AUTO_INCREMENT=(\d+)", ddl)
            cache_uno = tiene_cache_uno(cur, tabla)
            print(f"{tabla}: filas={filas} min={minimo} max={maximo} "
                  f"proximo={base.group(1) if base else '?'} cache1={cache_uno}")


def aplicar(cn) -> None:
    with cn.cursor() as cur:
        for tabla in TABLAS:
            if tiene_cache_uno(cur, tabla):
                print(f"{tabla}: ya tiene AUTO_ID_CACHE = 1, se omite.")
                continue
            nueva, respaldo = f"{tabla}_nueva", f"{tabla}_respaldo"
            if existe_tabla(cur, nueva) or existe_tabla(cur, respaldo):
                raise SystemExit(
                    f"{tabla}: existe {nueva} o {respaldo} de una corrida previa. "
                    "Resolver manualmente antes de continuar."
                )
            antes = resumen(cur, tabla)
            cols = ", ".join(f"`{c}`" for c in columnas(cur, tabla))
            cur.execute("SET FOREIGN_KEY_CHECKS = 0")
            try:
                cur.execute(ddl_nueva(cur, tabla))
                cur.execute(f"INSERT INTO `{nueva}` ({cols}) SELECT {cols} FROM `{tabla}`")
                despues = resumen(cur, nueva)
                if antes != despues:
                    raise RuntimeError(f"La copia de {tabla} difiere: {antes} vs {despues}")
                cur.execute(f"RENAME TABLE `{tabla}` TO `{respaldo}`, `{nueva}` TO `{tabla}`")
            finally:
                cur.execute("SET FOREIGN_KEY_CHECKS = 1")
            print(f"{tabla}: swap ok (filas={antes[0]}, rango {antes[1]}-{antes[2]}). "
                  f"Respaldo en {respaldo}.")
        verificar(cn)
        print("Listo. Si todo está en orden, eliminar respaldos con --eliminar-respaldos.")


def verificar(cn) -> None:
    with cn.cursor() as cur:
        for tabla in TABLAS:
            filas, minimo, maximo = resumen(cur, tabla)
            print(f"{tabla}: filas={filas} min={minimo} max={maximo} "
                  f"cache1={tiene_cache_uno(cur, tabla)}")
        for mala in fks_a_respaldos(cur):
            print(f"AVISO: FK viva {mala} aún apunta a un respaldo.")
        cur.execute("SELECT COUNT(*) FROM pagos p LEFT JOIN contratos c ON c.id = p.contrato_id "
                    "WHERE c.id IS NULL")
        huerfanos_pagos = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM contratos c LEFT JOIN inquilinos i ON i.id = c.inquilino_id "
                    "WHERE i.id IS NULL")
        huerfanos_inq = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM contratos c LEFT JOIN propiedades p ON p.id = c.propiedad_id "
                    "WHERE p.id IS NULL")
        huerfanos_prop = cur.fetchone()[0]
        print(f"Huérfanos: pagos={huerfanos_pagos} contratos_sin_inquilino={huerfanos_inq} "
              f"contratos_sin_propiedad={huerfanos_prop}")
        if huerfanos_pagos or huerfanos_inq or huerfanos_prop:
            raise SystemExit("Integridad comprometida: revisar respaldos *_respaldo.")


def fks_a_respaldos(cur) -> list:
    """FKs de tablas vivas que apuntan a un *_respaldo.

    El RENAME arrastra las referencias hacia la tabla renombrada: tras el swap
    las FK vivas apuntan a los respaldos (mismos datos, pero bloquean su DROP).
    Retorna [(tabla, constraint, columnas, tabla_viva, ref_columnas)].
    """
    cur.execute(
        "SELECT TABLE_NAME, CONSTRAINT_NAME, "
        "GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION), "
        "REFERENCED_TABLE_NAME, "
        "GROUP_CONCAT(REFERENCED_COLUMN_NAME ORDER BY ORDINAL_POSITION) "
        "FROM information_schema.KEY_COLUMN_USAGE "
        "WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME LIKE '%\\_respaldo' "
        "AND TABLE_NAME NOT LIKE '%\\_respaldo' AND TABLE_NAME NOT LIKE '%\\_nueva' "
        "GROUP BY TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME"
    )
    return cur.fetchall()


def repuntar_fks(cn) -> None:
    """Reapunta a las tablas vivas las FK que el RENAME dejó en respaldos."""
    with cn.cursor() as cur:
        pendientes = fks_a_respaldos(cur)
        for tabla, restriccion, cols, ref_respaldo, ref_cols in pendientes:
            viva = ref_respaldo[: -len("_respaldo")]
            if viva not in TABLAS:
                raise SystemExit(f"FK {tabla}.{restriccion} apunta a {ref_respaldo}: caso no cubierto.")
            cols_q = ", ".join(f"`{c.strip()}`" for c in cols.split(","))
            ref_q = ", ".join(f"`{c.strip()}`" for c in ref_cols.split(","))
            cur.execute(f"ALTER TABLE `{tabla}` DROP FOREIGN KEY `{restriccion}`")
            cur.execute(f"ALTER TABLE `{tabla}` ADD CONSTRAINT `{restriccion}` "
                        f"FOREIGN KEY ({cols_q}) REFERENCES `{viva}` ({ref_q})")
            print(f"{tabla}.{restriccion}: ahora referencia a {viva}.")
        if fks_a_respaldos(cur):
            raise SystemExit("Siguen existiendo FKs hacia respaldos.")


def eliminar_respaldos(cn) -> None:
    with cn.cursor() as cur:
        for tabla in TABLAS:
            if not tiene_cache_uno(cur, tabla):
                raise SystemExit(f"{tabla} aún no migrada: no se eliminan respaldos.")
    repuntar_fks(cn)
    with cn.cursor() as cur:
        verificar(cn)
        # Los respaldos se referencian entre sí: orden hijas -> padres y sin
        # chequeos (las tablas vivas ya quedaron consistentes arriba).
        cur.execute("SET FOREIGN_KEY_CHECKS = 0")
        try:
            for tabla in reversed(TABLAS):
                respaldo = f"{tabla}_respaldo"
                if existe_tabla(cur, respaldo):
                    cur.execute(f"DROP TABLE `{respaldo}`")
                    print(f"{respaldo}: eliminada.")
                else:
                    print(f"{respaldo}: no existe, nada que hacer.")
        finally:
            cur.execute("SET FOREIGN_KEY_CHECKS = 1")


if __name__ == "__main__":
    conexion = conectar()
    try:
        if "--eliminar-respaldos" in sys.argv:
            eliminar_respaldos(conexion)
        elif "--aplicar" in sys.argv:
            aplicar(conexion)
        else:
            diagnosticar(conexion)
            print("Modo diagnóstico (sin cambios). Usar --aplicar para migrar.")
    finally:
        conexion.close()
