import { useEffect, useState } from 'react';
import { ExternalLink, Link2, LoaderCircle, MessageCircle, X } from 'lucide-react';
import { crearPreferenciaCobro } from '../api/mercadopagoService.js';
import BotonCopiarEnlace from './ui/BotonCopiarEnlace.jsx';
import { formatCurrency } from '../utils/formatters.js';
import { normalizarTelefonoAR, periodoLegible } from '../utils/pagos.js';

// Modal de cobro con Mercado Pago: genera el link (init_point) para el
// contrato + período, permite copiarlo y compartirlo por WhatsApp con
// https://wa.me/ (sin backend de Meta). V1: concepto ALQUILER.
export default function ModalCobroMercadoPago({ item, onClose = () => {} }) {
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [cobro, setCobro] = useState(null);

  // Cierre blindado: nunca lanza si onClose no es función.
  const cerrar = () => {
    if (typeof onClose === 'function') onClose();
  };

  useEffect(() => {
    let cancelado = false;
    const generar = async () => {
      if (!item?.contrato_id || !item?.periodo) {
        setError('El cobro no tiene contrato o período válido.');
        setCargando(false);
        return;
      }
      try {
        setCargando(true);
        setError(null);
        if (typeof crearPreferenciaCobro !== 'function') {
          throw new Error('Servicio de cobro no disponible.');
        }
        const datos = await crearPreferenciaCobro(item.contrato_id, item.periodo);
        if (!cancelado) {
          if (datos?.init_point) setCobro(datos);
          else setError('Mercado Pago no devolvió el enlace de pago.');
        }
      } catch (err) {
        if (cancelado) return;
        const mensaje = err.response?.data?.error || 'No se pudo generar el enlace de pago.';
        const estado = err.response?.status;
        setError(
          estado === 409
            ? `${mensaje} Pedí a un administrador que vincule Mercado Pago en Configuración.`
            : mensaje,
        );
      } finally {
        if (!cancelado) setCargando(false);
      }
    };
    generar();
    return () => { cancelado = true; };
  }, [item]);

  // Cierre con Escape (blindado ante onClose no invocable).
  useEffect(() => {
    const manejarTecla = (evento) => {
      if (evento.key === 'Escape') cerrar();
    };
    document.addEventListener('keydown', manejarTecla);
    return () => document.removeEventListener('keydown', manejarTecla);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!item) return null;
  const telefono = normalizarTelefonoAR(item?.inquilino_telefono);
  const mensaje = cobro?.init_point
    ? `Hola ${item?.inquilino_nombre ?? ''}, te compartimos el enlace de pago del alquiler ${periodoLegible(item?.periodo)} por ${formatCurrency(cobro?.monto_total ?? item?.saldo_pendiente)}: ${cobro.init_point}`
    : '';
  const urlWhatsApp = telefono && cobro?.init_point
    ? `https://wa.me/${telefono}?text=${encodeURIComponent(mensaje)}`
    : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Cobrar con Mercado Pago al contrato ${item?.contrato_id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={cerrar}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-800/80 bg-slate-900/95 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-100">Cobrar con Mercado Pago</h2>
            <p className="mt-0.5 text-sm text-slate-400">
              {item?.inquilino_nombre} · {item?.propiedad_direccion} · {periodoLegible(item?.periodo)}
            </p>
          </div>
          <button
            type="button"
            onClick={cerrar}
            aria-label="Cerrar"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        {cargando && (
          <p role="status" className="mt-4 flex items-center gap-2 text-sm text-slate-300">
            <LoaderCircle size={16} className="animate-spin" /> Generando enlace de pago...
          </p>
        )}

        {!cargando && error && (
          <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
            {error}
          </p>
        )}

        {!cargando && !error && cobro && (
          <>
            <dl className="mt-4 space-y-1.5 rounded-xl border border-slate-800/60 bg-slate-800/50 p-4 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-slate-400">Total a cobrar</dt>
                <dd className="m-0 text-lg font-bold tabular-nums text-emerald-400">
                  {formatCurrency(cobro.monto_total)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 text-xs text-slate-500">
                <dt>Referencia</dt>
                <dd className="m-0 tabular-nums">{cobro.external_reference}</dd>
              </div>
            </dl>
            <a
              href={cobro.init_point}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-sky-500"
            >
              <ExternalLink size={16} /> Abrir enlace de pago
            </a>
            <div className="mt-2 flex flex-col gap-2">
              <BotonCopiarEnlace
                textoACopiar={cobro.init_point}
                titulo="Copiar enlace de pago de Mercado Pago"
                etiquetaCopiar="Copiar enlace"
              />
              {urlWhatsApp ? (
                <a
                  href={urlWhatsApp}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-600/60 bg-emerald-950/50 px-4 py-2 text-sm font-medium text-emerald-300 transition-all hover:bg-emerald-900/60"
                >
                  <MessageCircle size={16} /> Compartir por WhatsApp
                </a>
              ) : (
                <p className="m-0 flex items-center gap-1.5 text-xs text-slate-500">
                  <Link2 size={14} /> El inquilino no tiene teléfono válido para WhatsApp.
                </p>
              )}
            </div>
            <p className="m-0 mt-3 text-xs leading-snug text-slate-500">
              El pago se concilia automáticamente al aprobarse. El recibo PDF usa el circuito habitual.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
