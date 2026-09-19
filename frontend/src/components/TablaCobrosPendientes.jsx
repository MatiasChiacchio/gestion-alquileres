import { HandCoins, Mail } from 'lucide-react';
import { formatearFecha } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const CLASE_BASE_BADGE = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums';
const CLASE_BADGE_AL_DIA = `${CLASE_BASE_BADGE} border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
const CLASE_BADGE_PROXIMO = `${CLASE_BASE_BADGE} border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400`;
const CLASE_BADGE_MORA = `${CLASE_BASE_BADGE} border-red-300 bg-red-100 text-red-800 dark:border-red-800/60 dark:bg-red-950/60 dark:text-red-400`;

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

// Badge operativo: verde al día, amarillo próximo a vencer (≤2 días), rojo en mora.
export const badgeMoraCobro = (item) => {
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

// Tabla operativa de cobros pendientes del mes: inquilino, propiedad,
// vencimiento, saldo, mora y acciones "Cobrar" + recordatorio por email.
// Sin lógica de carga.
export default function TablaCobrosPendientes({
  lista,
  onCobrar,
  cobrandoContratoId = null,
  onRecordatorio,
  enviandoRecordatorioId = null,
}) {
  const botonRecordatorio = (item) => {
    const email = (item.inquilino_email || '').trim();
    const enviando = enviandoRecordatorioId === item.contrato_id;
    return (
      <button
        type="button"
        onClick={() => onRecordatorio?.(item)}
        disabled={!email || enviando}
        title={email ? `Enviar recordatorio a ${email}` : 'Inquilino sin email registrado'}
        aria-label={email ? `Enviar recordatorio a ${item.inquilino_nombre}` : 'Inquilino sin email registrado'}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 shadow-sm transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/40 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Mail size={16} />
        {enviando ? 'Enviando...' : 'Recordar'}
      </button>
    );
  };
  return (
    <>
      <div className="hidden w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm md:block">
        <table className="w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
          <thead className="bg-slate-100/80 dark:bg-slate-950/50">
            <tr>
              <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Inquilino</th>
              <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Propiedad</th>
              <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Vencimiento</th>
              <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Saldo pendiente</th>
              <th scope="col" className="w-52 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Estado / Mora</th>
              <th scope="col" className="w-32 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
            {lista.map((item) => (
              <tr key={item.contrato_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                <td className="px-4 py-3">
                  <p className="font-semibold text-gray-900 dark:text-slate-100">{item.inquilino_nombre}</p>
                  <p className="text-xs text-gray-500 dark:text-slate-400">{item.inquilino_telefono ?? 'Sin teléfono'}</p>
                </td>
                <td className="px-4 py-3 text-gray-700 dark:text-slate-300">{item.propiedad_direccion}</td>
                <td className="whitespace-nowrap px-4 py-3 text-center text-gray-700 dark:text-slate-300">
                  <p className="font-medium">{formatearFecha(item.fecha_vencimiento)}</p>
                  <p className="text-xs text-gray-500 dark:text-slate-400">Día {item.dia_pago} pactado</p>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-slate-100">
                  {formatCurrency(item.saldo_pendiente)}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-center">{badgeMoraCobro(item)}</td>
                <td className="whitespace-nowrap px-4 py-3">
                  <div className="flex justify-end gap-2">
                    {botonRecordatorio(item)}
                    <button
                      type="button"
                      onClick={() => onCobrar?.(item)}
                      disabled={cobrandoContratoId === item.contrato_id}
                      title={`Cobrar a ${item.inquilino_nombre}`}
                      aria-label={`Cobrar a ${item.inquilino_nombre}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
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
        {lista.map((item) => (
          <div key={item.contrato_id} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-3 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-bold text-gray-900 dark:text-slate-100">{item.inquilino_nombre}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  {item.propiedad_direccion} · Vence {formatearFecha(item.fecha_vencimiento)} (día {item.dia_pago})
                </p>
              </div>
              {badgeMoraCobro(item)}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-gray-900 dark:text-slate-100">{formatCurrency(item.saldo_pendiente)}</span>
              <div className="flex flex-wrap items-center gap-2">
                {botonRecordatorio(item)}
                <button
                  type="button"
                  onClick={() => onCobrar?.(item)}
                  disabled={cobrandoContratoId === item.contrato_id}
                  aria-label={`Cobrar a ${item.inquilino_nombre}`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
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
