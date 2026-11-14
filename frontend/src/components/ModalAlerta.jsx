import { useId } from 'react';
import { TriangleExclamationPoint, CircleCheck, OctagonExclamationPoint } from 'lucide-react';
import DialogoNativo from './ui/DialogoNativo.jsx';

const CONFIG_VARIANTE = {
  error: {
    icono: OctagonExclamationPoint,
    contenedorIcono:
      'border border-rose-500/30 bg-rose-500/10 text-rose-400',
    boton:
      'bg-rose-600 shadow-lg shadow-rose-600/20 hover:bg-rose-500 focus-visible:ring-rose-500/40',
  },
  advertencia: {
    icono: TriangleExclamationPoint,
    contenedorIcono:
      'border border-amber-500/30 bg-amber-500/10 text-amber-400',
    boton:
      'bg-amber-600 shadow-lg shadow-amber-600/20 hover:bg-amber-500 focus-visible:ring-amber-500/40',
  },
  exito: {
    icono: CircleCheck,
    contenedorIcono:
      'border border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
    boton:
      'bg-emerald-600 shadow-lg shadow-emerald-600/20 hover:bg-emerald-500 focus-visible:ring-emerald-500/40',
  },
};

// Modal de alerta/error/éxito estandarizado para acciones bloqueadas por
// reglas de negocio o confirmaciones de éxito (variante 'exito' en verde).
// Props: isOpen, titulo, mensaje (motivo del backend), textoBoton,
// variante ('error' | 'advertencia' | 'exito'), onClose.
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
  const idTitulo = useId();
  const idDescripcion = useId();

  return (
    <DialogoNativo
      abierto={isOpen}
      onCerrar={onClose}
      etiquetaId={idTitulo}
      descripcionId={idDescripcion}
      rol="alertdialog"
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
              {titulo}
            </h2>
            <p id={idDescripcion} className="mt-1 text-sm text-slate-300">
              {mensaje}
            </p>
          </div>
        </div>
        <form method="dialog" className="mt-5 flex justify-end">
          <button
            type="submit"
            value="ok"
            className={`rounded-xl px-4 py-2 text-sm font-medium text-white shadow-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 ${config.boton}`}
          >
            {textoBoton}
          </button>
        </form>
      </div>
    </DialogoNativo>
  );
}
