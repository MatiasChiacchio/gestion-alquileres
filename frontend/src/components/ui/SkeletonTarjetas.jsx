/**
 * Placeholder de carga para pilas/grillas de tarjetas.
 *
 * Se usa en las vistas cuyo contenido final son tarjetas (paneles, listados
 * en mobile) y donde un skeleton de tabla no representaría el layout.
 *
 * Accesibilidad: un único `role="status"` con `aria-busy` y texto `.sr-only`;
 * los bloques animados quedan `aria-hidden`.
 *
 * @param {number} tarjetas Cantidad de tarjetas placeholder (default 3).
 * @param {number} lineas   Líneas de texto por tarjeta (default 2).
 * @param {string} etiqueta Texto para lectores de pantalla.
 */
export default function SkeletonTarjetas({
  tarjetas = 3,
  lineas = 2,
  etiqueta = 'Cargando datos…',
}) {
  const cantTarjetas = Math.max(1, tarjetas);
  const cantLineas = Math.max(1, lineas);

  return (
    <div role="status" aria-busy="true" className="space-y-2">
      <span className="sr-only">{etiqueta}</span>
      {Array.from({ length: cantTarjetas }).map((_, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-1/2 animate-pulse rounded bg-slate-800" />
              {Array.from({ length: cantLineas }).map((_, l) => (
                <div
                  key={l}
                  className={`h-3 animate-pulse rounded bg-slate-800/70 ${
                    l === cantLineas - 1 ? 'w-1/3' : 'w-3/4'
                  }`}
                />
              ))}
            </div>
            <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-slate-800/70" />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <div className="h-4 w-24 animate-pulse rounded bg-slate-800" />
            <div className="h-8 w-28 animate-pulse rounded-xl bg-slate-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}
