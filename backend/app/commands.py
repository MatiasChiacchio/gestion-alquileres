"""Comandos CLI de Flask: onboarding de tenants, cron y poblado demo."""
import click


def registrar_comandos(app) -> None:
    """Registra los comandos personalizados en la app Flask."""

    @app.cli.command("procesar-vencimientos-contratos")
    @click.option(
        "--dias",
        default=30,
        show_default=True,
        type=click.IntRange(min=1),
        help="Anticipación en días para avisar vencimientos.",
    )
    @click.option(
        "--fallar-con-errores",
        is_flag=True,
        default=False,
        show_default=True,
        help="Finaliza con código de error si hubo envíos fallidos.",
    )
    def procesar_vencimientos(dias: int, fallar_con_errores: bool):
        """Notifica por email los contratos que vencen dentro del plazo."""
        from app.services import contrato_service

        try:
            metricas = contrato_service.procesar_vencimientos_contratos(
                dias_anticipacion=dias
            )
        except ValueError as exc:
            raise click.ClickException(str(exc))
        click.echo(
            f"Vencimientos procesados: encontrados={metricas['encontrados']} "
            f"enviados={metricas['enviados']} errores={metricas['errores']}"
        )
        if fallar_con_errores and metricas["errores"] > 0:
            raise click.ClickException(
                f"Fallaron {metricas['errores']} envío(s) de aviso de vencimiento."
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
        prompt=True,
        hide_input=True,
        help="Contraseña inicial del administrador (mínimo 12 caracteres).",
    )
    def crear_propietario(nombre: str, email: str, password: str):
        """Crea una cuenta de propietario con su usuario administrador."""
        from app.services import cuenta_service

        nombre_limpio = (nombre or "").strip()
        correo_limpio = (email or "").strip()
        if not nombre_limpio or not correo_limpio or not password:
            raise click.ClickException("Se requieren nombre, email y password no vacíos.")
        try:
            cuenta, _usuario = cuenta_service.crear_cuenta_con_admin(
                nombre=nombre_limpio,
                email=correo_limpio,
                nombre_admin=nombre_limpio,
                username=correo_limpio,
                password=password,
            )
        except ValueError as exc:
            raise click.ClickException(str(exc))
        click.echo(
            f"Propietario '{nombre_limpio}' creado con éxito. "
            f"Cuenta id={cuenta.id}, admin={correo_limpio}."
        )

    @app.cli.command("crear-cuenta")
    @click.option(
        "--nombre",
        required=True,
        help="Nombre de la organización/inmobiliaria (ej. 'Inmobiliaria Norte').",
    )
    @click.option(
        "--email",
        required=True,
        help="Email del usuario administrador inicial del cliente.",
    )
    @click.option(
        "--nombre-admin",
        required=True,
        help="Nombre completo del administrador (ej. 'Juan Pérez').",
    )
    @click.option(
        "--username",
        required=True,
        help="Nombre de usuario para el login.",
    )
    @click.option(
        "--password",
        prompt=True,
        hide_input=True,
        help="Contraseña inicial del administrador (mínimo 12 caracteres).",
    )
    def crear_cuenta(
        nombre: str, email: str, nombre_admin: str, username: str, password: str
    ):
        """Crea un tenant nuevo con su ADMIN inicial (onboarding de clientes).

        La cuenta nace limpia, lista para operar; ante cualquier fallo no se
        persiste nada (sin cuentas huérfanas sin admin).

        Ejemplo:\n
        \b
            flask crear-cuenta --nombre "Inmobiliaria Norte" \\
                --email admin@norte.com --nombre-admin "Juan Pérez" \\
                --username juan.norte --password "clave-segura-123"
        """
        from app.services import cuenta_service

        try:
            cuenta, usuario = cuenta_service.crear_cuenta_con_admin(
                nombre=nombre,
                email=email,
                nombre_admin=nombre_admin,
                username=username,
                password=password,
            )
        except ValueError as exc:
            raise click.ClickException(str(exc))
        click.echo(
            f"Cuenta '{cuenta.nombre}' creada con éxito. "
            f"Cuenta id={cuenta.id}, admin={usuario.email} (username={usuario.username})."
        )

    @app.cli.command("cargar-ipc-semilla")
    def cargar_ipc_semilla():
        """Carga el respaldo local con las últimas variaciones oficiales del IPC.

        Respaldo cuando Datos Argentina no responde (400/500/caída):
        permite calcular ajustes trimestrales sin el servidor estatal.
        Idempotente: re-ejecutarlo pisa los mismos meses sin duplicar.
        """
        from app.services import ajuste_service

        resultado = ajuste_service.cargar_ipc_semilla()
        click.echo(
            f"IPC semilla cargado: cargados={resultado['cargados']} "
            f"desde={resultado['desde']} hasta={resultado['hasta']}"
        )

    @app.cli.command("eliminar-cuenta")
    @click.option(
        "--id",
        "cuenta_id",
        required=True,
        type=int,
        help="ID de la cuenta a eliminar.",
    )
    @click.option(
        "--force",
        is_flag=True,
        default=False,
        show_default=True,
        help="Elimina sin pedir confirmación interactiva.",
    )
    def eliminar_cuenta(cuenta_id: int, force: bool):
        """Elimina una cuenta (tenant) y todos sus datos asociados."""
        from app.services import cuenta_service

        try:
            cuenta = cuenta_service.obtener_cuenta(cuenta_id)
        except ValueError as exc:
            raise click.ClickException(str(exc))
        # Se capturan antes del borrado: tras el commit la instancia queda
        # desvinculada y sus atributos ya no son legibles.
        identificador = cuenta.id
        nombre = cuenta.nombre
        if not force:
            click.confirm(
                f"¿Eliminar la cuenta id={identificador} ('{nombre}') "
                "y TODOS sus datos? Esta acción no se puede deshacer.",
                abort=True,
            )
        try:
            cuenta_service.eliminar_cuenta(identificador)
        except ValueError as exc:
            raise click.ClickException(str(exc))
        click.echo(f"Cuenta id={identificador} ('{nombre}') eliminada con éxito.")

    @app.cli.command("poblar-demo")
    @click.option(
        "--cuenta-id",
        "cuenta_id",
        default=None,
        type=int,
        help="ID del tenant (cuenta) donde se crea la demo.",
    )
    @click.option(
        "--cuenta",
        "cuenta_nombre",
        default=None,
        help="Nombre del tenant (ej. 'Inmobiliaria Demo'). Acepta coincidencia parcial.",
    )
    @click.option(
        "--email",
        "email_usuario",
        default=None,
        help="Email de un usuario existente: la demo se crea en su cuenta.",
    )
    @click.option(
        "--yes",
        is_flag=True,
        default=False,
        show_default=True,
        help="Puebla sin pedir confirmación interactiva.",
    )
    def poblar_demo(
        cuenta_id: int | None,
        cuenta_nombre: str | None,
        email_usuario: str | None,
        yes: bool,
    ):
        """Puebla datos demo acotados a un único tenant (idempotente).

        Todo lo creado (propietario, propiedades, inquilinos, contratos y
        pagos) se persiste con el mismo cuenta_id y jamás toca otras
        cuentas. No borra nada: reutiliza lo existente ante re-ejecución.

        Ejemplos:\n
        \b
            flask poblar-demo --email admin@demo.example --yes
            flask poblar-demo --cuenta-id 1 --yes
            flask poblar-demo --cuenta "Inmobiliaria Demo" --yes
        """
        from app.services import demo_service

        try:
            cuenta = demo_service.resolver_cuenta_demo(
                cuenta_id=cuenta_id,
                cuenta_nombre=cuenta_nombre,
                email_usuario=email_usuario,
            )
        except ValueError as exc:
            raise click.ClickException(str(exc))
        identificador = cuenta.id
        nombre = cuenta.nombre
        if not yes:
            click.confirm(
                f"¿Poblar datos demo en la cuenta id={identificador} ('{nombre}')? "
                "No se borra ningún dato existente.",
                abort=True,
            )
        try:
            resumen = demo_service.poblar_datos_demo(identificador)
        except ValueError as exc:
            raise click.ClickException(str(exc))
        click.echo(
            f"Demo poblada en cuenta id={identificador} ('{nombre}'): "
            f"propietarios={resumen['propietarios']} "
            f"propiedades={resumen['propiedades']} "
            f"inquilinos={resumen['inquilinos']} "
            f"contratos={resumen['contratos']} pagos={resumen['pagos']}."
        )
