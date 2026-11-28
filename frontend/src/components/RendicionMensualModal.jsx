import { useEffect, useId, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { descargarPdfResumen, getResumenPropietario } from '../api/propietarioService';
import useDebounce from '../hooks/useDebounce.js';
import { formatCurrency } from '../utils/formatters.js';
import DialogoNativo from './ui/DialogoNativo.jsx';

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

const nombreMes = (mes) => MESES.find((m) => m.valor === Number(mes))?.etiqueta ?? `Mes ${mes}`;

function ContenidoRendicion({ propietario, onCerrar }) {
  const idTitulo = useId();
  const [mes, setMes] = useState(() => new Date().getMonth() + 1);
  const [anio, setAnio] = useState(() => String(new Date().getFullYear()));
  const anioDiferido = useDebounce(anio, 350);
  const [recargaTick, setRecargaTick] = useState(0);
  const [resumen, setResumen] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [descargandoPdf, setDescargandoPdf] = useState(false);
  const [errorPdf, setErrorPdf] = useState(null);

  useEffect(() => {
    const anioNum = Number(anioDiferido);
    if (!propietario?.id || !Number.isInteger(anioNum) || anioNum < 2020 || anioNum > 2100) {
      return undefined;
    }
    const controlador = new AbortController();
    let activo = true;
    getResumenPropietario(propietario.id, { mes, anio: anioNum }, { signal: controlador.signal })
      .then((datos) => {
        if (activo) {
          setResumen(datos);
          setError(null);
        }
      })
      .catch((err) => {
        if (!activo || err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer rendición:', err);
        setError(err.response?.data?.error || 'No se pudo cargar la rendición mensual.');
        setResumen(null);
      })
      .finally(() => {
        if (activo) setCargando(false);
      });
    return () => {
      activo = false;
      controlador.abort();
    };
  }, [propietario?.id, mes, anioDiferido, recargaTick]);

  const alCambiarMes = (nuevoMes) => {
    setMes(Number(nuevoMes));
    setCargando(true);
    setError(null);
  };

  const alCambiarAnio = (valor) => {
    setAnio(valor);
    const num = Number(valor);
    if (Number.isInteger(num) && num >= 2020 && num <= 2100) {
      setCargando(true);
      setError(null);
    }
  };

  const consultarManual = () => {
    const anioNum = Number(anio);
    if (!Number.isInteger(anioNum) || anioNum < 2020 || anioNum > 2100) {
      setError('Ingresá un año válido entre 2020 y 2100.');
      return;
    }
    setCargando(true);
    setError(null);
    setRecargaTick((t) => t + 1);
  };

  const totales = resumen?.totales;
  const pendiente = resumen?.canon_pendiente;

  const descargarPdf = async () => {
    const anioNum = Number(anio);
    if (!propietario?.id || descargandoPdf || !Number.isInteger(anioNum) || anioNum < 2020 || anioNum > 2100) return;
    try {
      setDescargandoPdf(true);
      setErrorPdf(null);
      await descargarPdfResumen(propietario.id, { mes, anio: anioNum });
    } catch (err) {
      console.error('Error al descargar PDF:', err);
      setErrorPdf(err.response?.data?.error || 'No se pudo generar el PDF. Intentá de nuevo.');
    } finally {
      setDescargandoPdf(false);
    }
  };

  return (
    <DialogoNativo
      abierto
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      className="w-[min(calc(100vw-2rem),48rem)]"
    >
      <div className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/95 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 p-6">
          <div>
            <h1 id={idTitulo} className="m-0 text-lg font-semibold tracking-tight text-slate-100">
              Rendición mensual — {propietario?.nombre_completo ?? `#${propietario?.id}`}
            </h1>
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
            <select value={mes} onChange={(e) => alCambiarMes(e.target.value)} className={`${CLASE_SELECT} mt-1 block`}>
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
              onChange={(e) => alCambiarAnio(e.target.value)}
              className={`${CLASE_SELECT} mt-1 block w-28`}
            />
          </label>
          <button
            type="button"
            onClick={consultarManual}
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
              title="Ver o descargar la liquidación en PDF"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              <FileText size={16} /> {descargandoPdf ? 'Generando PDF...' : 'Ver / Descargar PDF'}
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
                  <p className="text-xs text-emerald-300">
                    {totales?.total_rendible !== undefined ? 'Total rendible' : 'Total recaudado'}
                  </p>
                  <p className="text-lg font-bold tabular-nums text-emerald-200">
                    {formatCurrency(totales?.total_rendible ?? totales?.total_recaudado)}
                  </p>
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

              {(Number(totales?.depositos_en_custodia) || 0) > 0 && (
                <p className="mt-3 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs text-violet-200">
                  Depósitos en garantía en custodia del período:{' '}
                  <strong className="tabular-nums">{formatCurrency(totales.depositos_en_custodia)}</strong>
                  {' '}(no integran el total rendible al propietario).
                </p>
              )}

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

              <h2 className="mt-5 text-sm font-semibold text-slate-100">Cobros del mes</h2>
              {(resumen.cobros ?? []).length === 0 ? (
                <p className="mt-1 text-sm text-slate-400">Sin cobros registrados en el período.</p>
              ) : (
                <div className="mt-2 overflow-x-auto rounded-xl border border-slate-800/80">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-950/40">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Fecha</th>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Propiedad</th>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Inquilino</th>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Concepto</th>
                        <th scope="col" className="px-3 py-2 text-right text-xs uppercase text-slate-400">Total</th>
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

              <h2 className="mt-5 text-sm font-semibold text-slate-100">
                Canon pendiente ({formatCurrency(pendiente?.total_pendiente)})
              </h2>
              {(pendiente?.detalle ?? []).length === 0 ? (
                <p className="mt-1 text-sm text-slate-400">Sin saldos pendientes en el período.</p>
              ) : (
                <div className="mt-2 overflow-x-auto rounded-xl border border-slate-800/80">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-950/40">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Contrato</th>
                        <th scope="col" className="px-3 py-2 text-left text-xs uppercase text-slate-400">Propiedad</th>
                        <th scope="col" className="px-3 py-2 text-right text-xs uppercase text-slate-400">Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pendiente.detalle.map((d) => (
                        <tr key={d.contrato_id} className="border-t border-slate-800/60">
                          <td className="whitespace-nowrap px-3 py-2">#{d.contrato_numero ?? d.contrato_id} · {d.inquilino_nombre ?? '—'}</td>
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
    </DialogoNativo>
  );
}

export default function RendicionMensualModal({ abierto, propietario, onCerrar }) {
  if (!abierto || !propietario) return null;
  return <ContenidoRendicion key={propietario.id} propietario={propietario} onCerrar={onCerrar} />;
}
