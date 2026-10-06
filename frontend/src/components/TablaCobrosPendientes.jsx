import { HandCoins, Link2, Mail } from 'lucide-react';
import { conceptoLegible, desgloseExpensasCobro, esDeposito, formatearFecha } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const CLASE_BASE_BADGE = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums';
const CLASE_BADGE_AL_DIA = `${CLASE_BASE_BADGE} border-emerald-800/60 bg-emerald-950/60 text-emerald-400`;
const CLASE_BADGE_PROXIMO = `${CLASE_BASE_BADGE} border-amber-800/60 bg-amber-950/60 text-amber-400`;
const CLASE_BADGE_MORA = `${CLASE_BASE_BADGE} border-rose-800/60 bg-rose-950/60 text-rose-400`;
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
        <span className="block text-xs font-normal text-slate-500">
          Proporcional {desglose.diasOcupados}/{desglose.diasMes} días
        </span>
      )}
    </span>
  );
};

// Tabla operativa de cobros pendientes del mes: inquilino, propiedad,
// vencimiento, saldo, mora y acciones "Cobrar" + recordatorio por email
// + enlace de Mercado Pago (solo canon mensual con período).
// Sin lógica de carga.
export default function TablaCobrosPendientes({
  lista,
  onCobrar = null,
  cobrandoContratoId = null,
  onRecordatorio = null,
  enviandoRecordatorioId = null,
  onLinkMP = null,
}) {
  const botonLinkMP = (item) => {
    // Solo canon mensual con período: la garantía V1 no usa Mercado Pago.
    // Sin handler no se renderiza el botón (nunca se invoca undefined).
    if (!item || esDeposito(item) || !item?.periodo) return null;
    if (typeof onLinkMP !== 'function') return null;
    return (
      <button
        type="button"
        onClick={() => onLinkMP(item)}
        title={`Generar enlace de Mercado Pago para ${item.inquilino_nombre}`}
        aria-label={`Generar enlace de Mercado Pago para ${item.inquilino_nombre}`}
        className="inline-flex items-center gap-1.5 rounded-xl border border-sky-800/60 bg-sky-950/50 px-3 py-1.5 text-sm font-medium text-sky-300 transition-all hover:bg-sky-900/60"
      >
        <Link2 size={16} />
        Link MP
      </button>
    );
  };
  const botonRecordatorio = (item) => {
    // Filas incompletas o garantía sin vencimiento mensual: sin recordatorio.
    if (!item || esDeposito(item)) return null;
    const email = (item?.inquilino_email || '').trim();
    const enviando = enviandoRecordatorioId === item?.contrato_id;
    return (
      <button
        type="button"
        onClick={() => onRecordatorio?.(item)}
        disabled={!email || enviando}
        title={email ? `Enviar recordatorio a ${email}` : 'Inquilino sin email registrado'}
        aria-label={email ? `Enviar recordatorio a ${item.inquilino_nombre}` : 'Inquilino sin email registrado'}
        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-1.5 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Mail size={16} />
        {enviando ? 'Enviando...' : 'Recordar'}
      </button>
    );
  };
  // Filas seguras: tolera lista ausente o con huecos sin romper el árbol.
  const filasSeguras = Array.isArray(lista) ? lista.filter(Boolean) : [];
  return (
    <>
      <div className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md md:block">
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
                <tr key={claveCobroPendiente(item, indice)} className="border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-100">{item.inquilino_nombre}</p>
                    <p className="text-xs text-slate-400">{item.inquilino_telefono ?? 'Sin teléfono'}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-300">{item.propiedad_direccion}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-center">{badgeConceptoCobro(item)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-center text-slate-300">
                    {esDeposito(item) ? (
                      <p className="text-xs text-slate-500">Sin vencimiento</p>
                    ) : (
                      <>
                        <p className="font-medium">{formatearFecha(item.fecha_vencimiento)}</p>
                        <p className="text-xs text-slate-400">Día {item.dia_pago} pactado</p>
                      </>
                    )}
                  </td>
                <td className="whitespace-nowrap px-4 py-3 pr-6 text-right font-bold tabular-nums text-slate-100">
                  {celdaSaldoDesglosado(item)}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-center">{badgeMoraCobro(item)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex justify-end gap-2">
                    {botonRecordatorio(item)}
                    {botonLinkMP(item)}
                    <button
                      type="button"
                      onClick={() => onCobrar?.(item)}
                      disabled={cobrandoContratoId === item.contrato_id}
                      title={`Cobrar a ${item.inquilino_nombre}`}
                      aria-label={`Cobrar a ${item.inquilino_nombre}`}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
                    >
                      <HandCoins size={16} />
                      {cobrandoContratoId === item.contrato_id ? 'Abriendo...' : 'Cobrar'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {filasSeguras.map((item, indice) => (
          <div key={claveCobroPendiente(item, indice)} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-slate-100">{item.inquilino_nombre}</p>
                <p className="text-xs text-slate-400">
                  {item.propiedad_direccion}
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
                {botonRecordatorio(item)}
                {botonLinkMP(item)}
                <button
                  type="button"
                  onClick={() => onCobrar?.(item)}
                  disabled={cobrandoContratoId === item.contrato_id}
                  aria-label={`Cobrar a ${item.inquilino_nombre}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
                >
                  <HandCoins size={16} />
                  {cobrandoContratoId === item.contrato_id ? 'Abriendo...' : 'Cobrar'}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
