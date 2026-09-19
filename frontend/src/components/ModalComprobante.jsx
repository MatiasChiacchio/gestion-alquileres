import { FileText, MessageCircle, X } from 'lucide-react';
import api from '../api/client';
import {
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
export default function ModalComprobante({ pago, inquilino, propiedad, onClose }) {
  const telefonoNormalizado = normalizarTelefonoAR(inquilino?.telefono);
  const baseBackend = String(api.defaults?.baseURL ?? '/api').replace(/\/$/, '');
  const reciboUrl = `${baseBackend}/pagos/${pago.id}/recibo`;
  const mensajeWhatsApp =
    `Hola ${inquilino?.nombre ?? `Contrato #${pago.contrato_id}`}, confirmamos la recepción de tu pago de ` +
    `$${formatoMonedaRecibo(pago.monto)} correspondiente al período ${periodoLegibleRecibo(pago.periodo)}.\n\n` +
    `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${reciboUrl}\n\n¡Muchas gracias!`;

  const compartirWhatsApp = () => {
    if (!telefonoNormalizado) return;
    window.open(`https://wa.me/${telefonoNormalizado}?text=${encodeURIComponent(mensajeWhatsApp)}`, '_blank');
  };

  // Descarga el PDF con el token (el interceptor lo adjunta) y lo abre en pestaña nueva.
  const verReciboPdf = async () => {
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          title="Cerrar"
          aria-label="Cerrar comprobante"
          className="absolute right-3 top-3 rounded p-1 text-gray-400 dark:text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300"
        >
          <X size={18} />
        </button>
        <p className="text-center text-lg font-bold tracking-wide text-gray-900 dark:text-slate-100">COMPROBANTE DE PAGO DE ALQUILER</p>
        <p className="mt-1 text-center text-sm text-gray-500 dark:text-slate-400">
          Transacción #{pago.id} · Emitido el {formatearFecha(pago.fecha_pago)}
        </p>

        <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800/80 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500 dark:text-slate-400">Locatario</p>
          <p className="mt-1 font-medium text-gray-900 dark:text-slate-100">
            {inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '-'}
          </p>
          <p className="text-sm text-gray-600 dark:text-slate-400">DNI: {inquilino?.dni ?? '-'}</p>
          <p className="text-sm text-gray-600 dark:text-slate-400">Teléfono: {inquilino?.telefono ?? '-'}</p>
        </div>

        <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-800/80 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500 dark:text-slate-400">Inmueble</p>
          <p className="mt-1 font-medium text-gray-900 dark:text-slate-100">{propiedad ? formatearDireccionCompleta(propiedad) : '-'}</p>
          <p className="text-sm text-gray-600 dark:text-slate-400">{propiedad?.tipo ?? 'Sin categoría'}</p>
        </div>

        <dl className="mt-3 space-y-1 rounded-lg bg-slate-100/80 dark:bg-slate-950/50 p-4 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Período cancelado</dt>
            <dd className="font-medium text-gray-900 dark:text-slate-100">{periodoLegible(pago.periodo)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Monto abonado</dt>
            <dd className="font-bold text-gray-900 dark:text-slate-100">{formatCurrency(pago.monto)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Medio de pago</dt>
            <dd className="font-medium text-gray-900 dark:text-slate-100">{medioLegible(pago.medio_pago)}</dd>
          </div>
        </dl>

        {!telefonoNormalizado && (
          <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">Sin teléfono registrado: no se puede compartir por WhatsApp.</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={compartirWhatsApp}
            disabled={!telefonoNormalizado}
            title={telefonoNormalizado ? 'Enviar por WhatsApp' : 'Sin teléfono registrado'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-emerald-700 dark:hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </button>
          <button
            type="button"
            onClick={verReciboPdf}
            title="Ver o descargar el recibo oficial generado por el backend"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors"
          >
            <FileText size={16} /> Ver / Descargar PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-gray-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
