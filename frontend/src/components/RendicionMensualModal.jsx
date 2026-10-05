import { useEffect, useMemo, useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';
import { descargarPdfResumen, getResumenPropietario } from '../api/propietarioService';
import { formatCurrency } from '../utils/formatters.js';

const MESES = [
  { valor: 1, etiqueta: 'Enero' }, { valor: 2, etiqueta: 'Febrero' },
  { valor: 3, etiqueta: 'Marzo' }, { valor: 4, etiqueta: 'Abril' },
  { valor: 5, etiqueta: 'Mayo' }, { valor: 6, etiqueta: 'Junio' },
  { valor: 7, etiqueta: 'Julio' }, { valor: 8, etiqueta: 'Agosto' },
  { valor: 9, etiqueta: 'Septiembre' }, { valor: 10, etiqueta: 'Octubre' },
  { valor: 11, etiqueta: 'Noviembre' }, { valor: 12, etiqueta: 'Diciembre' },
];

const CLASE_SELECT =
  'rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';

const escaparCsv = (valor) => {
  const texto = String(valor ?? '');
  return /[;"\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

const nombreMes = (mes) => MESES.find((m) => m.valor === Number(mes))?.etiqueta ?? `Mes ${mes}`;

export default function RendicionMensualModal({ abierto, propietario, onCerrar }) {
  const hoy = new Date();
  const [mes, setMes] = useState(hoy.getMonth() + 1);
  const [anio, setAnio] = useState(hoy.getFullYear());
  const [resumen, setResumen] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const [descargandoPdf, setDescargandoPdf] = useState(false);
  const [errorPdf, setErrorPdf] = useState(null);

  useEffect(() => {
    if (abierto) {
      const ahora = new Date();
      setMes(ahora.getMonth() + 1);
      setAnio(ahora.getFullYear());
      setResumen(null);
      setError(null);
      setErrorPdf(null);
    }
  }, [abierto, propietario?.id]);

  const cargar = async (mesSel = mes, anioSel = anio) => {
    if (!propietario?.id) return;
    try {
      setCargando(true);
      setError(null);
      const datos = await getResumenPropietario(propietario.id, { mes: mesSel, anio: anioSel });
      setResumen(datos);
    } catch (err) {
      console.error('Error al traer rendición:', err);
      setError(err.response?.data?.error || 'No se pudo cargar la rendición mensual.');
      setResumen(null);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (abierto && propietario?.id) cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, propietario?.id, mes, anio]);

  const totales = resumen?.totales;
  const pendiente = resumen?.canon_pendiente;

  const csvContenido = useMemo(() => {
    if (!resumen) return '';
    const lineas = [
      `Rendicion mensual;${resumen.propietario?.nombre_completo ?? ''};${resumen.periodo}`,
      `Total recaudado;${resumen.totales?.total_recaudado ?? 0}`,
      '',
      'pago_id;fecha;propiedad;inquilino;concepto;medio;base;mora;total',
      ...(resumen.cobros ?? []).map((c) =>
        [c.pago_id, c.fecha_pago, c.propiedad_direccion, c.inquilino_nombre, c.concepto, c.medio_pago, c.base, c.interes_mora, c.monto_total]
          .map(escaparCsv).join(';'),
      ),
    ];
    return lineas.join('\n');
  }, [resumen]);

  const descargarCsv = () => {
    const blob = new Blob([csvContenido], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `rendicion-${resumen?.propietario?.id ?? 'prop'}-${resumen?.periodo ?? ''}.csv`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
  };

  const descargarPdf = async () => {
    if (!propietario?.id || descargandoPdf) return;
    try {
      setDescargandoPdf(true);
      setErrorPdf(null);
      await descargarPdfResumen(propietario.id, { mes, anio });
    } catch (err) {
      console.error('Error al descargar PDF:', err);
      setErrorPdf(err.response?.data?.error || 'No se pudo generar el PDF. Intentá de nuevo.');
    } finally {
      setDescargandoPdf(false);
    }
  };

  if (!abierto) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Rendición mensual"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCerrar?.();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/95 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 p-6">
          <div>
            <h2 className="m-0 text-lg font-semibold tracking-tight text-slate-100">
              Rendición mensual — {propietario?.nombre_completo ?? `#${propietario?.id}`}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Resumen de recaudación por propiedades administradas.
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar rendición"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-3 border-b border-slate-800/80 p-6">
          <label>
            Mes
            <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className={`${CLASE_SELECT} mt-1 block`}>
              {MESES.map((m) => (
                <option key={m.valor} value={m.valor}>{m.etiqueta}</option>
              ))}
            </select>
          </label>
          <label>
            Año
            <input
              type="number"
              min={2020}
              max={2100}
              value={anio}
              onChange={(e) => setAnio(Number(e.target.value))}
              className={`${CLASE_SELECT} mt-1 block w-28`}
            />
          </label>
          <button
            type="button"
            onClick={() => cargar(mes, anio)}
            disabled={cargando}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {cargando ? 'Cargando...' : 'Consultar'}
          </button>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={descargarPdf}
              disabled={!propietario?.id || descargandoPdf}
              title="Descargar liquidación en PDF"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              <FileText size={16} /> {descargandoPdf ? 'Generando PDF...' : 'Descargar PDF'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!resumen}
              title="Imprimir rendición"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
            >
              <Printer size={16} /> Imprimir
            </button>
            <button
              type="button"
              onClick={descargarCsv}
              disabled={!resumen}
              title="Descargar CSV"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
            >
              <Download size={16} /> CSV
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-6">
          {errorPdf && <p role="alert" className="mb-2 text-sm text-rose-400">{errorPdf}</p>}
          {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
          {!error && cargando && <p>Cargando rendición...</p>}
          {!error && !cargando && resumen && (
            <>
              <p className="text-sm text-slate-400">
                Período {nombreMes(resumen.mes)} {resumen.anio} ({resumen.periodo}) ·{' '}
                {resumen.totales?.cantidad_propiedades ?? 0} propiedades ·{' '}
                {resumen.totales?.cantidad_contratos ?? 0} contratos
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3">
                  <p className="text-xs text-emerald-300">Total recaudado</p>
                  <p className="text-lg font-bold tabular-nums text-emerald-200">{formatCurrency(totales?.total_recaudado)}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <p className="text-xs text-slate-400">Base</p>
                  <p className="text-lg font-bold tabular-nums text-slate-100">{formatCurrency(totales?.total_base)}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <p className="text-xs text-slate-400">Mora</p>
                  <p className="text-lg font-bold tabular-nums text-amber-300">{formatCurrency(totales?.total_mora)}</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <p className="text-xs text-slate-400">Cobros</p>
                  <p className="text-lg font-bold tabular-nums text-slate-100">{totales?.cantidad_cobros ?? 0}</p>
                </div>
              </div>

              {(resumen.desglose_por_concepto ?? []).length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {resumen.desglose_por_concepto.map((d) => (
                    <span key={d.concepto} className="inline-block rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
                      {d.concepto}: {formatCurrency(d.total)} ({d.cantidad})
                    </span>
                  ))}
                  {(resumen.desglose_por_medio_pago ?? []).map((d) => (
                    <span key={d.medio_pago} className="inline-block rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
                      {d.medio_pago}: {formatCurrency(d.total)}
                    </span>
                  ))}
                </div>
              )}

              <h3 className="mt-5 text-sm font-semibold text-slate-100">Cobros del mes</h3>
              {(resumen.cobros ?? []).length === 0 ? (
                <p className="mt-1 text-sm text-slate-400">Sin cobros registrados en el período.</p>
              ) : (
                <div className="mt-2 overflow-x-auto rounded-xl border border-slate-800/80">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-950/40">
                      <tr>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Fecha</th>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Propiedad</th>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Inquilino</th>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Concepto</th>
                        <th className="px-3 py-2 text-right text-xs uppercase text-slate-400">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resumen.cobros.map((c) => (
                        <tr key={c.pago_id} className="border-t border-slate-800/60">
                          <td className="whitespace-nowrap px-3 py-2 tabular-nums">{c.fecha_pago}</td>
                          <td className="px-3 py-2">{c.propiedad_direccion ?? `Prop. #${c.propiedad_id}`}</td>
                          <td className="px-3 py-2">{c.inquilino_nombre ?? '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-400">
                            {c.concepto} · {c.medio_pago}
                            {c.dias_retraso > 0 && ` · +${c.dias_retraso}d mora`}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums">
                            {formatCurrency(c.monto_total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="mt-5 text-sm font-semibold text-slate-100">
                Canon pendiente ({formatCurrency(pendiente?.total_pendiente)})
              </h3>
              {(pendiente?.detalle ?? []).length === 0 ? (
                <p className="mt-1 text-sm text-slate-400">Sin saldos pendientes en el período.</p>
              ) : (
                <div className="mt-2 overflow-x-auto rounded-xl border border-slate-800/80">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-950/40">
                      <tr>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Contrato</th>
                        <th className="px-3 py-2 text-left text-xs uppercase text-slate-400">Propiedad</th>
                        <th className="px-3 py-2 text-right text-xs uppercase text-slate-400">Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendiente.detalle.map((d) => (
                        <tr key={d.contrato_id} className="border-t border-slate-800/60">
                          <td className="whitespace-nowrap px-3 py-2">#{d.contrato_id} · {d.inquilino_nombre ?? '—'}</td>
                          <td className="px-3 py-2">{d.propiedad_direccion ?? `Prop. #${d.propiedad_id}`}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-amber-300">
                            {formatCurrency(d.saldo_pendiente)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
