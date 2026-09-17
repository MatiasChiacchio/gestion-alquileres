import { useEffect } from 'react';
import { AlertTriangle, Info, OctagonAlert } from 'lucide-react';

const CONFIG_VARIANTE = {
  danger: {
    icono: OctagonAlert,
    contenedorIcono:
      'bg-red-100 text-red-600 dark:bg-rose-950/60 dark:text-rose-400',
    botonConfirmar:
      'bg-red-600 hover:bg-red-700 focus:ring-red-500/30 dark:bg-rose-600 dark:hover:bg-rose-500',
  },
  warning: {
    icono: AlertTriangle,
    contenedorIcono:
      'bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
    botonConfirmar:
      'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500/30 dark:hover:bg-amber-500',
  },
  primary: {
    icono: Info,
    contenedorIcono:
      'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
    botonConfirmar:
      'bg-emerald-600 hover:bg-emerald-700 focus:ring-emerald-500/30 dark:hover:bg-emerald-500',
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose?.();
      }}
    >
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800/80 dark:bg-slate-900">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={`shrink-0 rounded-full p-2 ${config.contenedorIcono}`}
          >
            <Icono size={20} />
          </span>
          <div className="min-w-0">
            <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </p>
            <p
              id="confirm-modal-descripcion"
              className="mt-1 text-sm text-slate-600 dark:text-slate-300"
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
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-all hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white shadow-sm transition-all focus:outline-none focus:ring-2 disabled:cursor-wait disabled:opacity-50 ${config.botonConfirmar}`}
          >
            {loading ? 'Procesando...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  ) : null;
}
