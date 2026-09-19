import { jsPDF } from 'jspdf';
import { formatNumber } from './formatters.js';

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MEDIOS_LEGIBLES = { efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito' };

export const formatearFechaRecibo = (fecha) => {
  const [anio, mes, dia] = String(fecha ?? '').split('-');
  if (!anio || !mes || !dia) return String(fecha ?? '-');
  return `${dia}/${mes}/${anio}`;
};

export const periodoLegibleRecibo = (periodo) => {
  const coincidencia = String(periodo ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!coincidencia) return String(periodo ?? '-');
  return `${MESES[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
};

export const formatoMonedaRecibo = (valor) => formatNumber(valor);

export const medioLegibleRecibo = (medio) => MEDIOS_LEGIBLES[medio] ?? String(medio ?? '-');

export const numeroRecibo = (id) => `REC-${String(id).padStart(6, '0')}`;

/**
 * Genera y descarga un recibo formal de pago de alquiler en PDF (A4 vertical, compacto).
 * Desglose contable: canon, base imputada, mora (cobrada o bonificada),
 * total cobrado y saldo del período. `resumen.saldo_restante` es opcional:
 * si se provee se indica "Período saldado" o el saldo restante.
 */
export function generarReciboPDF(pago, inquilino, contrato, propiedad, resumen = {}) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const ancho = doc.internal.pageSize.getWidth();
  const margen = 15;
  const anchoUtil = ancho - margen * 2;
  let y = 18;

  // Encabezado formal.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('RECIBO DE PAGO DE ALQUILER', ancho / 2, y, { align: 'center' });
  y += 8;
  doc.setFontSize(12);
  doc.text(`N° ${numeroRecibo(pago.id)}`, ancho / 2, y, { align: 'center' });
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Fecha de emisión: ${formatearFechaRecibo(pago.fecha_pago)}`, ancho / 2, y, { align: 'center' });
  y += 4;
  doc.setDrawColor(0);
  doc.line(margen, y, ancho - margen, y);
  y += 8;

  const nombreLocatario = inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '-';

  // Caja de datos de las partes.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Datos de las partes', margen, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const yInicioPartes = y;
  const lineasPartes = [
    'Locador / Administración: Administración de Alquileres',
    `Locatario (Inquilino): ${nombreLocatario} - DNI: ${inquilino?.dni ?? '-'} - Tel: ${inquilino?.telefono ?? 'No registrado'}`,
    `Inmueble arrendado: ${propiedad?.direccion ?? '-'} (${propiedad?.tipo ?? 'Sin categoría'})`,
  ];
  lineasPartes.forEach((linea) => {
    const partidas = doc.splitTextToSize(linea, anchoUtil - 4);
    doc.text(partidas, margen + 2, y);
    y += partidas.length * 5;
  });
  doc.rect(margen, yInicioPartes - 5, anchoUtil, y - yInicioPartes + 3);
  y += 8;

  // Detalle del cobro con discriminación contable.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Detalle del cobro', margen, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const canonRecibo = Number(contrato?.monto_mensual) || 0;
  const interesRecibo = Number(pago?.interes_mora) || 0;
  const diasRecibo = Number(pago?.dias_retraso) || 0;
  const totalRecibo = Number(pago?.monto) || 0;
  const baseRecibo = Math.max(0, Math.round((totalRecibo - interesRecibo) * 100) / 100);
  const lineasDetalle = [
    `Concepto: Pago de canon locativo correspondiente al período ${periodoLegibleRecibo(pago.periodo)}`,
    `Canon locativo del período: $${formatoMonedaRecibo(canonRecibo)}`,
    `Base imputada en este comprobante: $${formatoMonedaRecibo(baseRecibo)}`,
  ];
  if (interesRecibo > 0) {
    lineasDetalle.push(
      `Días de atraso: ${diasRecibo}`,
      `Recargo por mora aplicado (${diasRecibo} días): $${formatoMonedaRecibo(interesRecibo)}`,
    );
  } else if (diasRecibo > 0) {
    lineasDetalle.push(`Días de atraso: ${diasRecibo}`, 'Mora / intereses: Bonificada ($0,00)');
  }
  lineasDetalle.push(`Medio de pago acreditado: ${medioLegibleRecibo(pago.medio_pago)}`);
  lineasDetalle.forEach((linea) => {
    const partidas = doc.splitTextToSize(linea, anchoUtil);
    doc.text(partidas, margen, y);
    y += partidas.length * 5;
  });
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(`Total cobrado: $${formatoMonedaRecibo(totalRecibo)}`, margen, y);
  y += 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const saldoRecibo = Number(resumen?.saldo_restante);
  const lineaSaldo = !Number.isFinite(saldoRecibo)
    ? null
    : saldoRecibo <= 0
      ? 'Período saldado.'
      : `Saldo restante del período: $${formatoMonedaRecibo(saldoRecibo)}`;
  const leyendaRecibo = lineaSaldo === null
    ? 'Recibimos la suma antes indicada en concepto del período descripto.'
    : (lineaSaldo === 'Período saldado.'
      ? 'Recibimos la suma antes indicada en concepto de cancelación total del período descripto. Período saldado.'
      : `Recibimos la suma antes indicada como pago parcial del período descripto. Saldo restante del período: $${formatoMonedaRecibo(saldoRecibo)}`);
  doc.text(doc.splitTextToSize(leyendaRecibo, anchoUtil), margen, y);
  y += 16;

  // Pie del recibo: firma y marca de tiempo.
  doc.line(margen, y + 18, margen + 70, y + 18);
  doc.text('Firma y aclaración - Administración', margen, y + 24);
  y += 32;
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text('Emitido digitalmente por Sistema de Gestión de Alquileres', margen, y);

  doc.save(`Recibo-Pago-${pago.id}-${inquilino?.apellido || 'Inquilino'}.pdf`);
}
