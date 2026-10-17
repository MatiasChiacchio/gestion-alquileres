"""Script de un solo uso: restablece la clave del usuario administrador 'cliente'.

Ejecutar desde backend/ con el intérprete dedicado del venv:

    .\\venv\\Scripts\\python.exe reset_clave_cliente.py

Reutiliza el servicio de dominio `auth_service.restablecer_clave`, que aplica
`werkzeug.security.generate_password_hash`, escribe en `usuarios.password_hash`
e incrementa `token_version` (revoca JWT y tokens de recupero previos).
"""
import os
import sys

# No tocar el esquema: este script solo lee un usuario y actualiza su hash.
# Evita create_all + saneamientos + seeder del bootstrap de la app.
os.environ.setdefault("RENTASIMPLE_SKIP_BOOTSTRAP", "1")

from werkzeug.security import check_password_hash  # noqa: E402

from app import create_app, db  # noqa: E402
from app.models.usuario import Usuario  # noqa: E402
from app.services import auth_service  # noqa: E402

USUARIO_OBJETIVO = "cliente"
CLAVE_TEMPORAL = "Cliente2026!"


def main() -> int:
    app = create_app()
    with app.app_context():
        usuario = Usuario.query.filter_by(username=USUARIO_OBJETIVO).first()
        if usuario is None:
            print(f"[ERROR] No existe un usuario con username='{USUARIO_OBJETIVO}'.")
            return 1

        print(f"Usuario          : {usuario.username!r} (id={usuario.id})")
        print(f"cuenta_id        : {usuario.cuenta_id}")
        print(f"rol / activo     : {usuario.rol} / {usuario.activo}")
        version_previa = usuario.token_version or 1

        # Escritura efectiva: hash + commit + incremento de token_version.
        auth_service.restablecer_clave(usuario, CLAVE_TEMPORAL)

        # Relee desde la base para verificar la persistencia real.
        db.session.expire_all()
        verificado = Usuario.query.filter_by(username=USUARIO_OBJETIVO).first()
        ok_hash = check_password_hash(verificado.password_hash, CLAVE_TEMPORAL)

        try:
            auth_service.autenticar_usuario(USUARIO_OBJETIVO, CLAVE_TEMPORAL)
            ok_login = True
        except ValueError as exc:
            ok_login = False
            print(f"[AVISO] autenticar_usuario fallo: {exc}")

        if not (ok_hash and ok_login):
            print("[ERROR] La verificacion del hash persistido no fue satisfactoria.")
            return 1

        print("--------------------------------------------------")
        print("Columna modificada : usuarios.password_hash")
        print(f"token_version      : {version_previa} -> {verificado.token_version}")
        print("Verificacion       : check_password_hash OK | login OK")
        print("--------------------------------------------------")
        print(f"CONTRASENA TEMPORAL A ENTREGAR AL CLIENTE: {CLAVE_TEMPORAL}")
        return 0


if __name__ == "__main__":
    sys.exit(main())
