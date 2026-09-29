"""Comandos CLI de Flask para tareas programadas (cron)."""
import click


def registrar_comandos(app) -> None:
    """Registra los comandos personalizados en la app Flask."""

    @app.cli.command("procesar-vencimientos-contratos")
    @click.option(
        "--dias",
        default=30,
        show_default=True,
        type=int,
        help="Anticipación en días para avisar vencimientos.",
    )
    def procesar_vencimientos(dias: int):
        """Notifica por email los contratos que vencen dentro del plazo."""
        from app.services import contrato_service

        metricas = contrato_service.procesar_vencimientos_contratos(
            dias_anticipacion=dias
        )
        click.echo(
            f"Vencimientos procesados: encontrados={metricas['encontrados']} "
            f"enviados={metricas['enviados']} errores={metricas['errores']}"
        )

    @app.cli.command("crear-propietario")
    @click.option(
        "--nombre",
        required=True,
        help="Nombre del propietario (nombre de la cuenta).",
    )
    @click.option(
        "--email",
        required=True,
        help="Correo del usuario administrador inicial.",
    )
    @click.option(
        "--password",
        required=True,
        help="Contraseña inicial del administrador.",
    )
    def crear_propietario(nombre: str, email: str, password: str):
        """Crea una cuenta de propietario con su usuario administrador."""
        from app import db
        from app.models.cuenta import Cuenta
        from app.services import auth_service

        nombre_limpio = (nombre or "").strip()
        correo_limpio = (email or "").strip()
        if not nombre_limpio or not correo_limpio or not password:
            raise click.ClickException("Se requieren nombre, email y password no vacíos.")
        cuenta = Cuenta(nombre=nombre_limpio, activo=True)
        db.session.add(cuenta)
        db.session.flush()
        try:
            auth_service.registrar_usuario(
                username=correo_limpio,
                password=password,
                nombre=nombre_limpio,
                email=correo_limpio,
                rol="ADMIN",
                cuenta_id=cuenta.id,
            )
        except ValueError as exc:
            db.session.rollback()
            raise click.ClickException(str(exc))
        click.echo(
            f"Propietario '{nombre_limpio}' creado con éxito. "
            f"Cuenta id={cuenta.id}, admin={correo_limpio}."
        )
