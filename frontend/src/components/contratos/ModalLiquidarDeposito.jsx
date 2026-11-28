import { useEffect, useId, useState } from 'react';
import { HandCoins, Scale, Split } from 'lucide-react';
import { getDeposito } from '../../api/contratoService';
import DialogoNativo from '../ui/DialogoNativo.jsx';
import { formatCurrency } from '../../utils/formatters.js';
import { filtrarMontoPositivo } from '../../utils/pagos.js';

function ContenidoLiquidarDeposito({
  contrato,
  nombreInquilino,
  direccionPropiedad,
  liquidando,
  errorLiquidacion,
  onConfirmar,
  onCerrar,
}) {
  const idTitulo = useId();
  const [modoMixto, setModoMixto] = useState(false);
  const [montoCustodia, setMontoCustodia] = useState(() => Number(contrato.deposito_monto) || 0);
  const [montoDevuelto, setMontoDevuelto] = useState('');
  const [montoRetenido, setMontoRetenido] = useState('');
  const [motivo, setMotivo] = useState('');
  const [errorLocal, setErrorLocal] = useState('');

  useEffect(() => {
    const controlador = new AbortController();
    let activo = true;
    getDeposito(contrato.id, { signal: controlador.signal })
      .then((datos) => {
        if (activo && datos?.total_cobrado != null && Number(datos.total_cobrado) > 0) {
          setMontoCustodia(Number(datos.total_cobrado));
        }
      })
      .catch(() => {});
    return () => {
      activo = false;
      controlador.abort();
    };
  }, [contrato.id]);

  const alCambiarDevuelto = (valorCrudo) => {
    const limpio = filtrarMontoPositivo(valorCrudo);
    setMontoDevuelto(limpio);
    setErrorLocal('');
    const num = Number(limpio);
    if (limpio !== '' && Number.isFinite(num) && num >= 0 && num <= montoCustodia) {
      setMontoRetenido((montoCustodia - num).toFixed(2));
    }
  };

  const alCambiarRetenido = (valorCrudo) => {
    const limpio = filtrarMontoPositivo(valorCrudo);
    setMontoRetenido(limpio);
    setErrorLocal('');
  };

  const enviarParcial = (e) => {
    e.preventDefault();
    const dev = Number(montoDevuelto || 0);
    const ret = Number(montoRetenido || 0);
    if (!(dev > 0) || !(ret > 0)) {
      setErrorLocal('En liquidación mixta ambos importes (devuelto y retenido) deben ser mayores a 0.');
      return;
    }
    if (Math.abs(dev + ret - montoCustodia) > 0.01) {
      setErrorLocal(`Devuelto + retenido debe igualar la custodia (${formatCurrency(montoCustodia, true)}).`);
      return;
    }
    onConfirmar({
      deposito_estado: 'LIQUIDADO_PARCIAL',
      monto_devuelto: montoDevuelto,
      monto_retenido: montoRetenido,
      ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
    });
  };

  const confirmarTotal = (destino) => {
    onConfirmar({
      deposito_estado: destino,
      ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
    });
  };

  return (
    <DialogoNativo
      abierto
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      bloquearCierre={liquidando}
    >
      <div className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
        <h1 id={idTitulo} className="m-0 text-base font-bold tracking-tight text-slate-100">
          Liquidar depósito · Contrato #{contrato.numero ?? contrato.id}
        </h1>
        <p className="m-0 text-xs text-slate-400">
          {nombreInquilino} · {direccionPropiedad}
          {' '}· En custodia: <span className="font-semibold text-amber-300">{formatCurrency(montoCustodia, true)}</span>
        </p>
        <p className="m-0 text-xs text-slate-400">
          Inspeccioná la propiedad antes de cerrar: podés devolver el total, retener el total o dividir entre reintegro y retención. La acción es terminal.
        </p>

        <label className="text-xs text-slate-300">
          Motivo / observación (opcional)
          <input
            type="text"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value.slice(0, 255))}
            placeholder="Ej: Descuento por pintura y expensas impagas"
            maxLength={255}
            disabled={liquidando}
            className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-emerald-500/60"
          />
        </label>

        {modoMixto && (
          <form onSubmit={enviarParcial} className="grid gap-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <p className="m-0 text-xs font-medium text-amber-300">
              Liquidación mixta (custodia {formatCurrency(montoCustodia, true)})
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-300">
                Monto devuelto
                <input
                  type="text"
                  inputMode="decimal"
                  value={montoDevuelto}
                  onChange={(e) => alCambiarDevuelto(e.target.value)}
                  placeholder="0.00"
                  disabled={liquidando}
                  className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </label>
              <label className="text-xs text-slate-300">
                Monto retenido
                <input
                  type="text"
                  inputMode="decimal"
                  value={montoRetenido}
                  onChange={(e) => alCambiarRetenido(e.target.value)}
                  placeholder="0.00"
                  disabled={liquidando}
                  className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-100 outline-none focus:border-emerald-500/60"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={liquidando}
              className="rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white shadow-lg shadow-amber-600/20 hover:bg-amber-500 disabled:opacity-50"
            >
              {liquidando ? 'Liquidando...' : 'Confirmar liquidación parcial'}
            </button>
          </form>
        )}

        {(errorLocal || errorLiquidacion) && (
          <p role="alert" className="m-0 text-sm text-rose-400">{errorLocal || errorLiquidacion}</p>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCerrar}
            disabled={liquidando}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => { setModoMixto((prev) => !prev); setErrorLocal(''); }}
            disabled={liquidando || montoCustodia <= 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-700/60 bg-amber-950/50 px-3 py-2 text-xs font-medium text-amber-300 transition-all hover:bg-amber-900/50 disabled:opacity-50"
          >
            <Split size={14} />
            {modoMixto ? 'Ocultar mixta' : 'Dividir'}
          </button>
          <button
            type="button"
            onClick={() => confirmarTotal('RETENIDO')}
            disabled={liquidando}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-medium text-white shadow-lg shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-wait disabled:opacity-50"
          >
            <Scale size={14} />
            Retener total
          </button>
          <button
            type="button"
            onClick={() => confirmarTotal('DEVUELTO')}
            disabled={liquidando}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            <HandCoins size={14} />
            Devolver total
          </button>
        </div>
      </div>
    </DialogoNativo>
  );
}

export default function ModalLiquidarDeposito({
  contrato,
  nombreInquilino,
  direccionPropiedad,
  liquidando,
  errorLiquidacion,
  onConfirmar,
  onCerrar,
}) {
  if (!contrato) return null;
  return (
    <ContenidoLiquidarDeposito
      key={contrato.id}
      contrato={contrato}
      nombreInquilino={nombreInquilino}
      direccionPropiedad={direccionPropiedad}
      liquidando={liquidando}
      errorLiquidacion={errorLiquidacion}
      onConfirmar={onConfirmar}
      onCerrar={onCerrar}
    />
  );
}
