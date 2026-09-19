import { Edit, ReceiptText, Trash2 } from 'lucide-react';
import {
  formatearFecha,
  medioLegible,
  periodoCorto,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import { formatearDireccionCompleta } from '../utils/propiedades.js';

const CLASE_BASE_BADGE = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums';
const CLASE_BADGE_TOTAL = `${CLASE_BASE_BADGE} border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
const CLASE_BADGE_CUENTA = `${CLASE_BASE_BADGE} border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400`;

// Tabla de pagos compartida (mes en curso e historial): mismas columnas,
// mora, badges de estado y acciones. Sin lógica de carga ni modales.
export default function TablaPagos({
  lista,
  contratoPorId = {},
  inquilinoPorId = {},
  propiedadPorId = {},
  estadoPagoPorId = {},
  isAdmin = false,
  eliminandoId = null,
  onComprobante,
  onEditar,
  onEliminar,
}) {
  const nombreLocatario = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Contrato #${pago.contrato_id}`;
  };

  const direccion = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
    return propiedad ? formatearDireccionCompleta(propiedad) : '—';
  };

  const badgeEstado = (pago) => {
    const estado = estadoPagoPorId[pago.id];
    if (!estado || !(estado.canon > 0)) return <span className="text-xs text-gray-400 dark:text-slate-500">—</span>;
    return estado.acumulado >= estado.canon ? (
      <span className={CLASE_BADGE_TOTAL}>Total</span>
    ) : (
      <span className={CLASE_BADGE_CUENTA}>
        A cuenta / Resta {formatCurrency(estado.canon - estado.acumulado)}
      </span>
    );
  };

  const celdaMora = (pago) => {
    const interes = Number(pago.interes_mora) || 0;
    const dias = Number(pago.dias_retraso) || 0;
    if (!(interes > 0)) {
      return <span className="text-xs text-gray-400 dark:text-slate-500">Sin mora</span>;
    }
    return (
      <span className={CLASE_BADGE_CUENTA}>
        +{formatCurrency(interes)} · {dias} d.
      </span>
    );
  };

  const resolverRelaciones = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    return {
      pago,
      contrato,
      inquilino: contrato ? inquilinoPorId[contrato.inquilino_id] : null,
      propiedad: contrato ? propiedadPorId[contrato.propiedad_id] : null,
    };
  };

  const claseBoton = 'rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800';

  const botones = (pago) => (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => onComprobante?.(resolverRelaciones(pago))}
        title="Comprobante"
        aria-label={`Ver comprobante del pago ${pago.id}`}
        className={`${claseBoton} text-blue-700 dark:text-emerald-400`}
      >
        <ReceiptText size={16} />
      </button>
      <button
        type="button"
        onClick={() => onEditar?.(pago)}
        title="Editar"
        aria-label={`Editar pago ${pago.id}`}
        className={`${claseBoton} text-gray-700 dark:text-slate-300`}
      >
        <Edit size={16} />
      </button>
      {isAdmin && (
        <button
          type="button"
          onClick={() => onEliminar?.(pago)}
          disabled={eliminandoId === pago.id}
          title="Eliminar"
          aria-label={`Eliminar pago ${pago.id}`}
          className={`${claseBoton} text-red-700 dark:text-rose-400 disabled:opacity-50`}
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  );

  return (
    <>
      <div className="hidden w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm md:block">
        <table className="w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
          <thead className="bg-slate-100/80 dark:bg-slate-950/50">
            <tr>
              <th scope="col" className="w-28 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400"># Recibo</th>
              <th scope="col" className="min-w-[240px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Locatario e inmueble</th>
              <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Período</th>
              <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Importe</th>
              <th scope="col" className="w-40 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Mora</th>
              <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Medio</th>
              <th scope="col" className="w-48 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Estado</th>
              <th scope="col" className="w-44 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
            {lista.map((pago) => (
              <tr key={pago.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                <td className="whitespace-nowrap px-4 py-3 text-center">
                  <p className="font-bold text-gray-900 dark:text-slate-100">#{pago.id}</p>
                  <p className="text-xs text-gray-500 dark:text-slate-400">{formatearFecha(pago.fecha_pago)}</p>
                </td>
                <td className="px-4 py-3">
                  <p className="font-semibold text-gray-900 dark:text-slate-100">{nombreLocatario(pago)}</p>
                  <p className="text-xs text-gray-500 dark:text-slate-400">{direccion(pago)}</p>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-center text-gray-700 dark:text-slate-300">{periodoCorto(pago.periodo)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-slate-100">
                  {formatCurrency(pago.monto)}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-center">{celdaMora(pago)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-center">
                  <span className="inline-block rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {medioLegible(pago.medio_pago)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-center">{badgeEstado(pago)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex justify-end">{botones(pago)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {lista.map((pago) => (
          <div key={pago.id} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-3 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-gray-900 dark:text-slate-100">#{pago.id} · {nombreLocatario(pago)}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  {direccion(pago)} · {periodoCorto(pago.periodo)} · {medioLegible(pago.medio_pago)}
                </p>
              </div>
              {badgeEstado(pago)}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-gray-900 dark:text-slate-100">{formatCurrency(pago.monto)}</span>
              {celdaMora(pago)}
              {botones(pago)}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
