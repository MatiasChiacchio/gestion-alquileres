import { useEffect, useId, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { aplicarAjuste, getAjustesContrato, simularAjuste } from '../../api/contratoService';
import DialogoNativo from '../ui/DialogoNativo.jsx';
import { formatCurrency } from '../../utils/formatters.js';
import { formatearFecha } from '../../utils/pagos.js';

const formatearPeriodoIndice = (periodoISO) => {
  if (!periodoISO) return '—';
  const [anio, mes] = String(periodoISO).slice(0, 10).split('-');
  if (!anio || !mes) return String(periodoISO);
  return `${mes}/${anio}`;
};

function ContenidoModalAjuste({
  contrato,
  nombreInquilino,
  direccionPropiedad,
  onAplicado,
  onCerrar,
}) {
  const idTitulo = useId();
  const [simulacion, setSimulacion] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [aplicando, setAplicando] = useState(false);

  useEffect(() => {
    const controlador = new AbortController();
    let activo = true;
    Promise.all([
      simularAjuste(contrato.id, undefined, { signal: controlador.signal }),
      getAjustesContrato(contrato.id, { signal: controlador.signal }).catch(() => []),
    ])
      .then(([datosSim, datosHist]) => {
        if (!activo) return;
        setSimulacion(datosSim);
        setHistorial(Array.isArray(datosHist) ? datosHist : []);
      })
      .catch((err) => {
        if (!activo || err?.code === 'ERR_CANCELED') return;
        setError(err.response?.data?.error || 'No se pudo simular el ajuste. Intentá de nuevo.');
      })
      .finally(() => {
        if (activo) setCargando(false);
      });
    return () => {
      activo = false;
      controlador.abort();
    };
  }, [contrato.id]);

  const confirmarAplicar = async () => {
    if (!simulacion?.listo_para_aplicar || aplicando) return;
    try {
      setAplicando(true);
      setError(null);
      await aplicarAjuste(contrato.id, simulacion.monto_nuevo);
      onAplicado?.(contrato.id, simulacion.monto_nuevo);
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo aplicar el ajuste. Intentá de nuevo.');
    } finally {
      setAplicando(false);
    }
  };

  return (
    <DialogoNativo
      abierto
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      bloquearCierre={aplicando || cargando}
    >
      <div className="grid max-h-[90vh] w-full gap-3 overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
        <h1 id={idTitulo} className="m-0 text-base font-bold tracking-tight text-slate-100">
          Ajuste trimestral por IPC · Contrato #{contrato.numero ?? contrato.id}
        </h1>
        <p className="m-0 text-xs text-slate-400">
          {nombreInquilino} · {direccionPropiedad}
        </p>
        {cargando && (
          <p role="status" className="m-0 text-sm text-sky-300">Calculando ajuste...</p>
        )}
        {error && (
          <p role="alert" className="m-0 text-sm text-rose-400">{error}</p>
        )}
        {!cargando && !error && simulacion && (
          <>
            {simulacion.estado === 'listo' && (
              <p role="status" className="m-0 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300">
                Trimestre cumplido: el ajuste está listo para aplicar.
              </p>
            )}
            {simulacion.estado === 'vigente' && (
              <p role="status" className="m-0 rounded-xl border border-slate-700 bg-slate-800/60 px-3 py-2 text-xs text-slate-300">
                El ciclo trimestral aún no se cumple (próximo ajuste: {formatearFecha(simulacion.fecha_proximo_ajuste)}).
              </p>
            )}
            {simulacion.estado === 'pendiente_datos' && (
              <p role="status" className="m-0 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                {simulacion.aviso}
              </p>
            )}
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
              <p className="m-0 text-xs font-semibold uppercase tracking-wide text-slate-400">Período evaluado</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(simulacion.periodo_evaluado?.tasas_mensuales ?? []).map((tasa) => (
                  <span key={tasa.periodo} className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs tabular-nums text-slate-200">
                    {formatearPeriodoIndice(tasa.periodo)}: {Number(tasa.valor_mensual).toFixed(2)} %
                  </span>
                ))}
                {(simulacion.periodo_evaluado?.tasas_mensuales ?? []).length === 0 && (
                  <span className="text-xs text-slate-400">
                    {(simulacion.meses_faltantes ?? []).map(formatearPeriodoIndice).join(', ') || 'Sin datos oficiales'}
                  </span>
                )}
              </div>
            </div>
            {simulacion.datos_completos && (
              <>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
                  <span className="text-xs text-slate-400">Inflación acumulada del trimestre</span>
                  <span className="text-sm font-bold tabular-nums text-amber-300">
                    {Number(simulacion.inflacion_acumulada_pct).toFixed(2)} %
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
                  <span className="text-xs text-slate-400">Canon locativo</span>
                  <span className="text-sm font-bold tabular-nums text-slate-100">
                    {formatCurrency(simulacion.monto_anterior)}
                    <span className="mx-1.5 text-slate-400">→</span>
                    <span className="text-emerald-400">{formatCurrency(simulacion.monto_nuevo)}</span>
                  </span>
                </div>
              </>
            )}
            <p className="m-0 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs text-slate-400">
              Expensas: {formatCurrency(simulacion.expensas_mensuales ?? 0)} (sin cambios).{' '}
              <span className="font-medium text-slate-200">Las expensas no sufren modificaciones por este índice.</span>
            </p>
          </>
        )}

        {!cargando && historial.length > 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
            <p className="m-0 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Historial de ajustes aplicados
            </p>
            <ul className="mt-1.5 space-y-1 text-xs">
              {historial.map((aj) => (
                <li key={aj.id} className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
                  <span>{formatearFecha(aj.fecha_vigencia)} · +{Number(aj.inflacion_acumulada_pct || 0).toFixed(2)}%</span>
                  <span className="tabular-nums font-medium">
                    {formatCurrency(aj.monto_anterior)} → {formatCurrency(aj.monto_nuevo)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCerrar}
            disabled={aplicando || cargando}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cerrar
          </button>
          {simulacion?.listo_para_aplicar && (
            <button
              type="button"
              onClick={confirmarAplicar}
              disabled={aplicando || cargando}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-amber-600/20 transition-all hover:bg-amber-500 disabled:cursor-wait disabled:opacity-50"
            >
              <TrendingUp size={16} />
              {aplicando ? 'Aplicando...' : 'Aplicar ajuste trimestral'}
            </button>
          )}
        </div>
      </div>
    </DialogoNativo>
  );
}

export default function ModalAjusteIpc({
  contrato,
  nombreInquilino,
  direccionPropiedad,
  onAplicado,
  onCerrar,
}) {
  if (!contrato) return null;
  return (
    <ContenidoModalAjuste
      key={contrato.id}
      contrato={contrato}
      nombreInquilino={nombreInquilino}
      direccionPropiedad={direccionPropiedad}
      onAplicado={onAplicado}
      onCerrar={onCerrar}
    />
  );
}
