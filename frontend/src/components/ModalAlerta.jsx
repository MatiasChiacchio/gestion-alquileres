import { useEffect } from 'react';
import { AlertTriangle, OctagonAlert } from 'lucide-react';

const CONFIG_VARIANTE = {
  error: {
    icono: OctagonAlert,
    contenedorIcono:
      'bg-red-100 text-red-600 dark:bg-rose-950/60 dark:text-rose-400',
    boton:
      'bg-red-600 hover:bg-red-700 focus:ring-red-500/30 dark:bg-rose-600 dark:hover:bg-rose-500',
  },
  advertencia: {
    icono: AlertTriangle,
    contenedorIcono:
      'bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
    boton:
      'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500/30 dark:hover:bg-amber-500',
  },
};

// Modal de alerta/error estandarizado para acciones bloqueadas por reglas de
// negocio (bajas con contratos asociados, pagos liquidados, etc.).
// Props: isOpen, titulo, mensaje (motivo del backend), textoBoton,
// variante ('error' | 'advertencia'), onClose.
// Cierra con Escape o clic fuera; z-[70] para quedar sobre ConfirmModal.
export default function ModalAlerta({
  isOpen,
  titulo = 'Acción no permitida',
  mensaje = 'No se pudo completar la acción.',
  textoBoton = 'Entendido',
  variante = 'error',
  onClose,
}) {
  const config = CONFIG_VARIANTE[variante] ?? CONFIG_VARIANTE.error;
  const Icono = config.icono;

  useEffect(() => {
    if (!isOpen) return undefined;
    const manejarTecla = (evento) => {
      if (evento.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', manejarTecla);
    const previoOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', manejarTecla);
      document.body.style.overflow = previoOverflow;
    };
  }, [isOpen, onClose]);

  return isOpen ? (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={titulo}
      aria-describedby="modal-alerta-descripcion"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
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
              {titulo}
            </p>
            <p
              id="modal-alerta-descripcion"
              className="mt-1 text-sm text-slate-600 dark:text-slate-300"
            >
              {mensaje}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white shadow-sm transition-all focus:outline-none focus:ring-2 ${config.boton}`}
          >
            {textoBoton}
          </button>
        </div>
      </div>
    </div>
  ) : null;
}
