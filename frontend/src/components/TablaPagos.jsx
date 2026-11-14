import { memo } from 'react';
import { SquarePen, ReceiptText, Trash } from 'lucide-react';
import ActionMenu from './ui/ActionMenu.jsx';
import {
  conceptoLegible,
  esDeposito,
  formatearFecha,
  medioLegible,
  periodoCorto,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import { formatearDireccionCompleta } from '../utils/propiedades.js';

const CLASE_BASE_BADGE = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums';
const CLASE_BADGE_TOTAL = `${CLASE_BASE_BADGE} border-emerald-800/60 bg-emerald-950/60 text-emerald-400`;
const CLASE_BADGE_CUENTA = `${CLASE_BASE_BADGE} border-amber-800/60 bg-amber-950/60 text-amber-400`;
// Concepto del cobro: violeta para la garantía, gris para el canon mensual.
const CLASE_BADGE_CONCEPTO_DEPOSITO = `${CLASE_BASE_BADGE} border-violet-800/60 bg-violet-950/60 text-violet-300`;
const CLASE_BADGE_CONCEPTO_ALQUILER = `${CLASE_BASE_BADGE} border-slate-700 bg-slate-800/80 text-slate-300`;

// Badge de concepto: distingue la garantía del canon mensual.
const badgeConcepto = (pago) => {
  if (!pago) return null;
  return esDeposito(pago)
    ? <span className={CLASE_BADGE_CONCEPTO_DEPOSITO}>{conceptoLegible('DEPOSITO')}</span>
    : <span className={CLASE_BADGE_CONCEPTO_ALQUILER}>{conceptoLegible('ALQUILER')}</span>;
};

/* ------------------------------------------------------------------ *
 * Helpers puros de fila: reciben los mapas por parámetro para poder
 * mover la fila a un componente `memo` sin perder legibilidad.
 * ------------------------------------------------------------------ */

const nombreLocatario = (pago, contratoPorId, inquilinoPorId) => {
  if (!pago) return '—';
  const contrato = contratoPorId[pago?.contrato_id];
  const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
  return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Contrato #${pago.contrato_id}`;
};

const direccion = (pago, contratoPorId, propiedadPorId) => {
  if (!pago) return '—';
  const contrato = contratoPorId[pago?.contrato_id];
  const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
  return propiedad ? formatearDireccionCompleta(propiedad) : '—';
};

const badgeEstado = (pago, estadoPagoPorId) => {
  if (!pago) return <span className="text-xs text-slate-500">—</span>;
  // La garantía no integra el RF05 del canon: estado propio violeta.
  if (esDeposito(pago)) {
    return <span className={CLASE_BADGE_CONCEPTO_DEPOSITO}>Garantía cobrada</span>;
  }
  const estado = (estadoPagoPorId ?? {})[pago?.id];
  if (!estado || !(estado.canon > 0)) return <span className="text-xs text-slate-500">—</span>;
  return estado.acumulado >= estado.canon ? (
    <span className={CLASE_BADGE_TOTAL}>Total</span>
  ) : (
    <span className={CLASE_BADGE_CUENTA}>
      A cuenta / Resta {formatCurrency(estado.canon - estado.acumulado)}
    </span>
  );
};

const celdaMora = (pago) => {
  const interes = Number(pago?.interes_mora) || 0;
  const dias = Number(pago?.dias_retraso) || 0;
  if (!(interes > 0)) {
    return <span className="text-xs text-slate-500">Sin mora</span>;
  }
  return (
    <span className={CLASE_BADGE_CUENTA}>
      +{formatCurrency(interes)} · {dias} d.
    </span>
  );
};

const resolverRelaciones = (pago, contratoPorId, inquilinoPorId, propiedadPorId) => {
  if (!pago) return { pago: null, contrato: null, inquilino: null, propiedad: null };
  const contrato = contratoPorId[pago?.contrato_id];
  return {
    pago,
    contrato,
    inquilino: contrato ? inquilinoPorId[contrato.inquilino_id] : null,
    propiedad: contrato ? propiedadPorId[contrato.propiedad_id] : null,
  };
};

const botones = (pago, {
  contratoPorId,
  inquilinoPorId,
  propiedadPorId,
  isAdmin,
  eliminandoId,
  onComprobante,
  onEditar,
  onEliminar,
}) => (
  <ActionMenu
    etiquetaAria={`Abrir menú de acciones del pago ${pago?.id ?? 'desconocido'}`}
    acciones={[
      {
        label: 'Ver comprobante',
        icon: <ReceiptText size={16} />,
        onClick: () => onComprobante?.(resolverRelaciones(pago, contratoPorId, inquilinoPorId, propiedadPorId)),
      },
      {
        label: 'Editar',
        icon: <SquarePen size={16} />,
        onClick: () => onEditar?.(pago),
      },
      {
        label: 'Eliminar',
        icon: <Trash size={16} />,
        onClick: () => onEliminar?.(pago),
        variant: 'danger',
        hidden: !isAdmin,
        disabled: eliminandoId === pago?.id,
      },
    ]}
  />
);

// Fila de la tabla (md+). `memo`: solo se vuelve a renderizar si cambian el
// pago, los mapas de relaciones o el estado de eliminación de esa fila. Los
// mapas llegan de `useMemo` y los callbacks de `useState`/`useCallback`.
const FilaPago = memo(function FilaPago({
  pago,
  contratoPorId,
  inquilinoPorId,
  propiedadPorId,
  estadoPagoPorId,
  isAdmin,
  eliminandoId,
  onComprobante,
  onEditar,
  onEliminar,
}) {
  return (
    <tr className="border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30">
      <td className="whitespace-nowrap px-4 py-3 text-center">
        <p className="font-bold text-slate-100">#{pago?.id ?? '—'}</p>
        <p className="text-xs text-slate-400">{formatearFecha(pago?.fecha_pago)}</p>
      </td>
      <td className="px-4 py-3">
        <p className="font-semibold text-slate-100">{nombreLocatario(pago, contratoPorId, inquilinoPorId)}</p>
        <p className="text-xs text-slate-400">{direccion(pago, contratoPorId, propiedadPorId)}</p>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-center">{badgeConcepto(pago)}</td>
      <td className="whitespace-nowrap px-4 py-3 text-center text-slate-300">{periodoCorto(pago?.periodo)}</td>
      <td className="whitespace-nowrap px-4 py-3 pr-6 text-right font-bold tabular-nums text-slate-100">
        {formatCurrency(pago?.monto)}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-center">{celdaMora(pago)}</td>
      <td className="whitespace-nowrap px-4 py-3 text-center">
        <span className="inline-block rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
          {medioLegible(pago?.medio_pago)}
        </span>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-center">{badgeEstado(pago, estadoPagoPorId)}</td>
      <td className="whitespace-nowrap px-4 py-3 pr-6">
        <div className="flex justify-end">
          {botones(pago, { contratoPorId, inquilinoPorId, propiedadPorId, isAdmin, eliminandoId, onComprobante, onEditar, onEliminar })}
        </div>
      </td>
    </tr>
  );
});

// Tarjeta (mobile). Misma memoización que la fila de escritorio.
const TarjetaPago = memo(function TarjetaPago({
  pago,
  contratoPorId,
  inquilinoPorId,
  propiedadPorId,
  estadoPagoPorId,
  isAdmin,
  eliminandoId,
  onComprobante,
  onEditar,
  onEliminar,
}) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-slate-100">#{pago?.id ?? '—'} · {nombreLocatario(pago, contratoPorId, inquilinoPorId)}</p>
          <p className="text-xs text-slate-400">
            {direccion(pago, contratoPorId, propiedadPorId)} · {periodoCorto(pago?.periodo)} · {medioLegible(pago?.medio_pago)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {badgeConcepto(pago)}
          {badgeEstado(pago, estadoPagoPorId)}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-slate-100">{formatCurrency(pago?.monto)}</span>
        {celdaMora(pago)}
        {botones(pago, { contratoPorId, inquilinoPorId, propiedadPorId, isAdmin, eliminandoId, onComprobante, onEditar, onEliminar })}
      </div>
    </div>
  );
});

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
  // Filas seguras: tolera lista ausente o con huecos sin romper el árbol.
  const filasSeguras = Array.isArray(lista) ? lista.filter(Boolean) : [];

  return (
    <>
      <div
        role="region"
        aria-label="Listado de pagos"
        tabIndex={0}
        className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
      >
        <table className="w-full divide-y divide-slate-800/40 text-sm">
          <thead className="bg-slate-950/40">
              <tr className="divide-x divide-slate-700/40">
                <th scope="col" className="w-28 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-400"># Recibo</th>
                <th scope="col" className="min-w-[240px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Locatario e inmueble</th>
                <th scope="col" className="w-44 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Concepto</th>
                <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Período</th>
              <th scope="col" className="w-36 px-4 py-3 pr-6 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Importe</th>
              <th scope="col" className="w-40 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Mora</th>
              <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Medio</th>
              <th scope="col" className="w-48 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Estado</th>
              <th scope="col" className="w-44 px-4 py-3 pr-6 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {filasSeguras.map((pago, indice) => (
              <FilaPago
                key={pago?.id ?? `pago-${indice}`}
                pago={pago}
                contratoPorId={contratoPorId}
                inquilinoPorId={inquilinoPorId}
                propiedadPorId={propiedadPorId}
                estadoPagoPorId={estadoPagoPorId}
                isAdmin={isAdmin}
                eliminandoId={eliminandoId}
                onComprobante={onComprobante}
                onEditar={onEditar}
                onEliminar={onEliminar}
              />
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {filasSeguras.map((pago, indice) => (
          <TarjetaPago
            key={pago?.id ?? `pago-${indice}`}
            pago={pago}
            contratoPorId={contratoPorId}
            inquilinoPorId={inquilinoPorId}
            propiedadPorId={propiedadPorId}
            estadoPagoPorId={estadoPagoPorId}
            isAdmin={isAdmin}
            eliminandoId={eliminandoId}
            onComprobante={onComprobante}
            onEditar={onEditar}
            onEliminar={onEliminar}
          />
        ))}
      </div>
    </>
  );
}
