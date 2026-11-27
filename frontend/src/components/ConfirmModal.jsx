import { useId } from 'react';
import { TriangleExclamationPoint, Info, OctagonExclamationPoint } from 'lucide-react';
import DialogoNativo from './ui/DialogoNativo.jsx';

const CONFIG_VARIANTE = {
  danger: {
    icono: OctagonExclamationPoint,
    contenedorIcono:
      'border border-rose-500/30 bg-rose-500/10 text-rose-400',
    botonConfirmar:
      'bg-rose-600 shadow-lg shadow-rose-600/20 hover:bg-rose-500 focus-visible:ring-rose-500/40',
  },
  warning: {
    icono: TriangleExclamationPoint,
    contenedorIcono:
      'border border-amber-500/30 bg-amber-500/10 text-amber-400',
    botonConfirmar:
      'bg-amber-600 shadow-lg shadow-amber-600/20 hover:bg-amber-500 focus-visible:ring-amber-500/40',
  },
  primary: {
    icono: Info,
    contenedorIcono:
      'border border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
    botonConfirmar:
      'bg-emerald-600 shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 focus-visible:ring-emerald-500/40',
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
  const idTitulo = useId();
  const idDescripcion = useId();

  return (
    <DialogoNativo
      abierto={isOpen}
      onCerrar={onClose}
      etiquetaId={idTitulo}
      descripcionId={idDescripcion}
      bloquearCierre={loading}
    >
      <div className="w-full rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className={`shrink-0 rounded-full p-2 ${config.contenedorIcono}`}
          >
            <Icono size={20} />
          </span>
          <div className="min-w-0">
            <h2
              id={idTitulo}
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              {title}
            </h2>
            <p id={idDescripcion} className="mt-1 text-sm text-slate-300">
              {message}
            </p>
          </div>
        </div>
        {/* method="dialog": el botón seguro cierra con el mecanismo nativo y
            devuelve el foco al invocador. El foco inicial recae en Cancelar,
            nunca en la acción destructiva. */}
        <form method="dialog" className="mt-5 flex justify-end gap-2">
          <button
            type="submit"
            value="cancel"
            autoFocus
            disabled={loading}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`rounded-xl px-4 py-2 text-sm font-medium text-white shadow-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 disabled:cursor-wait disabled:opacity-50 ${config.botonConfirmar}`}
          >
            {loading ? 'Procesando...' : confirmText}
          </button>
        </form>
      </div>
    </DialogoNativo>
  );
}
