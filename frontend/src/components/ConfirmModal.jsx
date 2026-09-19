import { useEffect } from 'react';
import { AlertTriangle, Info, OctagonAlert } from 'lucide-react';

const CONFIG_VARIANTE = {
  danger: {
    icono: OctagonAlert,
    contenedorIcono:
      'border border-rose-500/30 bg-rose-500/10 text-rose-400',
    botonConfirmar:
      'bg-rose-600 shadow-lg shadow-rose-600/20 hover:bg-rose-500 focus:ring-rose-500/30',
  },
  warning: {
    icono: AlertTriangle,
    contenedorIcono:
      'border border-amber-500/30 bg-amber-500/10 text-amber-400',
    botonConfirmar:
      'bg-amber-600 shadow-lg shadow-amber-600/20 hover:bg-amber-500 focus:ring-amber-500/30',
  },
  primary: {
    icono: Info,
    contenedorIcono:
      'border border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
    botonConfirmar:
      'bg-emerald-600 shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 focus:ring-emerald-500/30',
  },
};

export default function ConfirmModal({
  isOpen,
  title = 'Confirmar acción',
  message = '¿Deseás continuar?',
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  variant = 'danger',
  loading = false,
  onConfirm,
  onClose,
}) {
  const config = CONFIG_VARIANTE[variant] ?? CONFIG_VARIANTE.danger;
  const Icono = config.icono;

  useEffect(() => {
    if (!isOpen) return undefined;
    const manejarTecla = (evento) => {
      if (evento.key === 'Escape' && !loading) onClose?.();
    };
    document.addEventListener('keydown', manejarTecla);
    const previoOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', manejarTecla);
      document.body.style.overflow = previoOverflow;
    };
  }, [isOpen, loading, onClose]);

  return isOpen ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-describedby="confirm-modal-descripcion"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose?.();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={`shrink-0 rounded-full p-2 ${config.contenedorIcono}`}
          >
            <Icono size={20} />
          </span>
          <div className="min-w-0">
            <p className="text-base font-semibold tracking-tight text-slate-100">
              {title}
            </p>
            <p
              id="confirm-modal-descripcion"
              className="mt-1 text-sm text-slate-300"
            >
              {message}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            autoFocus
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`rounded-xl px-4 py-2 text-sm font-medium text-white shadow-lg transition-all focus:outline-none focus:ring-2 disabled:cursor-wait disabled:opacity-50 ${config.botonConfirmar}`}
          >
            {loading ? 'Procesando...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  ) : null;
}
