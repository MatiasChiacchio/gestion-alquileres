import { ChevronLeft, ChevronRight } from 'lucide-react';

const CLASE_BOTON =
  'inline-flex h-9 min-w-9 items-center justify-center rounded-xl border border-slate-800/80 ' +
  'bg-slate-900/60 px-2.5 text-sm font-medium text-slate-300 transition-all ' +
  'hover:bg-slate-800/80 hover:text-slate-100 focus-visible:outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-emerald-400/60 disabled:cursor-not-allowed ' +
  'disabled:opacity-40 disabled:hover:bg-slate-900/60';

const CLASE_PAGINA_ACTIVA =
  'border-emerald-500/60 bg-emerald-600 text-white hover:bg-emerald-500';

/**
 * Ventana de páginas con elipsis: 1 … 4 5 6 … 20.
 * Con pocas páginas (<=7) se listan todas.
 */
const construirPaginas = (pagina, totalPaginas) => {
  if (totalPaginas <= 7) {
    return Array.from({ length: totalPaginas }, (_, i) => i + 1);
  }
  const candidatas = new Set([1, totalPaginas, pagina, pagina - 1, pagina + 1]);
  const ordenadas = [...candidatas]
    .filter((p) => p >= 1 && p <= totalPaginas)
    .sort((a, b) => a - b);
  const salida = [];
  let previa = 0;
  ordenadas.forEach((p) => {
    if (previa && p - previa > 1) salida.push(`elipsis-${previa}`);
    salida.push(p);
    previa = p;
  });
  return salida;
};

/**
 * Controles de paginación client-side.
 *
 * Complementa —sin duplicar— la línea "Mostrando N de M …" de cada vista: aquí
 * se informa "Página X de Y" y se ofrecen los botones. Se oculta cuando hay una
 * sola página. Navegable por teclado (la activa lleva `aria-current="page"`).
 *
 * @param {number} pagina       Página actual (1-based).
 * @param {number} totalPaginas Total de páginas.
 * @param {Function} onCambiar  Callback `(pagina) => void`.
 * @param {Function} onAnterior Callback para la página anterior.
 * @param {Function} onSiguiente Callback para la página siguiente.
 * @param {string} etiqueta     Sustantivo del listado ("pagos", "inquilinos"…).
 */
export default function Paginacion({
  pagina = 1,
  totalPaginas = 1,
  onCambiar,
  onAnterior,
  onSiguiente,
  etiqueta = 'resultados',
}) {
  if (totalPaginas <= 1) return null;

  return (
    <nav
      aria-label={`Paginación de ${etiqueta}`}
      className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row"
    >
      <p className="m-0 text-sm text-slate-400">
        Página <span className="tabular-nums text-slate-200">{pagina}</span> de{' '}
        <span className="tabular-nums text-slate-200">{totalPaginas}</span>
      </p>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onAnterior}
          disabled={pagina <= 1}
          aria-label="Página anterior"
          className={CLASE_BOTON}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>

        {construirPaginas(pagina, totalPaginas).map((item) =>
          typeof item === 'number' ? (
            <button
              key={item}
              type="button"
              onClick={() => onCambiar?.(item)}
              aria-label={`Ir a la página ${item}`}
              aria-current={item === pagina ? 'page' : undefined}
              className={`${CLASE_BOTON} ${item === pagina ? CLASE_PAGINA_ACTIVA : ''}`}
            >
              {item}
            </button>
          ) : (
            <span
              key={item}
              aria-hidden="true"
              className="px-1 text-sm text-slate-500"
            >
              …
            </span>
          ),
        )}

        <button
          type="button"
          onClick={onSiguiente}
          disabled={pagina >= totalPaginas}
          aria-label="Página siguiente"
          className={CLASE_BOTON}
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
