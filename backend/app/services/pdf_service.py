"""Servicio de generación de recibos PDF para pagos.

Construye el documento en memoria con reportlab a partir de la
instancia del modelo Pago (con relaciones contrato/inquilino/propiedad).
"""
import hashlib
import io
import re
from datetime import date, datetime
from decimal import Decimal
from xml.sax.saxutils import escape as escapar_xml

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from sqlalchemy import func, or_

from app import db
from app.models.pago import Pago

_MESES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

_MEDIOS_LEGIBLES = {
    "efectivo": "Efectivo",
    "transferencia": "Transferencia",
    "deposito": "Depósito",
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


def _expensas_propiedad(propiedad) -> Decimal:
    """Expensas vigentes de la propiedad (None/ausente → $0.00)."""
    bruto = getattr(propiedad, "expensas", None) if propiedad is not None else None
    if bruto is None:
        return Decimal("0.00")
    try:
        valor = Decimal(str(bruto))
    except Exception:
        return Decimal("0.00")
    return valor if valor > Decimal("0.00") else Decimal("0.00")


def _desglose_pactado_pdf(contrato, propiedad, periodo) -> tuple:
    """Retorna (canon, expensas, total) del período con proporcional si alta.

    Replica la regla de `pago_service`: si el inicio cae después del día
    pactado dentro del mismo mes, cada componente se prorratea por días
    ocupados (`round(componente / dias_mes * dias_ocupados, 2)`).
    """
    from calendar import monthrange

    canon_mensual = Decimal(str(getattr(contrato, "monto_mensual", 0) or 0))
    expensas_mensuales = _expensas_propiedad(propiedad)
    try:
        inicio = getattr(contrato, "fecha_inicio", None)
        if isinstance(inicio, datetime):
            inicio = inicio.date()
        elif isinstance(inicio, str):
            inicio = datetime.strptime(inicio.strip(), "%Y-%m-%d").date()
        dia_pago = max(int(getattr(contrato, "dia_pago", None) or 10), 1)
    except Exception:
        return canon_mensual, expensas_mensuales, canon_mensual + expensas_mensuales
    if inicio is None or str(periodo or "") != inicio.strftime("%Y-%m"):
        return canon_mensual, expensas_mensuales, canon_mensual + expensas_mensuales
    if inicio.day <= dia_pago:
        return canon_mensual, expensas_mensuales, canon_mensual + expensas_mensuales
    dias_mes = monthrange(inicio.year, inicio.month)[1]
    dias_ocupados = (dias_mes - inicio.day) + 1
    canon_prop = (canon_mensual / dias_mes * dias_ocupados).quantize(Decimal("0.01"))
    if expensas_mensuales > Decimal("0.00"):
        expensas_prop = (expensas_mensuales / dias_mes * dias_ocupados).quantize(Decimal("0.01"))
    else:
        expensas_prop = Decimal("0.00")
    return canon_prop, expensas_prop, canon_prop + expensas_prop


def generar_recibo_pdf_bytes(pago) -> io.BytesIO:
    """Genera el recibo del pago en PDF y retorna el buffer al inicio."""
    contrato = getattr(pago, "contrato", None)
    inquilino = getattr(contrato, "inquilino", None) if contrato else None
    propiedad = getattr(contrato, "propiedad", None) if contrato else None

    nombre_locatario = _texto_plano(
        f"{inquilino.nombre} {inquilino.apellido}" if inquilino else "-"
    )
    dni = _texto_plano(getattr(inquilino, "dni", None))
    direccion = _texto_plano(getattr(propiedad, "direccion", None))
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
        canon, expensas_periodo, pactado_total = _desglose_pactado_pdf(
            contrato, propiedad, pago.periodo
        )
        total_acumulado = Decimal(str(pago.monto or 0)) - Decimal(str(pago.interes_mora or 0))
        if getattr(pago, "contrato_id", None) and pago.periodo and getattr(pago, "id", None):
            suma = (
                db.session.query(func.coalesce(func.sum(Pago.monto - func.coalesce(Pago.interes_mora, 0)), 0))
                .filter(
                    Pago.contrato_id == pago.contrato_id,
                    Pago.periodo == pago.periodo,
                    Pago.id <= pago.id,
                    or_(Pago.concepto == "ALQUILER", Pago.concepto.is_(None)),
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
    base_validacion = f"{pago.id}|{pago.monto}|{pago.fecha_pago}|{pago.periodo}"
    codigo_validacion = (
        f"REC-{str(pago.id).zfill(6)}-"
        f"{hashlib.sha256(base_validacion.encode('utf-8')).hexdigest()[:8].upper()}"
    )

    buffer = io.BytesIO()
    documento = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=15 * mm,
        rightMargin=15 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=f"Recibo de pago {pago.id}",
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
        Paragraph(f"N° REC-{str(pago.id).zfill(6)}", centrado),
        Paragraph(f"Fecha de emisión: {_fecha_legible(pago.fecha_pago)}", centrado),
        Spacer(1, 6 * mm),
        Paragraph("<b>Datos de las partes</b>", normal),
        Paragraph("Locador / Administración: Administración de Alquileres", normal),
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
        Paragraph("Emitido digitalmente por Sistema de Gestión de Alquileres", pie),
    ]

    documento.build(elementos)
    buffer.seek(0)
    return buffer
