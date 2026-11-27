"""Rutas REST para Contratos.

Delega toda la persistencia a contrato_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from datetime import datetime

from flask import Blueprint, Response, g, jsonify, request, send_from_directory

from app.services import ajuste_service, contrato_service, pago_service
from app.utils.auth import jwt_required, roles_required
from app.utils.errores import codigo_http_para_error
from app.utils.validaciones import leer_paginacion_query

contrato_bp = Blueprint("contratos", __name__, url_prefix="/api/contratos")


def _codigo_error(exc: ValueError) -> int:
    """404 si el recurso no existe, 409 ante duplicado/conflicto, 422 regla de negocio."""
    return codigo_http_para_error(exc)


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


def _entero_query(nombre: str):
    """Lee un query param entero opcional; lanza ValueError si es inválido."""
    valor = request.args.get(nombre)
    if valor is None or valor == "":
        return None
    try:
        return int(valor)
    except (TypeError, ValueError):
        raise ValueError(f"El parámetro '{nombre}' debe ser un entero.")


@contrato_bp.route("/", methods=["GET"])
@jwt_required
def listar_contratos():
    """Lista contratos de la cuenta con filtros y paginación opcional (?page=&per_page=)."""
    try:
        pag = leer_paginacion_query(request.args)
        resultado = contrato_service.listar_contratos(
            estado=request.args.get("estado") or None,
            propiedad_id=_entero_query("propiedad_id"),
            inquilino_id=_entero_query("inquilino_id"),
            cuenta_id=getattr(g, "cuenta_id", None),
            pagina=pag[0] if pag else None,
            por_pagina=pag[1] if pag else None,
        )
        if pag:
            return jsonify(
                {
                    "data": [c.to_dict() for c in resultado["items"]],
                    "meta": resultado["meta"],
                }
            ), 200
        return jsonify({"data": [c.to_dict() for c in resultado]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>", methods=["GET"])
@jwt_required
def obtener_contrato(contrato_id: int):
    """Retorna el detalle de un contrato de la cuenta (404 si es ajeno)."""
    try:
        contrato = contrato_service.obtener_contrato_por_id(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/", methods=["POST"])
@jwt_required
def crear_contrato():
    """Crea un contrato de la cuenta (propiedad pasa a 'alquilada')."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        contrato = contrato_service.crear_contrato(
            propiedad_id=datos.get("propiedad_id"),
            inquilino_id=datos.get("inquilino_id"),
            fecha_inicio=datos.get("fecha_inicio"),
            fecha_fin=datos.get("fecha_fin"),
            monto_mensual=datos.get("monto_mensual"),
            dia_pago=datos.get("dia_pago"),
            porcentaje_mora_diaria=datos.get("porcentaje_mora_diaria"),
            cuenta_id=getattr(g, "cuenta_id", None),
            deposito_monto=datos.get("deposito_monto"),
            tipo_ajuste=datos.get("tipo_ajuste"),
            frecuencia_ajuste_meses=datos.get("frecuencia_ajuste_meses"),
            fecha_ultimo_ajuste=datos.get("fecha_ultimo_ajuste"),
        )
        return jsonify({"data": contrato.to_dict()}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/procesar-vencimientos", methods=["POST"])
@jwt_required
def procesar_vencimientos():
    """Disparo manual: notifica vencimientos a 30 días de la cuenta.

    Retorna métricas {encontrados, enviados, errores} más la lista
    de ids notificados ("notificados"). Nunca 500 por SMTP: los fallos
    de envío se loguean y se cuentan en "errores".
    """
    datos = _cuerpo_json() or {}
    try:
        metricas = contrato_service.procesar_vencimientos_contratos(
            dias_anticipacion=datos.get("dias", 30),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": metricas}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/periodo/<periodo>/estado-saldo", methods=["GET"])
@jwt_required
def estado_saldo_periodo(contrato_id: int, periodo: str):
    """Retorna total pactado, total abonado, saldo y estado del período (RF05).

    El total pactado es canon + expensas (proporcional si es el mes de
    alta). Acepta ?fecha=YYYY-MM-DD opcional para liquidar a una fecha
    dada (default: hoy). La mora se calcula sobre el saldo de capital
    pendiente y el JSON incluye el desglose: monto_original,
    total_pagado, saldo_capital_pendiente, dias_retraso, mora_calculada,
    total_a_pagar, más monto_canon, monto_expensas y monto_total_sugerido.
    """
    fecha = request.args.get("fecha")
    if fecha is not None and fecha.strip() == "":
        fecha = None
    if fecha is not None:
        try:
            datetime.strptime(fecha.strip(), "%Y-%m-%d")
        except ValueError:
            return jsonify({"error": "El parámetro 'fecha' debe tener formato YYYY-MM-DD."}), 400
    try:
        estado = pago_service.obtener_estado_saldo(
            contrato_id,
            periodo,
            cuenta_id=getattr(g, "cuenta_id", None),
            fecha_liquidacion=fecha,
        )
        return jsonify({"data": estado}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/depositos-pendientes", methods=["GET"])
@jwt_required
def depositos_pendientes_liquidacion():
    """Contratos no activos con depósito en custodia sin liquidar.

    Alimenta el Dashboard (badge, tarjeta de alertas y total en
    custodia). Campos: contrato_id, estado_contrato, propiedad,
    inquilino, fecha_fin, deposito_monto, total_cobrado y
    deposito_estado, más resumen cantidad/total_en_custodia.
    """
    resultado = pago_service.obtener_depositos_pendientes_liquidacion(
        cuenta_id=getattr(g, "cuenta_id", None)
    )
    return jsonify({"data": resultado}), 200


@contrato_bp.route("/<int:contrato_id>/deposito", methods=["GET"])
@jwt_required
def estado_deposito(contrato_id: int):
    """Retorna monto, estado, cobrado y saldo del depósito en garantía.

    Contratos sin depósito responden neutral (exigible False) sin
    romper listados ni cálculos de alquiler.
    """
    try:
        estado = pago_service.obtener_estado_deposito(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": estado}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/deposito/cobros", methods=["POST"])
@jwt_required
def cobrar_deposito(contrato_id: int):
    """Registra un cobro del depósito en garantía (sin mora ni día de corte).

    Cuerpo: {"monto", "fecha_pago": "YYYY-MM-DD", "medio_pago"}.
    Emite comprobante por el canal habitual de recibos del pago creado.
    El header opcional `X-Idempotency-Key` convierte un reintento
    idéntico en replay (200 con el pago existente); sin header, el
    duplicado responde 409.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    clave = (request.headers.get("X-Idempotency-Key") or "").strip() or None
    try:
        pago = pago_service.registrar_cobro_deposito(
            contrato_id,
            datos.get("monto"),
            datos.get("fecha_pago"),
            datos.get("medio_pago"),
            cuenta_id=getattr(g, "cuenta_id", None),
            clave_idempotencia=clave,
        )
        codigo_http = 200 if getattr(pago, "_es_replay", False) else 201
        return jsonify({"data": pago.to_dict()}), codigo_http
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/deposito", methods=["PUT"])
@jwt_required
def actualizar_deposito(contrato_id: int):
    """Liquida el depósito: DEVUELTO, RETENIDO o LIQUIDADO_PARCIAL."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        contrato = pago_service.actualizar_estado_deposito(
            contrato_id,
            datos.get("deposito_estado"),
            cuenta_id=getattr(g, "cuenta_id", None),
            monto_devuelto=datos.get("monto_devuelto"),
            monto_retenido=datos.get("monto_retenido"),
            motivo=datos.get("motivo")
            if "motivo" in datos
            else datos.get("motivo_liquidacion"),
            fecha_liquidacion=datos.get("fecha_liquidacion"),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/adjunto", methods=["POST"])
@jwt_required
def subir_adjunto(contrato_id: int):
    """Guarda la copia digitalizada del contrato físico firmado.

    multipart/form-data con campo 'archivo' (.pdf/.png/.jpg/.jpeg/.webp,
    máx. 10 MB). Con nube configurada sube a Cloudinary y persiste la
    URL segura; si no, guarda en disco local. Nombre único en disco o
    public_id único en la nube; reemplazar retira el previo.
    Retorna la entidad actualizada.
    """
    subida = request.files.get("archivo")
    try:
        contrato = contrato_service.guardar_adjunto_contrato(
            contrato_id,
            archivo_stream=subida,
            filename=subida.filename if subida else None,
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/adjunto", methods=["GET"])
@jwt_required
def descargar_adjunto(contrato_id: int):
    """Sirve el adjunto inline para previsualizar en el navegador.

    Remoto (URL de Cloudinary): se proxea tras el JWT para que el
    frontend lo consuma como blob con su Content-Type. Local: se sirve
    desde el disco. 404 si no hay registro o falta el archivo local.
    """
    try:
        resuelto = contrato_service.resolver_adjunto_contrato(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        if resuelto["tipo"] == "remoto":
            contenido, tipo = contrato_service.descargar_adjunto_remoto(
                resuelto["url"], contrato_id
            )
            return Response(
                contenido,
                mimetype=tipo,
                headers={"Content-Disposition": f'inline; filename="{resuelto["nombre"]}"'},
            )
        return send_from_directory(
            resuelto["directorio"],
            resuelto["nombre"],
            as_attachment=False,
            mimetype=contrato_service.tipo_mime_adjunto(resuelto["nombre"]),
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/finalizar", methods=["POST"])
@jwt_required
def finalizar_contrato(contrato_id: int):
    """Finaliza un contrato activo de la cuenta y libera la propiedad."""
    try:
        contrato = contrato_service.finalizar_contrato(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/rescindir", methods=["POST"])
@jwt_required
def rescindir_contrato(contrato_id: int):
    """Rescinde un contrato activo de la cuenta, registra fecha/motivo y libera.

    Cuerpo JSON opcional: {"fecha_rescision": "YYYY-MM-DD" (hoy por defecto),
    "motivo_rescision": "texto libre opcional hasta 255 caracteres"}.
    """
    datos = _cuerpo_json() or {}
    try:
        contrato = contrato_service.rescindir_contrato(
            contrato_id,
            fecha_rescision=datos.get("fecha_rescision"),
            motivo_rescision=datos.get("motivo_rescision"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/estado", methods=["PUT"])
@jwt_required
def actualizar_estado_contrato(contrato_id: int):
    """Cambia activo -> finalizado/rescindido y libera la propiedad (atómico).

    Para rescisión acepta además "fecha_rescision" (hoy por defecto) y
    "motivo_rescision" (opcional, hasta 255 caracteres).
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    estado = datos.get("estado")
    if estado not in ("finalizado", "rescindido"):
        return jsonify({"error": "Estado inválido. Permitidos: finalizado, rescindido."}), 400
    try:
        contrato = contrato_service.actualizar_estado_contrato(
            contrato_id,
            estado,
            fecha_rescision=datos.get("fecha_rescision"),
            motivo_rescision=datos.get("motivo_rescision"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/renovar", methods=["POST"])
@jwt_required
def renovar_contrato(contrato_id: int):
    """Finaliza el contrato activo de la cuenta y crea su renovación."""
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        resultado = contrato_service.renovar_contrato(
            contrato_id,
            fecha_inicio=datos.get("fecha_inicio"),
            fecha_fin=datos.get("fecha_fin"),
            monto_mensual=datos.get("monto_mensual"),
            dia_pago=datos.get("dia_pago"),
            porcentaje_mora_diaria=datos.get("porcentaje_mora_diaria"),
            cuenta_id=getattr(g, "cuenta_id", None),
            transferir_deposito=datos.get("transferir_deposito", False),
            deposito_monto=datos.get("deposito_monto"),
            tipo_ajuste=datos.get("tipo_ajuste"),
            frecuencia_ajuste_meses=datos.get("frecuencia_ajuste_meses"),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({
            "data": {
                "anterior": resultado["anterior"].to_dict(),
                "nuevo": resultado["nuevo"].to_dict(),
            }
        }), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/ajustes", methods=["GET"])
@jwt_required
def listar_ajustes_contrato(contrato_id: int):
    """Historial cronológico de ajustes IPC aplicados al contrato."""
    try:
        ajustes = ajuste_service.listar_ajustes_contrato(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": [a.to_dict() for a in ajustes]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/simular-ajuste", methods=["GET"])
@jwt_required
def simular_ajuste(contrato_id: int):
    """Simula el ajuste trimestral por IPC del canon locativo (solo lectura).

    Retorna el período evaluado (3 meses), la inflación acumulada compuesta,
    el canon anterior, el nuevo canon sugerido y las expensas sin modificar.
    Con ?fecha=YYYY-MM-DD se simula a una fecha dada (default: hoy). Si
    faltan índices oficiales responde con estado 'pendiente_datos' y el
    aviso de espera (HTTP 200: no es un error, es espera de publicación).
    """
    fecha = request.args.get("fecha")
    if fecha is not None and fecha.strip() == "":
        fecha = None
    if fecha is not None:
        try:
            datetime.strptime(fecha.strip(), "%Y-%m-%d")
        except ValueError:
            return jsonify({"error": "El parámetro 'fecha' debe tener formato YYYY-MM-DD."}), 400
    try:
        simulacion = ajuste_service.calcular_ajuste_contrato(
            contrato_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            fecha_referencia=fecha,
        )
        return jsonify({"data": simulacion}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>/aplicar-ajuste", methods=["POST"])
@jwt_required
def aplicar_ajuste(contrato_id: int):
    """Aplica la actualización trimestral confirmada al canon locativo.

    Cuerpo JSON opcional: {"nuevo_monto"} (default: el sugerido por la
    simulación; si se envía debe coincidir con el cálculo). Actualiza solo
    el canon base y la fecha del último ajuste: las expensas no se tocan.
    422 si el trimestre no está cumplido o faltan índices oficiales.
    """
    datos = _cuerpo_json() or {}
    try:
        contrato = ajuste_service.aplicar_ajuste_contrato(
            contrato_id,
            nuevo_monto=datos.get("nuevo_monto"),
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": contrato.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@contrato_bp.route("/<int:contrato_id>", methods=["DELETE"])
@jwt_required
@roles_required("ADMIN")
def eliminar_contrato(contrato_id: int):
    """Elimina un contrato no activo sin pagos de la cuenta; 409 si tiene pagos o está activo."""
    try:
        contrato_service.eliminar_contrato(
            contrato_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": {"id": contrato_id, "eliminado": True}}), 200
    except ValueError as exc:
        mensaje = str(exc)
        if "no se puede eliminar" in mensaje.lower():
            return jsonify({"error": mensaje}), 409
        return jsonify({"error": mensaje}), _codigo_error(exc)
