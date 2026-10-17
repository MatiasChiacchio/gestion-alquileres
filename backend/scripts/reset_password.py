# -*- coding: utf-8 -*-
"""Herramienta CLI: restablece la contraseña de un usuario del sistema.

Uso (desde `backend/` con el intérprete dedicado del venv):

    .\\venv\\Scripts\\python.exe scripts\\reset_password.py --username cliente
    .\\venv\\Scripts\\python.exe scripts\\reset_password.py --username cliente --password "NuevaClave123"

Sin ``--password`` la clave se solicita de forma interactiva con
``getpass`` (sin eco y sin quedar en el historial del shell). No hay
valores sensibles por defecto en el código.

Delega en ``auth_service.restablecer_clave``: aplica
``werkzeug.security.generate_password_hash``, persiste en
``usuarios.password_hash`` e incrementa ``token_version`` (revoca los JWT
y los tokens de recuperación vigentes del usuario).
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

# No tocar el esquema: el script solo lee un usuario y actualiza su hash.
# Evita create_all + saneamientos + seeder del bootstrap de la app.
os.environ.setdefault("RENTASIMPLE_SKIP_BOOTSTRAP", "1")

# Permite importar el paquete `app` al ejecutar el script desde backend/.
RAIZ_BACKEND = Path(__file__).resolve().parents[1]
if str(RAIZ_BACKEND) not in sys.path:
    sys.path.insert(0, str(RAIZ_BACKEND))

from werkzeug.security import check_password_hash  # noqa: E402

from app import create_app, db  # noqa: E402
from app.models.usuario import Usuario  # noqa: E402
from app.services import auth_service  # noqa: E402


def _parsear_argumentos(argv=None) -> argparse.Namespace:
    """Define los argumentos de la CLI: --username (obligatorio) y --password."""
    parser = argparse.ArgumentParser(
        description="Restablece la contraseña de un usuario de RentaSimple.",
    )
    parser.add_argument(
        "--username",
        required=True,
        help="Nombre de usuario (username) a restablecer.",
    )
    parser.add_argument(
        "--password",
        default=None,
        help=(
            "Nueva contraseña. Si se omite, se solicita de forma interactiva "
            "con getpass (recomendado para no dejarla en el historial)."
        ),
    )
    return parser.parse_args(argv)


def _resolver_password(argumento: str | None) -> str:
    """Obtiene la nueva clave por argumento o por prompt sin eco."""
    clave = argumento if argumento else getpass.getpass("Nueva contraseña: ")
    if not clave:
        raise SystemExit("[ERROR] La contraseña no puede estar vacía.")
    return clave


def main(argv=None) -> int:
    """Ejecuta el reseteo y verifica la persistencia del hash."""
    args = _parsear_argumentos(argv)
    usuario_objetivo = (args.username or "").strip()
    nueva_clave = _resolver_password(args.password)

    app = create_app()
    with app.app_context():
        usuario = Usuario.query.filter_by(username=usuario_objetivo).first()
        if usuario is None:
            print(f"[ERROR] No existe un usuario con username={usuario_objetivo!r}.")
            return 1

        print(f"Usuario          : {usuario.username!r} (id={usuario.id})")
        print(f"cuenta_id        : {usuario.cuenta_id}")
        print(f"rol / activo     : {usuario.rol} / {usuario.activo}")
        version_previa = usuario.token_version or 1

        # Escritura efectiva: hash + commit + incremento de token_version.
        auth_service.restablecer_clave(usuario, nueva_clave)

        # Relee desde la base para verificar la persistencia real.
        db.session.expire_all()
        verificado = Usuario.query.filter_by(username=usuario_objetivo).first()
        if not check_password_hash(verificado.password_hash, nueva_clave):
            print("[ERROR] La verificación del hash persistido no fue satisfactoria.")
            return 1

        print("--------------------------------------------------")
        print("Columna modificada : usuarios.password_hash")
        print(f"token_version      : {version_previa} -> {verificado.token_version}")
        print("Verificación       : hash persistido OK")
        print("Sesiones previas   : revocadas (token_version incrementado)")
        print("--------------------------------------------------")
        return 0


if __name__ == "__main__":
    sys.exit(main())
