"""Rutas REST para Pagos.

Delega toda la persistencia a pago_service; prohibido usar
db/session en esta capa. Serializa con .to_dict().
"""
from flask import Blueprint, current_app, g, jsonify, request, send_file, url_for

from app.extensions import limiter
from app.services import auth_service, email_service, pago_service, pdf_service
from app.utils.auth import jwt_required, obtener_usuario_autenticado, roles_required
from app.utils.errores import codigo_http_para_error
from app.utils.validaciones import leer_paginacion_query

pago_bp = Blueprint("pagos", __name__, url_prefix="/api/pagos")


def _codigo_error(exc: ValueError) -> int:
    """404 si no existe, 409 ante conflicto/inmutabilidad, 400 el resto."""
    codigo = codigo_http_para_error(exc, default=0)
    if codigo:
        return codigo
    texto = str(exc).lower()
    if any(
        marca in texto
        for marca in ("anulado", "conciliado", "no activo")
    ):
        return 409
    return 400


def _es_verdadero_query(valor: str | None) -> bool:
    """Interpreta flags booleanos de query string."""
    return str(valor or "").strip().lower() in ("1", "true", "si", "sí", "yes")


def _cuerpo_json():
    """Retorna el cuerpo JSON o None si es ausente/inválido."""
    datos = request.get_json(silent=True)
    return datos if isinstance(datos, dict) else None


@pago_bp.route("/", methods=["GET"])
@jwt_required
def listar_pagos():
    """Lista pagos de la cuenta con filtros ?contrato_id=, ?periodo= (YYYY-MM)
    o ?mes= (1-12) combinado con ?anio= (YYYY), más ?concepto= (ALQUILER o
    DEPOSITO). Si se envía periodo, tiene prioridad sobre mes/anio."""
    contrato_id = request.args.get("contrato_id")
    if contrato_id is not None and contrato_id != "":
        try:
            contrato_id = int(contrato_id)
        except (TypeError, ValueError):
            return jsonify({"error": "El parámetro 'contrato_id' debe ser un entero."}), 400
    else:
        contrato_id = None
    periodo = request.args.get("periodo") or None
    if periodo is None:
        mes = request.args.get("mes")
        anio = request.args.get("anio")
        if mes is not None or anio is not None:
            try:
                mes_entero = int(mes)
                anio_entero = int(anio)
            except (TypeError, ValueError):
                return jsonify({"error": "Los parámetros 'mes' (1-12) y 'anio' (YYYY) deben ser enteros."}), 400
            if not 1 <= mes_entero <= 12 or not 2000 <= anio_entero <= 2100:
                return jsonify({"error": "Los parámetros 'mes' (1-12) y 'anio' (2000-2100) están fuera de rango."}), 400
            periodo = f"{anio_entero:04d}-{mes_entero:02d}"
    try:
        pag = leer_paginacion_query(request.args)
        resultado = pago_service.listar_pagos(
            contrato_id=contrato_id,
            periodo=periodo,
            cuenta_id=getattr(g, "cuenta_id", None),
            concepto=request.args.get("concepto") or None,
            incluir_anulados=_es_verdadero_query(request.args.get("incluir_anulados")),
            pagina=pag[0] if pag else None,
            por_pagina=pag[1] if pag else None,
        )
        if pag:
            return jsonify(
                {
                    "data": [p.to_dict() for p in resultado["items"]],
                    "meta": resultado["meta"],
                }
            ), 200
        return jsonify({"data": [p.to_dict() for p in resultado]}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/<int:pago_id>", methods=["GET"])
@jwt_required
def obtener_pago(pago_id: int):
    """Retorna el detalle de un pago de la cuenta (404 si es ajeno)."""
    try:
        pago = pago_service.obtener_pago_por_id(
            pago_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        return jsonify({"data": pago.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/", methods=["POST"])
@jwt_required
def registrar_pago():
    """Registra un pago de la cuenta asociado a un contrato activo.

    Acepta `incluir_mora` booleano opcional (default True): en False el
    interés punitorio se bonifica (0) aunque haya días de atraso.
    Acepta `monto_total` opcional en lugar de `monto` para indicar el
    importe bruto a cobrar: el servicio descuenta el recargo por mora
    recalculado y aplica el resto a capital (el total persistido es
    exactamente el indicado).
    Con `concepto="DEPOSITO"` registra un cobro de garantía (sin mora
    ni día de corte; el período se deriva del mes de la fecha de pago).
    Anti-duplicados: el header opcional `X-Idempotency-Key` convierte un
    reintento idéntico en replay (responde 200 con el pago existente);
    sin header, el duplicado responde 409.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    clave = (request.headers.get("X-Idempotency-Key") or "").strip() or None
    try:
        pago = pago_service.registrar_pago(
            contrato_id=datos.get("contrato_id"),
            monto=datos.get("monto"),
            fecha_pago=datos.get("fecha_pago"),
            periodo=datos.get("periodo"),
            medio_pago=datos.get("medio_pago"),
            incluir_mora=datos.get("incluir_mora", True),
            monto_total=datos.get("monto_total"),
            cuenta_id=getattr(g, "cuenta_id", None),
            concepto=datos.get("concepto"),
            clave_idempotencia=clave,
            usuario_id=getattr(g, "usuario_id", None),
        )
        codigo_http = 200 if getattr(pago, "_es_replay", False) else 201
        return jsonify({"data": pago.to_dict()}), codigo_http
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/recordatorio/<int:contrato_id>", methods=["POST"])
@jwt_required
def enviar_recordatorio(contrato_id: int):
    """Envía por email el recordatorio de vencimiento del período de la cuenta.

    Acepta {"periodo": "YYYY-MM"} opcional en el cuerpo (default: mes
    corriente). No persiste ni altera saldos; solo lectura + envío de correo.
    """
    datos = _cuerpo_json() or {}
    try:
        email = email_service.enviar_recordatorio_vencimiento(
            contrato_id,
            datos.get("periodo"),
            cuenta_id=getattr(g, "cuenta_id", None),
        )
        return jsonify({"success": True, "message": f"Recordatorio enviado a {email}"}), 200
    except ValueError as exc:
        return jsonify({"success": False, "error": str(exc)}), _codigo_error(exc)
    except RuntimeError as exc:
        return jsonify({"success": False, "error": str(exc)}), 502


@pago_bp.route("/<int:pago_id>/recibo-token", methods=["GET"])
@jwt_required
def generar_enlace_recibo(pago_id: int):
    """Emite el token firmado y la URL pública del recibo de la cuenta.

    La URL es absoluta (respeta X-Forwarded-Proto tras el proxy de Render) y
    solo expone ese comprobante: no otorga acceso al resto de la API.
    """
    try:
        pago_service.obtener_pago_por_id(
            pago_id, cuenta_id=getattr(g, "cuenta_id", None)
        )
        token = auth_service.generar_token_recibo(pago_id)
        ruta = url_for("pagos.descargar_recibo", pago_id=pago_id)
        backend_url = (current_app.config.get("BACKEND_URL") or "").strip().rstrip("/")
        if backend_url:
            url = f"{backend_url}{ruta}?token={token}"
        else:
            esquema = (
                (request.headers.get("X-Forwarded-Proto") or request.scheme or "https")
                .split(",")[0]
                .strip()
                or "https"
            )
            url = f"{esquema}://{request.host}{ruta}?token={token}"
        return jsonify({"data": {"token": token, "url": url}}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/<int:pago_id>/recibo", methods=["GET"])
@limiter.limit("30 per minute")
def descargar_recibo(pago_id: int):
    """Retorna el recibo PDF del pago para previsualización inline.

    Doble vía de acceso: sesión interna (header Authorization, usada por el
    botón Ver/Descargar del sistema y filtrada por cuenta) o enlace
    compartido con token firmado de un solo propósito (?token=, emitido por
    GET /<id>/recibo-token y sin requerir sesión). Sin credenciales → 401;
    token válido de otro pago → 403; pago inexistente/anulado → 404 (la
    anulación revoca el enlace). En la vía pública el DNI del locatario se
    enmascara y la respuesta no se cachea.
    """
    usuario, _ = obtener_usuario_autenticado()
    if usuario is None:
        token = (request.args.get("token") or "").strip()
        pago_autorizado = auth_service.verificar_token_recibo(token)
        if pago_autorizado is None:
            return jsonify({"error": "Falta el token de autenticación."}), 401
        if int(pago_autorizado) != int(pago_id):
            return jsonify({"error": "El enlace no corresponde a este recibo."}), 403
    else:
        cuenta_sesion = getattr(usuario, "cuenta_id", None)
    try:
        if usuario is None:
            pago = pago_service.obtener_pago_por_id(pago_id)
        else:
            pago = pago_service.obtener_pago_por_id(pago_id, cuenta_id=cuenta_sesion)
        # Enlace público (sin sesión): el DNI del locatario se enmascara.
        buffer = pdf_service.generar_recibo_pdf_bytes(
            pago, enmascarar_dni=(usuario is None)
        )
        respuesta = send_file(
            buffer,
            mimetype="application/pdf",
            as_attachment=False,
            download_name=f"Recibo-Pago-{pago.id}.pdf",
            max_age=0,
        )
        respuesta.headers["Cache-Control"] = "no-store, private"
        return respuesta
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/<int:pago_id>", methods=["PUT"])
@jwt_required
@roles_required("ADMIN")
def actualizar_pago(pago_id: int):
    """Actualiza solo `medio_pago` de un pago vigente manual (solo ADMIN).

    Monto, fecha, período y mora son inmutables por integridad contable;
    intentar cambiarlos responde 409.
    """
    datos = _cuerpo_json()
    if datos is None:
        return jsonify({"error": "Cuerpo JSON inválido o ausente."}), 400
    try:
        pago = pago_service.actualizar_pago(
            pago_id,
            datos,
            cuenta_id=getattr(g, "cuenta_id", None),
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify({"data": pago.to_dict()}), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)


@pago_bp.route("/<int:pago_id>", methods=["DELETE"])
@pago_bp.route("/<int:pago_id>/anular", methods=["POST"])
@jwt_required
@roles_required("ADMIN")
def eliminar_pago(pago_id: int):
    """Anula lógicamente un pago de la cuenta (conserva trazabilidad y revoca recibo)."""
    datos = _cuerpo_json() or {}
    motivo = datos.get("motivo") if "motivo" in datos else datos.get("motivo_anulacion")
    try:
        pago = pago_service.eliminar_pago(
            pago_id,
            cuenta_id=getattr(g, "cuenta_id", None),
            motivo=motivo,
            usuario_id=getattr(g, "usuario_id", None),
        )
        return jsonify(
            {
                "data": {
                    "id": pago_id,
                    "eliminado": True,
                    "anulado": True,
                    "pago": pago.to_dict(),
                }
            }
        ), 200
    except ValueError as exc:
        return jsonify({"error": str(exc)}), _codigo_error(exc)
