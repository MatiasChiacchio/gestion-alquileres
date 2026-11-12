import { memo } from 'react';
import { HandCoins, Mail } from 'lucide-react';
import { conceptoLegible, desgloseExpensasCobro, esDeposito, formatearDireccionCobro, formatearFecha } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

// Badge `shrink-0`: en la tarjeta mobile el texto largo del inquilino cede
// espacio (`min-w-0`) antes que la píldora de estado, que nunca se parte.
const CLASE_BASE_BADGE = 'inline-block shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums';
const CLASE_BADGE_AL_DIA = `${CLASE_BASE_BADGE} border-emerald-800/60 bg-emerald-950/60 text-emerald-400`;
const CLASE_BADGE_PROXIMO = `${CLASE_BASE_BADGE} border-amber-800/60 bg-amber-950/60 text-amber-400`;
const CLASE_BADGE_MORA = `${CLASE_BASE_BADGE} border-rose-800/60 bg-rose-950/60 text-rose-400`;
// Alta en curso: canon impago del mes de carga, sin mora retroactiva.
const CLASE_BADGE_ALTA = `${CLASE_BASE_BADGE} border-sky-800/60 bg-sky-950/60 text-sky-300`;
// Concepto del cobro: violeta para la garantía, gris para el canon mensual.
const CLASE_BADGE_CONCEPTO_DEPOSITO = `${CLASE_BASE_BADGE} border-violet-800/60 bg-violet-950/60 text-violet-300`;
const CLASE_BADGE_CONCEPTO_ALQUILER = `${CLASE_BASE_BADGE} border-slate-700 bg-slate-800/80 text-slate-300`;

// Clave única de fila: un contrato puede traer canon + depósito juntos.
// Nunca es undefined: tolera filas incompletas sin romper el listado.
const claveCobroPendiente = (item, indice = 0) =>
  `${item?.contrato_id ?? `s-c-${indice}`}-${String(item?.concepto ?? 'ALQUILER').toUpperCase()}-${item?.periodo ?? 'sp'}`;

// Badge de concepto: distingue la garantía del canon mensual.
const badgeConceptoCobro = (item) => {
  if (!item) return null;
  return esDeposito(item)
    ? <span className={CLASE_BADGE_CONCEPTO_DEPOSITO}>{conceptoLegible('DEPOSITO')}</span>
    : <span className={CLASE_BADGE_CONCEPTO_ALQUILER}>{conceptoLegible('ALQUILER')}</span>;
};

// Días que quedan hasta el vencimiento (negativo si ya venció).
const diasHastaVencimiento = (fechaVencimiento) => {
  if (!fechaVencimiento) return null;
  const [anio, mes, dia] = String(fechaVencimiento).split('-').map(Number);
  if (!anio || !mes || !dia) return null;
  const venc = new Date(anio, mes - 1, dia);
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  venc.setHours(0, 0, 0, 0);
  return Math.round((venc - hoy) / 86400000);
};

// Badge operativo: la garantía no tiene vencimiento ni mora (badge propio);
// el canon conserva verde al día, amarillo próximo (≤2 días), rojo en mora.
// Los contratos cargados en el mes (onboarding) no devengan mora previa al
// alta: se distinguen para que el operador no los lea como morosos.
const badgeMoraCobro = (item) => {
  if (!item) return null;
  if (esDeposito(item)) {
    return (
      <span className={CLASE_BADGE_CONCEPTO_DEPOSITO}>
        Depósito pendiente · sin mora
      </span>
    );
  };
  const diasRetraso = Number(item.dias_retraso) || 0;
  const interes = Number(item.interes_mora_estimado) || 0;
  if (diasRetraso > 0) {
    return (
      <span className={CLASE_BADGE_MORA}>
        En mora · {diasRetraso} d · +{formatCurrency(interes)}
      </span>
    );
  }
  if (item.exento_mora_retroactiva) {
    return (
      <span
        className={CLASE_BADGE_ALTA}
        title="Contrato cargado este mes: no se cobra mora por días previos al alta. Si el mes ya fue cobrado fuera del sistema, registralo con Cobrar (sin recargo)."
      >
        Alta en curso · mora desde {formatearFecha(item.mora_desde)}
      </span>
    );
  }
  const restantes = diasHastaVencimiento(item.fecha_vencimiento);
  if (restantes !== null && restantes <= 2) {
    const etiqueta = restantes <= 0 ? 'Vence hoy' : restantes === 1 ? 'Vence en 1 día' : `Vence en ${restantes} días`;
    return <span className={CLASE_BADGE_PROXIMO}>{etiqueta}</span>;
  }
  return <span className={CLASE_BADGE_AL_DIA}>Al día</span>;
};

// Celda de saldo con desglose canon / expensas / total cuando el
// contrato tiene expensas. Sin expensas conserva el importe único.
const celdaSaldoDesglosado = (item) => {
  const desglose = desgloseExpensasCobro(item);
  if (!desglose) {
    return <span>{formatCurrency(item?.saldo_pendiente)}</span>;
  }
  const etiquetaCanon = desglose.esProporcional ? 'Canon proporcional' : 'Canon';
  return (
    <span className="block">
      <span className="block">{formatCurrency(item?.saldo_pendiente)}</span>
      <span className="mt-0.5 block text-xs font-normal text-slate-400">
        {etiquetaCanon}: {formatCurrency(desglose.canon)} · Expensas: {formatCurrency(desglose.expensas)}
      </span>
      {desglose.esProporcional && desglose.diasOcupados && desglose.diasMes && (
        <span className="block text-xs font-normal text-slate-400">
          Proporcional {desglose.diasOcupados}/{desglose.diasMes} días
        </span>
      )}
    </span>
  );
};

// Botón "Recordar" (email con enlace de pago online). Filas incompletas o
// garantía sin vencimiento mensual: sin recordatorio.
const botonRecordatorio = (item, onRecordatorio, enviandoRecordatorioId) => {
  if (!item || esDeposito(item)) return null;
  const email = (item?.inquilino_email || '').trim();
  const nombre = item?.inquilino_nombre || 'el inquilino';
  const enviando = enviandoRecordatorioId === item?.contrato_id;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onRecordatorio?.(item); }}
      disabled={!email || enviando}
      title={email ? `Enviar recordatorio a ${email}` : 'Inquilino sin email registrado'}
      aria-label={email ? `Enviar recordatorio a ${nombre}` : 'Inquilino sin email registrado'}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-1.5 text-sm font-medium text-slate-300 transition-all duration-150 hover:bg-slate-800/80 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:opacity-40 motion-safe:active:scale-[0.97]"
    >
      <Mail size={16} aria-hidden="true" />
      {enviando ? 'Enviando...' : 'Recordar'}
    </button>
  );
};

// "Cobrar": CTA primario de la fila (sin kebab menu para una sola acción).
const botonCobrar = (item, onCobrar, cobrandoContratoId, claseExtra = '') => (
  <button
    type="button"
    onClick={(e) => { e.stopPropagation(); onCobrar?.(item); }}
    disabled={cobrandoContratoId === item?.contrato_id}
    title={`Cobrar a ${item?.inquilino_nombre || 'el inquilino'}`}
    aria-label={`Cobrar a ${item?.inquilino_nombre || 'el inquilino'}`}
    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all duration-150 hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-wait disabled:opacity-50 motion-safe:active:scale-[0.97] ${claseExtra}`}
  >
    <HandCoins size={16} aria-hidden="true" />
    {cobrandoContratoId === item?.contrato_id ? 'Abriendo...' : 'Cobrar'}
  </button>
);

// Fila de la tabla (md+). `memo`: solo se vuelve a renderizar si cambian sus
// datos o el estado de carga de esa fila puntual; los callbacks llegan
// estables desde la página (`useCallback`).
const FilaCobroPendiente = memo(function FilaCobroPendiente({
  item,
  onCobrar,
  cobrandoContratoId,
  onRecordatorio,
  enviandoRecordatorioId,
}) {
  return (
    <tr className="border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30">
      <td className="px-4 py-3">
        <p className="font-semibold text-slate-100">{item.inquilino_nombre || 'Inquilino sin nombre'}</p>
        <p className="text-xs text-slate-400">{item.inquilino_telefono ?? 'Sin teléfono'}</p>
      </td>
      <td className="px-4 py-3 text-slate-300">{formatearDireccionCobro(item)}</td>
      <td className="whitespace-nowrap px-4 py-3 text-center">{badgeConceptoCobro(item)}</td>
      <td className="whitespace-nowrap px-4 py-3 text-center text-slate-300">
        {esDeposito(item) ? (
          <p className="text-xs text-slate-400">Sin vencimiento</p>
        ) : (
          <>
            <p className="font-medium">{formatearFecha(item.fecha_vencimiento)}</p>
            <p className="text-xs text-slate-400">Día {item.dia_pago ?? 10} pactado</p>
          </>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 pr-6 text-right font-bold tabular-nums text-slate-100">
        {celdaSaldoDesglosado(item)}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-center">{badgeMoraCobro(item)}</td>
      <td className="whitespace-nowrap px-4 py-3">
        <div className="flex items-center justify-end gap-2">
          {botonRecordatorio(item, onRecordatorio, enviandoRecordatorioId)}
          {botonCobrar(item, onCobrar, cobrandoContratoId)}
        </div>
      </td>
    </tr>
  );
});

// Tarjeta (mobile). Misma memoización que la fila de escritorio.
const TarjetaCobroPendiente = memo(function TarjetaCobroPendiente({
  item,
  onCobrar,
  cobrandoContratoId,
  onRecordatorio,
  enviandoRecordatorioId,
}) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-slate-100">{item.inquilino_nombre || 'Inquilino sin nombre'}</p>
          <p className="text-xs text-slate-400">
            {formatearDireccionCobro(item)}
            {esDeposito(item)
              ? ' · Depósito en garantía'
              : ` · Vence ${formatearFecha(item.fecha_vencimiento)} (día ${item.dia_pago})`}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {badgeConceptoCobro(item)}
          {badgeMoraCobro(item)}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold tabular-nums text-slate-100">{celdaSaldoDesglosado(item)}</span>
        <div className="flex flex-wrap items-center gap-2">
          {botonRecordatorio(item, onRecordatorio, enviandoRecordatorioId)}
          {botonCobrar(item, onCobrar, cobrandoContratoId)}
        </div>
      </div>
    </div>
  );
});

// Tabla operativa de cobros pendientes del mes: inquilino, propiedad,
// vencimiento, saldo, mora y acciones "Recordar" (email con enlace de
// pago online) + "Cobrar". Sin lógica de carga.
export default function TablaCobrosPendientes({
  lista,
  onCobrar = null,
  cobrandoContratoId = null,
  onRecordatorio = null,
  enviandoRecordatorioId = null,
}) {
  // Filas seguras: tolera lista ausente o con huecos sin romper el árbol.
  const filasSeguras = Array.isArray(lista) ? lista.filter(Boolean) : [];

  return (
    <>
      <div
        role="region"
        aria-label="Cobros pendientes del período"
        tabIndex={0}
        className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
      >
        <table className="w-full divide-y divide-slate-800/40 text-sm">
          <thead className="bg-slate-950/40">
              <tr className="divide-x divide-slate-700/40">
                <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Inquilino</th>
                <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Propiedad</th>
                <th scope="col" className="w-44 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Concepto</th>
                <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Vencimiento</th>
                <th scope="col" className="w-36 px-4 py-3 pr-6 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Saldo pendiente</th>
                <th scope="col" className="w-52 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Estado / Mora</th>
                <th scope="col" className="w-32 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Acción</th>
              </tr>
            </thead>
            <tbody>
              {filasSeguras.map((item, indice) => (
                <FilaCobroPendiente
                  key={claveCobroPendiente(item, indice)}
                  item={item}
                  onCobrar={onCobrar}
                  cobrandoContratoId={cobrandoContratoId}
                  onRecordatorio={onRecordatorio}
                  enviandoRecordatorioId={enviandoRecordatorioId}
                />
              ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {filasSeguras.map((item, indice) => (
          <TarjetaCobroPendiente
            key={claveCobroPendiente(item, indice)}
            item={item}
            onCobrar={onCobrar}
            cobrandoContratoId={cobrandoContratoId}
            onRecordatorio={onRecordatorio}
            enviandoRecordatorioId={enviandoRecordatorioId}
          />
        ))}
      </div>
    </>
  );
}
