// Badge de estado reutilizable con punto pulsante sutil (solo Tailwind).
// El halo usa `animate-ping` atenuado + `motion-safe:` para accesibilidad.

const ESTILOS_POR_TONO = {
  verde: {
    pill: 'border-emerald-800/60 bg-emerald-950/60 text-emerald-400',
    punto: 'bg-emerald-400',
    halo: 'bg-emerald-400',
  },
  ambar: {
    pill: 'border-amber-800/60 bg-amber-950/60 text-amber-400',
    punto: 'bg-amber-400',
    halo: 'bg-amber-400',
  },
  rojo: {
    pill: 'border-rose-800/60 bg-rose-950/60 text-rose-400',
    punto: 'bg-rose-400',
    halo: 'bg-rose-400',
  },
  azul: {
    pill: 'border-sky-800/60 bg-sky-950/60 text-sky-400',
    punto: 'bg-sky-400',
    halo: 'bg-sky-400',
  },
  violeta: {
    pill: 'border-violet-800/60 bg-violet-950/60 text-violet-400',
    punto: 'bg-violet-400',
    halo: 'bg-violet-400',
  },
  gris: {
    pill: 'border-slate-700 bg-slate-800 text-slate-300',
    punto: 'bg-slate-400',
    halo: 'bg-slate-400',
  },
};

export default function BadgeEstado({
  texto,
  tono = 'gris',
  pulsante = false,
  conPunto = true,
  className = '',
}) {
  const estilos = ESTILOS_POR_TONO[tono] ?? ESTILOS_POR_TONO.gris;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium ${estilos.pill} ${className}`}
    >
      {conPunto && (
        <span aria-hidden="true" className="relative flex h-2 w-2 shrink-0">
          {pulsante && (
            <span
              className={`absolute inline-flex h-full w-full rounded-full opacity-60 motion-safe:animate-ping ${estilos.halo}`}
            />
          )}
          <span
            className={`relative inline-flex h-2 w-2 rounded-full ${estilos.punto} ${
              pulsante ? 'motion-safe:animate-pulse' : ''
            }`}
          />
        </span>
      )}
      {texto}
    </span>
  );
}
