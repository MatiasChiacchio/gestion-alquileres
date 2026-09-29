import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, OctagonAlert } from 'lucide-react';

const CONFIG_VARIANTE = {
  error: {
    icono: OctagonAlert,
    contenedorIcono:
      'border border-rose-500/30 bg-rose-500/10 text-rose-400',
    boton:
      'bg-rose-600 shadow-lg shadow-rose-600/20 hover:bg-rose-500 focus:ring-rose-500/30',
  },
  advertencia: {
    icono: AlertTriangle,
    contenedorIcono:
      'border border-amber-500/30 bg-amber-500/10 text-amber-400',
    boton:
      'bg-amber-600 shadow-lg shadow-amber-600/20 hover:bg-amber-500 focus:ring-amber-500/30',
  },
  exito: {
    icono: CheckCircle2,
    contenedorIcono:
      'border border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
    boton:
      'bg-emerald-600 shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 focus:ring-emerald-500/30',
  },
};

// Modal de alerta/error/éxito estandarizado para acciones bloqueadas por
// reglas de negocio o confirmaciones de éxito (variante 'exito' en verde).
// Props: isOpen, titulo, mensaje (motivo del backend), textoBoton,
// variante ('error' | 'advertencia' | 'exito'), onClose.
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
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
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
              {titulo}
            </p>
            <p
              id="modal-alerta-descripcion"
              className="mt-1 text-sm text-slate-300"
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
            className={`rounded-xl px-4 py-2 text-sm font-medium text-white shadow-lg transition-all focus:outline-none focus:ring-2 ${config.boton}`}
          >
            {textoBoton}
          </button>
        </div>
      </div>
    </div>
  ) : null;
}
