/**
 * Placeholder de carga para listados tabulares.
 *
 * Replica la estructura responsive real de las tablas del proyecto —tabla en
 * `md+` y tarjetas apiladas en mobile— para que no haya salto de layout al
 * llegar los datos.
 *
 * Accesibilidad: expone un único `role="status"` con `aria-busy` y un texto
 * `.sr-only` para lectores de pantalla; las barras decorativas quedan
 * `aria-hidden` para no generar ruido.
 *
 * @param {number} filas        Cantidad de filas placeholder (default 5).
 * @param {number} columnas     Cantidad de columnas de la tabla (default 5).
 * @param {string} etiqueta     Texto para lectores de pantalla.
 * @param {boolean} responsive  Si es false, omite las tarjetas de mobile
 *                              (páginas que solo tienen tabla).
 */
const ANCHOS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-1/3', 'w-2/5', 'w-1/2'];

export default function SkeletonTabla({
  filas = 5,
  columnas = 5,
  etiqueta = 'Cargando datos…',
  responsive = true,
}) {
  const cantColumnas = Math.max(1, Math.min(columnas, 12));
  const cantFilas = Math.max(1, filas);

  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{etiqueta}</span>

      {/* Tabla (md+) */}
      <div
        aria-hidden="true"
        className="hidden w-full overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md md:block"
      >
        <table className="w-full divide-y divide-slate-800/40 text-sm">
          <thead className="bg-slate-950/40">
            <tr className="divide-x divide-slate-700/40">
              {Array.from({ length: cantColumnas }).map((_, c) => (
                <th key={c} scope="col" className="px-4 py-3">
                  <div className="h-3 w-20 animate-pulse rounded bg-slate-800" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: cantFilas }).map((_, f) => (
              <tr key={f} className="border-b border-slate-800/70 last:border-b-0">
                {Array.from({ length: cantColumnas }).map((_, c) => (
                  <td key={c} className="px-4 py-3">
                    <div
                      className={`h-4 animate-pulse rounded bg-slate-800/70 ${ANCHOS[(f + c) % ANCHOS.length]}`}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Tarjetas (mobile) */}
      {responsive && (
        <div aria-hidden="true" className="space-y-2 md:hidden">
          {Array.from({ length: Math.min(cantFilas, 4) }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-4 w-1/2 animate-pulse rounded bg-slate-800" />
                  <div className="h-3 w-3/4 animate-pulse rounded bg-slate-800/70" />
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
      )}
    </div>
  );
}
