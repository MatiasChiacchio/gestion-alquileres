import { useEffect, useId, useState } from 'react';
import { FileText, MessageCircle, X } from 'lucide-react';
import api from '../api/client';
import { obtenerEnlaceRecibo } from '../api/pagoService';
import BotonCopiarEnlace from './ui/BotonCopiarEnlace.jsx';
import DialogoNativo from './ui/DialogoNativo.jsx';
import {
  conceptoLegible,
  esDeposito,
  esPagoAnulado,
  formatearFecha,
  medioLegible,
  normalizarTelefonoAR,
  periodoLegible,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import { formatoMonedaRecibo, periodoLegibleRecibo } from '../utils/pdfGenerator';
import { formatearDireccionCompleta } from '../utils/propiedades.js';

// Comprobante de pago compartido (mes en curso e historial): vista previa,
// compartir por WhatsApp, copiar enlace público y descarga del PDF oficial.
export default function ModalComprobante({ pago, contrato = null, inquilino, propiedad, onClose }) {
  const idTitulo = useId();
  const telefonoNormalizado = normalizarTelefonoAR(inquilino?.telefono);
  const esDepositoComprobante = esDeposito(pago);
  const estaAnulado = esPagoAnulado(pago);
  const [estadoEnlace, setEstadoEnlace] = useState({ pagoId: null, url: null, error: false });
  const [errorPdf, setErrorPdf] = useState('');

  useEffect(() => {
    if (!pago?.id || estaAnulado) return undefined;
    const controlador = new AbortController();
    let activo = true;
    obtenerEnlaceRecibo(pago.id, { signal: controlador.signal })
      .then((datos) => {
        if (activo) {
          setEstadoEnlace({ pagoId: pago.id, url: datos?.url ?? null, error: !datos?.url });
        }
      })
      .catch((err) => {
        if (!activo || err?.code === 'ERR_CANCELED') return;
        setEstadoEnlace({ pagoId: pago.id, url: null, error: true });
      });
    return () => {
      activo = false;
      controlador.abort();
    };
  }, [pago?.id, estaAnulado]);

  if (!pago) return null;

  const enlaceActual = estadoEnlace.pagoId === pago.id ? estadoEnlace.url : null;
  const errorEnlaceActual = estadoEnlace.pagoId === pago.id ? estadoEnlace.error : false;
  const cargandoEnlace = !estaAnulado && estadoEnlace.pagoId !== pago.id;

  // Snapshot histórico primero (congela canon y expensas vigentes al cobrar);
  // fallback a contrato/propiedad para recibos anteriores a la migración.
  const expensasSnapshot = pago?.expensas_snapshot != null ? Number(pago.expensas_snapshot) : null;
  const canonSnapshot = pago?.canon_pactado_snapshot != null ? Number(pago.canon_pactado_snapshot) : null;
  const expensasNumero = expensasSnapshot != null && Number.isFinite(expensasSnapshot)
    ? expensasSnapshot
    : Number(propiedad?.expensas ?? contrato?.expensas_mensuales ?? 0);
  const tieneExpensasRecibo = !esDepositoComprobante && Number.isFinite(expensasNumero) && expensasNumero > 0;
  const canonCandidato = canonSnapshot != null && Number.isFinite(canonSnapshot)
    ? canonSnapshot
    : Number(contrato?.monto_mensual);
  const canonReferencia = Number.isFinite(canonCandidato) && canonCandidato > 0 ? canonCandidato : null;
  const moraComprobante = Number(pago?.interes_mora) || 0;
  const baseComprobante = Math.max(0, (Number(pago?.monto) || 0) - moraComprobante);

  const numeroPagoVisible = pago.numero ?? pago.id;
  const numeroContratoVisible = contrato?.numero ?? pago?.contrato_numero ?? pago?.contrato_id ?? '—';

  const mensajeWhatsApp = esDepositoComprobante
    ? `Hola ${inquilino?.nombre ?? `Contrato #${numeroContratoVisible}`}, confirmamos la recepción de tu depósito en garantía de ` +
      `$${formatoMonedaRecibo(pago?.monto)} (Contrato #${numeroContratoVisible}).\n\n` +
      `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${enlaceActual}\n\n¡Muchas gracias!`
    : `Hola ${inquilino?.nombre ?? `Contrato #${numeroContratoVisible}`}, confirmamos la recepción de tu pago de ` +
      `$${formatoMonedaRecibo(pago?.monto)} correspondiente al período ${periodoLegibleRecibo(pago?.periodo)}.\n\n` +
      `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${enlaceActual}\n\n¡Muchas gracias!`;

  const compartirWhatsApp = () => {
    if (!telefonoNormalizado || !enlaceActual || estaAnulado) return;
    window.open(
      `https://wa.me/${telefonoNormalizado}?text=${encodeURIComponent(mensajeWhatsApp)}`,
      '_blank',
      'noopener,noreferrer',
    );
  };

  // Descarga el PDF autenticado como Blob, lo abre seguro y revoca el ObjectURL.
  const verReciboPdf = async () => {
    setErrorPdf('');
    if (!pago?.id || estaAnulado) {
      setErrorPdf(estaAnulado ? 'El pago fue anulado y su recibo fue revocado.' : 'No se pudo abrir el recibo.');
      return;
    }
    try {
      const respuesta = await api.get(`/pagos/${pago.id}/recibo`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([respuesta.data], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setErrorPdf('No se pudo abrir el recibo PDF. Intentá nuevamente.');
    }
  };

  return (
    <DialogoNativo abierto={Boolean(pago)} onCerrar={onClose} etiquetaId={idTitulo}>
      <div className="relative w-full rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl">
        <button
          type="button"
          onClick={onClose}
          title="Cerrar"
          aria-label="Cerrar comprobante"
          className="absolute right-3 top-3 rounded-lg p-1 text-slate-500 transition-colors hover:bg-slate-800/60 hover:text-slate-300"
        >
          <X size={18} />
        </button>
        <h1 id={idTitulo} className="text-center text-lg font-bold tracking-wide text-slate-100">
          {esDepositoComprobante ? 'COMPROBANTE DE DEPÓSITO EN GARANTÍA' : 'COMPROBANTE DE PAGO DE ALQUILER'}
        </h1>
        <p className="mt-1 text-center text-sm text-slate-400">
          Transacción #{numeroPagoVisible} · Emitido el {formatearFecha(pago.fecha_pago)}
        </p>

        {estaAnulado && (
          <div role="status" className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <strong className="font-semibold uppercase">Pago anulado</strong>
            {pago.motivo_anulacion ? ` — ${pago.motivo_anulacion}` : ' — El comprobante y su enlace público fueron revocados.'}
          </div>
        )}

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
            <dd className="font-medium text-slate-100">{conceptoLegible(pago.concepto)}{esDepositoComprobante ? ` — Contrato #${numeroContratoVisible}` : ''}</dd>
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
                  <dt className="text-slate-400">Canon pactado</dt>
                  <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(canonReferencia)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-400">Expensas</dt>
                <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(expensasNumero)}</dd>
              </div>
              {canonReferencia !== null && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-400">Total pactado</dt>
                  <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(canonReferencia + expensasNumero)}</dd>
                </div>
              )}
            </>
          )}
          {!esDepositoComprobante && (moraComprobante > 0 || tieneExpensasRecibo) && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Base de este comprobante</dt>
              <dd className="font-medium tabular-nums text-slate-100">{formatCurrency(baseComprobante)}</dd>
            </div>
          )}
          {moraComprobante > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400">Mora incluida</dt>
              <dd className="font-medium tabular-nums text-amber-300">+{formatCurrency(moraComprobante)}</dd>
            </div>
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

        {!estaAnulado && !telefonoNormalizado && (
          <p className="mt-3 text-sm text-amber-400">Sin teléfono registrado: podés copiar el enlace público manualmente.</p>
        )}
        {!estaAnulado && cargandoEnlace && (
          <p className="mt-3 text-sm text-slate-400">Generando el enlace del recibo…</p>
        )}
        {!estaAnulado && errorEnlaceActual && (
          <p role="alert" className="mt-3 text-sm text-amber-400">No se pudo generar el enlace del recibo. Intentá de nuevo.</p>
        )}
        {errorPdf && (
          <p role="alert" className="mt-3 text-sm text-rose-400">{errorPdf}</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={compartirWhatsApp}
            disabled={estaAnulado || !telefonoNormalizado || !enlaceActual}
            title={estaAnulado ? 'Pago anulado' : (!telefonoNormalizado ? 'Sin teléfono registrado' : (!enlaceActual ? 'Generando el enlace del recibo…' : 'Enviar por WhatsApp'))}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </button>
          <button
            type="button"
            onClick={verReciboPdf}
            disabled={estaAnulado}
            title={estaAnulado ? 'Recibo revocado por anulación' : 'Ver o descargar el recibo oficial generado por el backend'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileText size={16} /> Ver / Descargar PDF
          </button>
          <BotonCopiarEnlace
            textoACopiar={enlaceActual ?? ''}
            deshabilitado={estaAnulado || !enlaceActual}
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
    </DialogoNativo>
  );
}
