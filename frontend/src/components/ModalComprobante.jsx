import { useEffect, useState } from 'react';
import { FileText, MessageCircle, X } from 'lucide-react';
import api from '../api/client';
import { obtenerEnlaceRecibo } from '../api/pagoService';
import BotonCopiarEnlace from './ui/BotonCopiarEnlace.jsx';
import {
  conceptoLegible,
  esDeposito,
  formatearFecha,
  medioLegible,
  normalizarTelefonoAR,
  periodoLegible,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import { formatoMonedaRecibo, periodoLegibleRecibo } from '../utils/pdfGenerator';
import { formatearDireccionCompleta } from '../utils/propiedades.js';

// Comprobante de pago compartido (mes en curso e historial): vista previa,
// compartir por WhatsApp y descarga del PDF oficial del backend.
export default function ModalComprobante({ pago, contrato = null, inquilino, propiedad, onClose }) {
  const telefonoNormalizado = normalizarTelefonoAR(inquilino?.telefono);
  // La garantía emite "Recibo de depósito en garantía" (título del PDF
  // oficial del backend); el canon emite el recibo de alquiler mensual.
  const esDepositoComprobante = esDeposito(pago);
  // Enlace público firmado (token de un solo propósito): el inquilino lo abre
  // en el navegador del celular sin iniciar sesión. Se genera al abrir el modal.
  const [enlaceRecibo, setEnlaceRecibo] = useState(null);
  const [errorEnlace, setErrorEnlace] = useState(false);

  useEffect(() => {
    let activo = true;
    setEnlaceRecibo(null);
    setErrorEnlace(false);
    if (!pago?.id) {
      setErrorEnlace(true);
      return () => { activo = false; };
    }
    obtenerEnlaceRecibo(pago.id)
      .then((datos) => { if (activo) setEnlaceRecibo(datos?.url ?? null); })
      .catch(() => { if (activo) setErrorEnlace(true); });
    return () => { activo = false; };
  }, [pago?.id]);

  // Sin pago no hay nada que mostrar: evita romper el árbol.
  if (!pago) return null;

  // Discriminación canon vs expensas (solo ALQUILER con expensas > 0).
  // El backend liquida canon + expensas en la base; el comprobante lo
  // transparenta con el pactado mensual de referencia.
  const expensasNumero = Number(propiedad?.expensas ?? contrato?.expensas_mensuales ?? 0);
  const tieneExpensasRecibo = !esDepositoComprobante && Number.isFinite(expensasNumero) && expensasNumero > 0;
  const canonNumero = Number(contrato?.monto_mensual);
  const canonReferencia = Number.isFinite(canonNumero) && canonNumero > 0 ? canonNumero : null;
  const baseComprobante = (Number(pago?.monto) || 0) - (Number(pago?.interes_mora) || 0);
  const moraComprobante = Number(pago?.interes_mora) || 0;

  const mensajeWhatsApp = esDepositoComprobante
    ? `Hola ${inquilino?.nombre ?? `Contrato #${pago?.contrato_id ?? '—'}`}, confirmamos la recepción de tu depósito en garantía de ` +
      `$${formatoMonedaRecibo(pago?.monto)} (Contrato #${pago?.contrato_id ?? '—'}).\n\n` +
      `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${enlaceRecibo}\n\n¡Muchas gracias!`
    : `Hola ${inquilino?.nombre ?? `Contrato #${pago?.contrato_id ?? '—'}`}, confirmamos la recepción de tu pago de ` +
      `$${formatoMonedaRecibo(pago?.monto)} correspondiente al período ${periodoLegibleRecibo(pago?.periodo)}.\n\n` +
      `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${enlaceRecibo}\n\n¡Muchas gracias!`;

  const compartirWhatsApp = () => {
    if (!telefonoNormalizado || !enlaceRecibo) return;
    window.open(`https://wa.me/${telefonoNormalizado}?text=${encodeURIComponent(mensajeWhatsApp)}`, '_blank');
  };

  // Descarga el PDF con el token (el interceptor lo adjunta) y lo abre en pestaña nueva.
  const verReciboPdf = async () => {
    if (!pago?.id) {
      alert('No se pudo abrir el recibo.');
      return;
    }
    try {
      const respuesta = await api.get(`/pagos/${pago.id}/recibo`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([respuesta.data], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
    } catch {
      alert('No se pudo abrir el recibo.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comprobante de pago ${pago.id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-md rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl">
        <button
          type="button"
          onClick={onClose}
          title="Cerrar"
          aria-label="Cerrar comprobante"
          className="absolute right-3 top-3 rounded-lg p-1 text-slate-500 transition-colors hover:bg-slate-800/60 hover:text-slate-300"
        >
          <X size={18} />
        </button>
        <p className="text-center text-lg font-bold tracking-wide text-slate-100">
          {esDepositoComprobante ? 'COMPROBANTE DE DEPÓSITO EN GARANTÍA' : 'COMPROBANTE DE PAGO DE ALQUILER'}
        </p>
        <p className="mt-1 text-center text-sm text-slate-400">
          Transacción #{pago.id} · Emitido el {formatearFecha(pago.fecha_pago)}
        </p>

        <div className="mt-4 rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Locatario</p>
          <p className="mt-1 font-medium text-slate-100">
            {inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '-'}
          </p>
          <p className="text-sm text-slate-400">DNI: {inquilino?.dni ?? '-'}</p>
          <p className="text-sm text-slate-400">Teléfono: {inquilino?.telefono ?? '-'}</p>
        </div>

        <div className="mt-3 rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Inmueble</p>
          <p className="mt-1 font-medium text-slate-100">{propiedad ? formatearDireccionCompleta(propiedad) : '-'}</p>
          <p className="text-sm text-slate-400">{propiedad?.tipo ?? 'Sin categoría'}</p>
        </div>

        <dl className="mt-3 space-y-1 rounded-xl border border-slate-800/60 bg-slate-950/60 p-4 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400">Concepto</dt>
            <dd className="font-medium text-slate-100">{conceptoLegible(pago.concepto)}{esDepositoComprobante ? ` — Contrato #${pago.contrato_id}` : ''}</dd>
          </div>
          {!esDepositoComprobante && (
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400">Período cancelado</dt>
            <dd className="font-medium text-slate-100">{periodoLegible(pago.periodo)}</dd>
          </div>
          )}
          {tieneExpensasRecibo && (
            <>
              {canonReferencia !== null && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Canon mensual</dt>
                  <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(canonReferencia)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-400">Expensas</dt>
                <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(expensasNumero)}</dd>
              </div>
              {canonReferencia !== null && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Total pactado mensual</dt>
                  <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(canonReferencia + expensasNumero)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-400">Base de este comprobante</dt>
                <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(baseComprobante)}</dd>
              </div>
              {moraComprobante > 0 && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Mora incluida</dt>
                  <dd className="font-medium tabular-nums text-amber-300">+{formatCurrency(moraComprobante)}</dd>
                </div>
              )}
            </>
          )}
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400">Monto abonado</dt>
            <dd className="font-bold text-slate-100">{formatCurrency(pago.monto)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400">Medio de pago</dt>
            <dd className="font-medium text-slate-100">{medioLegible(pago.medio_pago)}</dd>
          </div>
        </dl>

        {!telefonoNormalizado && (
          <p className="mt-3 text-sm text-amber-400">Sin teléfono registrado: no se puede compartir por WhatsApp.</p>
        )}
        {telefonoNormalizado && !enlaceRecibo && !errorEnlace && (
          <p className="mt-3 text-sm text-slate-400">Generando el enlace del recibo…</p>
        )}
        {telefonoNormalizado && errorEnlace && (
          <p className="mt-3 text-sm text-amber-400">No se pudo generar el enlace del recibo. Intentá de nuevo.</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={compartirWhatsApp}
            disabled={!telefonoNormalizado || !enlaceRecibo}
            title={!telefonoNormalizado ? 'Sin teléfono registrado' : (!enlaceRecibo ? 'Generando el enlace del recibo…' : 'Enviar por WhatsApp')}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </button>
          <button
            type="button"
            onClick={verReciboPdf}
            title="Ver o descargar el recibo oficial generado por el backend"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
          >
            <FileText size={16} /> Ver / Descargar PDF
          </button>
          <BotonCopiarEnlace
            textoACopiar={enlaceRecibo ?? ''}
            deshabilitado={!telefonoNormalizado || !enlaceRecibo}
          />
          <button
            type="button"
            onClick={onClose}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-200"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
