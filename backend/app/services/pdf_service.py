"""Servicio de generación de recibos PDF para pagos.

Construye el documento en memoria con reportlab a partir de la
instancia del modelo Pago (con relaciones contrato/inquilino/propiedad).
"""
import hashlib
import hmac
import io
import re
from datetime import date, datetime
from decimal import Decimal
from xml.sax.saxutils import escape as escapar_xml

from flask import current_app, has_app_context
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib import colors
from sqlalchemy import func, or_

from app import db
from app.models.pago import Pago
from app.utils.fechas import hoy_local
from app.utils.formato import formatear_direccion_completa

_MESES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

_MEDIOS_LEGIBLES = {
    "efectivo": "Efectivo",
    "transferencia": "Transferencia",
    "deposito": "Depósito",
    "mercadopago": "Mercado Pago",
}

_PATRON_PERIODO = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


def _periodo_legible(periodo) -> str:
    """Convierte YYYY-MM a 'Mes Año' (ej. 2026-09 -> Septiembre 2026)."""
    coincidencia = _PATRON_PERIODO.match(str(periodo or "").strip())
    if not coincidencia:
        return str(periodo or "-")
    return f"{_MESES[int(coincidencia.group(2)) - 1]} {coincidencia.group(1)}"


def _fecha_legible(fecha) -> str:
    """Formatea una fecha a DD/MM/YYYY aceptando date o cadena."""
    if isinstance(fecha, (date, datetime)):
        return fecha.strftime("%d/%m/%Y")
    partes = str(fecha or "").split("-")
    if len(partes) == 3 and all(partes):
        return f"{partes[2]}/{partes[1]}/{partes[0]}"
    return str(fecha or "-")


def _formato_moneda(valor) -> str:
    """Formatea un Decimal como $X.XXX,XX sin usar float."""
    try:
        texto = f"{Decimal(str(valor)):,.2f}"
    except Exception:
        return "$0,00"
    return "$" + texto.replace(",", "X").replace(".", ",").replace("X", ".")


def _texto_plano(valor, reemplazo="-") -> str:
    """Escapa markup para Paragraph de reportlab.

    Neutraliza etiquetas inyectadas desde datos (<img>, <b>, <a>) para que se
    impriman como texto literal sin leer archivos ni alterar el documento.
    """
    texto = str(valor) if valor is not None and str(valor).strip() else reemplazo
    return escapar_xml(texto)


def _enmascarar_dni(valor) -> str:
    """Enmascara un DNI/CUIT dejando visibles solo los últimos 3 dígitos.

    Se aplica en el recibo público (enlace compartido) para minimizar la
    exposición de datos personales. Acepta valores con puntos o guiones.
    """
    texto = str(valor or "").strip()
    digitos = re.sub(r"\D", "", texto)
    if len(digitos) <= 3:
        return "***"
    return f"**.***.{digitos[-3:]}"


def _desglose_recibo(pago, contrato) -> tuple:
    """Obtiene (canon, expensas, total) desde snapshot o cálculo de vigencia."""
    if getattr(pago, "total_pactado_snapshot", None) is not None:
        canon = Decimal(str(getattr(pago, "canon_pactado_snapshot", None) or 0))
        expensas_periodo = Decimal(str(getattr(pago, "expensas_snapshot", None) or 0))
        total_pactado = Decimal(str(pago.total_pactado_snapshot))
        return canon, expensas_periodo, total_pactado
    from app.services import pago_service

    desglose = pago_service._desglose_pactado_periodo(
        contrato, pago.periodo, usar_snapshot_vigente=False
    )
    return desglose["monto_canon"], desglose["monto_expensas"], desglose["total"]


def generar_recibo_pdf_bytes(pago, enmascarar_dni: bool = False) -> io.BytesIO:
    """Genera el recibo del pago en PDF y retorna el buffer al inicio.

    Con ``enmascarar_dni=True`` (recibo público por enlace compartido) el DNI
    del locatario se muestra parcialmente; la vista interna autenticada
    conserva el dato completo.
    """
    contrato = getattr(pago, "contrato", None)
    inquilino = getattr(contrato, "inquilino", None) if contrato else None
    propiedad = getattr(contrato, "propiedad", None) if contrato else None
    cuenta = getattr(pago, "cuenta", None) or (getattr(contrato, "cuenta", None) if contrato else None)

    nombre_administracion = _texto_plano(
        getattr(cuenta, "nombre", None), "Administración de Alquileres"
    )
    nombre_locatario = _texto_plano(
        f"{inquilino.nombre} {inquilino.apellido}" if inquilino else "-"
    )
    dni_valor = getattr(inquilino, "dni", None)
    dni = _texto_plano(_enmascarar_dni(dni_valor) if enmascarar_dni else dni_valor)
    direccion_str = formatear_direccion_completa(propiedad) if propiedad else None
    direccion = _texto_plano(direccion_str)
    tipo = _texto_plano(getattr(propiedad, "tipo", None), "Sin categoría")
    medio = _texto_plano(_MEDIOS_LEGIBLES.get(pago.medio_pago, str(pago.medio_pago or "-")))

    # Acumulado del período hasta esta transacción (RF05: bases sin interés).
    # Los cobros de depósito llevan comprobante propio de garantía, con
    # acumulado solo de DEPOSITO y sin mora ni canon locativo.
    concepto_pago = str(getattr(pago, "concepto", None) or "ALQUILER").upper()
    if concepto_pago == "DEPOSITO":
        pactado = Decimal(str(getattr(contrato, "deposito_monto", 0) or 0))
        total_acumulado = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
        if getattr(pago, "contrato_id", None) and getattr(pago, "id", None):
            suma = (
                db.session.query(func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0))
                .filter(
                    Pago.contrato_id == pago.contrato_id,
                    Pago.concepto == "DEPOSITO",
                    Pago.id <= pago.id,
                    or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
                )
                .scalar()
            )
            total_acumulado = Decimal(str(suma or 0))
        saldo_restante = pactado - total_acumulado
        if saldo_restante < Decimal("0.00"):
            saldo_restante = Decimal("0.00")
        base_comprobante = Decimal(str(pago.monto or 0))
        if base_comprobante < Decimal("0.00"):
            base_comprobante = Decimal("0.00")
        dias_retraso = 0
        interes_mora = Decimal("0.00")
        titulo_recibo = "RECIBO DE DEPÓSITO EN GARANTÍA"
        concepto = "Concepto: Depósito en garantía"
        linea_pactado = f"Depósito pactado: {_formato_moneda(pactado)}"
        leyenda = (
            "Recibimos la suma antes indicada en concepto de depósito en "
            "garantía del contrato descripto."
        )
        linea_saldo = (
            "Depósito saldado"
            if saldo_restante <= Decimal("0.00")
            else f"Saldo restante del depósito: {_formato_moneda(saldo_restante)}"
        )
        estado_comprobante = "Cobro de depósito en garantía"
    else:
        canon, expensas_periodo, pactado_total = _desglose_recibo(pago, contrato)
        total_acumulado = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
        if getattr(pago, "contrato_id", None) and pago.periodo and getattr(pago, "id", None):
            suma = (
                db.session.query(func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0))
                .filter(
                    Pago.contrato_id == pago.contrato_id,
                    Pago.periodo == pago.periodo,
                    Pago.id <= pago.id,
                    or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)),
                    or_(Pago.estado == "VIGENTE", Pago.estado.is_(None)),
                )
                .scalar()
            )
            total_acumulado = Decimal(str(suma or 0))
        saldo_restante = pactado_total - total_acumulado
        if saldo_restante < Decimal("0.00"):
            saldo_restante = Decimal("0.00")
        periodo_txt = _texto_plano(_periodo_legible(pago.periodo))
        dias_retraso = int(getattr(pago, "dias_retraso", 0) or 0)
        interes_mora = Decimal(str(getattr(pago, "interes_mora", 0) or 0))
        base_comprobante = Decimal(str(pago.monto or 0)) - interes_mora
        if base_comprobante < Decimal("0.00"):
            base_comprobante = Decimal("0.00")
        titulo_recibo = "RECIBO DE PAGO DE ALQUILER"
        if pactado_total > Decimal("0.00") and total_acumulado >= pactado_total:
            concepto = f"Concepto: Cancelación total de canon locativo - Período {periodo_txt}"
            leyenda = (
                "Recibimos la suma antes indicada en concepto de "
                "cancelación total del período descripto."
            )
            estado_comprobante = "Cancelación total del período"
        else:
            concepto = (
                f"Concepto: Pago a cuenta de canon locativo - Período {periodo_txt} "
                f"(Saldo remanente: {_formato_moneda(saldo_restante)})"
            )
            leyenda = (
                "Recibimos la suma antes indicada como pago parcial; "
                "resta cancelar el saldo remanente del período descripto."
            )
            estado_comprobante = "Pago a cuenta del período"
        if expensas_periodo > Decimal("0.00"):
            linea_pactado = (
                f"Canon locativo del período: {_formato_moneda(canon)} · "
                f"Expensas: {_formato_moneda(expensas_periodo)} · "
                f"Total pactado: {_formato_moneda(pactado_total)}"
            )
        else:
            linea_pactado = f"Canon locativo del período: {_formato_moneda(canon)}"
        linea_saldo = (
            "Período saldado"
            if saldo_restante <= Decimal("0.00")
            else f"Saldo restante del período: {_formato_moneda(saldo_restante)}"
        )
    clave_firma = ""
    if has_app_context():
        clave_firma = str(current_app.config.get("SECRET_KEY") or "")
    base_validacion = (
        f"{pago.id}|{getattr(pago, 'cuenta_id', '')}|"
        f"{pago.monto}|{pago.fecha_pago}|{pago.periodo}"
    )
    if clave_firma:
        firma_hex = (
            hmac.new(
                clave_firma.encode("utf-8"),
                base_validacion.encode("utf-8"),
                hashlib.sha256,
            )
            .hexdigest()[:8]
            .upper()
        )
    else:
        firma_hex = hashlib.sha256(base_validacion.encode("utf-8")).hexdigest()[:8].upper()
    numero_visible = getattr(pago, "numero", None) or pago.id
    codigo_validacion = f"REC-{str(pago.id).zfill(6)}-{firma_hex}"

    buffer = io.BytesIO()
    documento = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=f"Recibo de pago {numero_visible}",
    )

    estilos = getSampleStyleSheet()
    titulo = ParagraphStyle("TituloRecibo", parent=estilos["Title"], fontSize=18, alignment=1)
    centrado = ParagraphStyle("CentradoRecibo", parent=estilos["Normal"], fontSize=11, alignment=1)
    normal = ParagraphStyle("NormalRecibo", parent=estilos["Normal"], fontSize=10, leading=14)
    importe = ParagraphStyle("ImporteRecibo", parent=estilos["Normal"], fontSize=16, leading=20)
    pie = ParagraphStyle("PieRecibo", parent=estilos["Normal"], fontSize=9, leading=12, textColor="#6b7280")

    # Desglose contable del comprobante: pactado, base imputada, mora
    # (cobrada o bonificada) y saldo. Sin interés cobrado y sin atraso no
    # se agregan renglones de mora; el depósito nunca lleva mora.
    if interes_mora > Decimal("0.00"):
        desglose_mora = [
            Paragraph(f"Días de atraso: {dias_retraso}", normal),
            Paragraph(f"Recargo por mora aplicado: {_formato_moneda(interes_mora)}", normal),
        ]
    elif dias_retraso > 0:
        desglose_mora = [
            Paragraph(f"Días de atraso: {dias_retraso}", normal),
            Paragraph("Mora / intereses: Bonificada ($0,00)", normal),
        ]
    else:
        desglose_mora = []

    # Discriminación canon vs expensas cuando corresponde (ALQUILER con
    # expensas > 0): renglones separados para que el inquilino vea el
    # desglose pactado del período.
    desglose_expensas = []
    if concepto_pago != "DEPOSITO":
        try:
            expensas_pdf = expensas_periodo
            canon_pdf = canon
            total_pdf = pactado_total
        except NameError:
            expensas_pdf = Decimal("0.00")
            canon_pdf = None
            total_pdf = None
        if expensas_pdf > Decimal("0.00"):
            desglose_expensas = [
                Paragraph(f"Canon del período: {_formato_moneda(canon_pdf)}", normal),
                Paragraph(f"Expensas del período: {_formato_moneda(expensas_pdf)}", normal),
                Paragraph(f"Total pactado (canon + expensas): {_formato_moneda(total_pdf)}", normal),
            ]

    elementos = [
        Paragraph(titulo_recibo, titulo),
        Spacer(1, 4 * mm),
        Paragraph(f"N° REC-{str(numero_visible).zfill(6)}", centrado),
        Paragraph(f"Fecha de emisión: {_fecha_legible(pago.fecha_pago)}", centrado),
        Spacer(1, 6 * mm),
        Paragraph("<b>Datos de las partes</b>", normal),
        Paragraph(f"Locador / Administración: {nombre_administracion}", normal),
        Paragraph(f"Locatario (Inquilino): {nombre_locatario} - DNI: {dni}", normal),
        Paragraph(f"Inmueble arrendado: {direccion} ({tipo})", normal),
        Spacer(1, 5 * mm),
        Paragraph("<b>Detalle del cobro</b>", normal),
        Paragraph(concepto, normal),
        Paragraph(linea_pactado, normal),
        *desglose_expensas,
        Paragraph(f"Base imputada en este comprobante: {_formato_moneda(base_comprobante)}", normal),
        *desglose_mora,
        Paragraph(f"Medio de pago acreditado: {medio}", normal),
        Spacer(1, 3 * mm),
        Paragraph(f"<b>Total cobrado: {_formato_moneda(pago.monto)}</b>", importe),
        Spacer(1, 2 * mm),
        Paragraph(leyenda, normal),
        Paragraph(linea_saldo, normal),
        Spacer(1, 8 * mm),
        Paragraph(f"Estado del comprobante: {estado_comprobante}", normal),
        Paragraph(f"Código de validación: {codigo_validacion}", normal),
        Spacer(1, 8 * mm),
        Paragraph("Comprobante emitido por RentaSimple", pie),
    ]

    documento.build(elementos)
    buffer.seek(0)
    return buffer


def generar_pdf_rendicion_propietario(resumen: dict) -> io.BytesIO:
    """Genera la Liquidación Mensual de Recaudación en PDF (buffer al inicio).

    Recibe el dict de `propietario_service.obtener_resumen_mensual_propietario`
    (montos ya en float de borde) y lo vuelca a tablas con formato moneda
    AR ($X.XXX,XX) sin operar en float internamente más que para formateo.
    """
    propietario = resumen.get("propietario") or {}
    totales = resumen.get("totales") or {}
    periodo = str(resumen.get("periodo") or "-")
    cobros = resumen.get("cobros") or []
    pendiente = resumen.get("canon_pendiente") or {}
    detalle_pendiente = pendiente.get("detalle") or []
    emision = hoy_local().strftime("%d/%m/%Y")

    buffer = io.BytesIO()
    documento = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=18 * mm,
        bottomMargin=20 * mm,
        title=f"Liquidación {periodo} - {propietario.get('nombre_completo') or ''}",
    )

    estilos = getSampleStyleSheet()
    marca = ParagraphStyle("MarcaRendicion", parent=estilos["Title"], fontSize=20, alignment=1)
    titulo = ParagraphStyle("TituloRendicion", parent=estilos["Title"], fontSize=14, alignment=1)
    centrado = ParagraphStyle("CentradoRendicion", parent=estilos["Normal"], fontSize=10, alignment=1)
    normal = ParagraphStyle("NormalRendicion", parent=estilos["Normal"], fontSize=9, leading=13)
    celda = ParagraphStyle("CeldaRendicion", parent=estilos["Normal"], fontSize=7, leading=9)
    celda_cab = ParagraphStyle("CeldaCabRendicion", parent=estilos["Normal"], fontSize=7, leading=9, textColor="#ffffff")
    seccion = ParagraphStyle("SeccionRendicion", parent=estilos["Heading2"], fontSize=11, leading=14)

    def _parrafo(valor, estilo=celda, reemplazo="-"):
        return Paragraph(_texto_plano(valor, reemplazo), estilo)

    estilo_tabla = TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#065f46")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTSIZE", (0, 0), (-1, 0), 7),
        ("FONTSIZE", (0, 1), (-1, -1), 7),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f1f5f9")]),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ])

    elementos = [
        Paragraph("RentaSimple", marca),
        Paragraph("Liquidación Mensual de Recaudación", titulo),
        Spacer(1, 2 * mm),
        Paragraph(
            f"Período: {_texto_plano(_periodo_legible(periodo))} ({_texto_plano(periodo)})"
            f" &nbsp;&nbsp;|&nbsp;&nbsp; Fecha de emisión: {emision}",
            centrado,
        ),
        Spacer(1, 5 * mm),
        Paragraph("<b>Datos del Propietario</b>", seccion),
        Paragraph(f"Nombre: {_texto_plano(propietario.get('nombre_completo'))}", normal),
        Paragraph(
            f"DNI/CUIT: {_texto_plano(propietario.get('dni_cuit'))}"
            f" &nbsp;&nbsp;|&nbsp;&nbsp; Email: {_texto_plano(propietario.get('email'))}",
            normal,
        ),
        Paragraph(
            f"Teléfono: {_texto_plano(propietario.get('telefono'))}"
            f" &nbsp;&nbsp;|&nbsp;&nbsp; CBU/Alias: {_texto_plano(propietario.get('cbu_alias'))}",
            normal,
        ),
        Spacer(1, 5 * mm),
        Paragraph("<b>Totales del período</b>", seccion),
    ]

    tabla_totales = Table([
        ["Total Recaudado", "Base Neta", "Intereses por Mora", "Cánones Pendientes"],
        [
            _formato_moneda(totales.get("total_recaudado") or 0),
            _formato_moneda(totales.get("total_base") or 0),
            _formato_moneda(totales.get("total_mora") or 0),
            _formato_moneda(pendiente.get("total_pendiente") or 0),
        ],
    ], colWidths=[42 * mm, 42 * mm, 42 * mm, 42 * mm])
    tabla_totales.setStyle(estilo_tabla)
    lineas_resumen_totales = [
        tabla_totales,
        Paragraph(
            f"Cantidad de cobros: {int(totales.get('cantidad_cobros') or 0)}"
            f" &nbsp;&nbsp;|&nbsp;&nbsp; Propiedades: {int(totales.get('cantidad_propiedades') or 0)}"
            f" &nbsp;&nbsp;|&nbsp;&nbsp; Contratos: {int(totales.get('cantidad_contratos') or 0)}",
            normal,
        ),
    ]
    if Decimal(str(totales.get("depositos_en_custodia") or 0)) > Decimal("0.00"):
        lineas_resumen_totales.append(
            Paragraph(
                f"Recaudación rendible (alquiler + mora): "
                f"{_formato_moneda(totales.get('total_rendible') or 0)}"
                f" &nbsp;&nbsp;|&nbsp;&nbsp; Depósitos en custodia: "
                f"{_formato_moneda(totales.get('depositos_en_custodia') or 0)}",
                normal,
            )
        )
    elementos += [
        *lineas_resumen_totales,
        Spacer(1, 5 * mm),
        Paragraph("<b>Cobros Efectivizados</b>", seccion),
    ]

    if cobros:
        filas_cobros = [[
            _parrafo("Fecha", celda_cab), _parrafo("Inmueble", celda_cab),
            _parrafo("Inquilino", celda_cab), _parrafo("Concepto", celda_cab),
            _parrafo("Medio", celda_cab), _parrafo("Base", celda_cab),
            _parrafo("Mora", celda_cab), _parrafo("Total", celda_cab),
        ]]
        for cobro in cobros:
            filas_cobros.append([
                _parrafo(_fecha_legible(cobro.get("fecha_pago"))),
                _parrafo(cobro.get("propiedad_direccion")),
                _parrafo(cobro.get("inquilino_nombre")),
                _parrafo(cobro.get("concepto")),
                _parrafo(cobro.get("medio_pago")),
                _parrafo(_formato_moneda(cobro.get("base") or 0)),
                _parrafo(_formato_moneda(cobro.get("interes_mora") or 0)),
                _parrafo(_formato_moneda(cobro.get("monto_total") or 0)),
            ])
        tabla_cobros = Table(
            filas_cobros,
            colWidths=[20 * mm, 38 * mm, 30 * mm, 20 * mm, 22 * mm, 22 * mm, 22 * mm, 22 * mm],
            repeatRows=1,
        )
        tabla_cobros.setStyle(estilo_tabla)
        elementos.append(tabla_cobros)
    else:
        elementos.append(Paragraph("Sin cobros registrados en el período.", normal))

    elementos += [Spacer(1, 5 * mm), Paragraph("<b>Cánones Pendientes</b>", seccion)]
    if detalle_pendiente:
        filas_pend = [[
            _parrafo("Inmueble", celda_cab), _parrafo("Inquilino", celda_cab),
            _parrafo("Vencimiento", celda_cab), _parrafo("Saldo Pendiente", celda_cab),
        ]]
        for item in detalle_pendiente:
            filas_pend.append([
                _parrafo(item.get("propiedad_direccion")),
                _parrafo(item.get("inquilino_nombre")),
                _parrafo(_fecha_legible(item.get("fecha_vencimiento"))),
                _parrafo(_formato_moneda(item.get("saldo_pendiente") or 0)),
            ])
        tabla_pend = Table(
            filas_pend,
            colWidths=[62 * mm, 52 * mm, 30 * mm, 36 * mm],
            repeatRows=1,
        )
        tabla_pend.setStyle(estilo_tabla)
        elementos.append(tabla_pend)
    else:
        elementos.append(Paragraph("Sin saldos pendientes en el período.", normal))

    def _pie_pagina(canvas, _doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#6b7280"))
        canvas.drawCentredString(
            A4[0] / 2, 12 * mm,
            "Documento generado por RentaSimple - Sistema de Gestión Inmobiliaria",
        )
        canvas.restoreState()

    documento.build(elementos, onFirstPage=_pie_pagina, onLaterPages=_pie_pagina)
    buffer.seek(0)
    return buffer
