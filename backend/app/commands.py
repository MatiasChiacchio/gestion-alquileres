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
