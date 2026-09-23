import { Trash2 } from 'lucide-react';

// Botón de acción crítica (borrado): respuesta táctil con escala suave y
// cambio de contraste en la papelera antes de abrir el modal de confirmación.
export default function BotonEliminar({
  onClick,
  deshabilitado = false,
  titulo = 'Eliminar',
  etiquetaAria = 'Eliminar',
  texto = null,
  tamanoIcono = 16,
  className = '',
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={deshabilitado}
      title={titulo}
      aria-label={etiquetaAria}
      className={`group inline-flex items-center gap-1.5 rounded-lg p-1.5 text-rose-400 transition-all duration-150 ease-out hover:bg-rose-500/10 hover:text-rose-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-rose-400 disabled:active:scale-100 ${className}`}
    >
      <Trash2
        size={tamanoIcono}
        aria-hidden="true"
        className="transition-transform duration-150 ease-out group-hover:scale-110 group-active:scale-95"
      />
      {texto && <span className="text-xs font-medium">{texto}</span>}
    </button>
  );
}
