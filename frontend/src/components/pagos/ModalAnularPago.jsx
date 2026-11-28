import { useId, useState } from 'react';
import { OctagonAlert, X } from 'lucide-react';
import DialogoNativo from '../ui/DialogoNativo.jsx';
import { formatCurrency } from '../../utils/formatters.js';
import { conceptoLegible, esDeposito, periodoLegible } from '../../utils/pagos.js';

// Confirmación explícita de anulación lógica de pago con motivo de auditoría.
export default function ModalAnularPago({ pago, anulando = false, onConfirmar, onCerrar }) {
  const idTitulo = useId();
  const idDescripcion = useId();
  const [motivo, setMotivo] = useState('');

  if (!pago) return null;
  const esDep = esDeposito(pago);

  const manejarEnvio = (evento) => {
    evento.preventDefault();
    if (anulando) return;
    onConfirmar?.(motivo.trim());
  };

  return (
    <DialogoNativo
      abierto={Boolean(pago)}
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      descripcionId={idDescripcion}
      rol="alertdialog"
      bloquearCierre={anulando}
    >
      <form
        onSubmit={manejarEnvio}
        className="w-full rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-100 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="shrink-0 rounded-full border border-rose-500/30 bg-rose-500/10 p-2 text-rose-400"
          >
            <OctagonAlert size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={idTitulo} className="text-base font-semibold tracking-tight text-slate-100">
              Anular pago #{pago.numero ?? pago.id}
            </h2>
            <p id={idDescripcion} className="mt-1 text-sm text-slate-300">
              ¿Confirmás la anulación del {conceptoLegible(pago.concepto).toLowerCase()}
              {!esDep && pago.periodo ? ` de ${periodoLegible(pago.periodo)}` : ''} por{' '}
              <strong className="tabular-nums">{formatCurrency(pago.monto)}</strong>?
              El recibo se marcará como anulado en auditoría, revocará su enlace público y actualizará el saldo del período.
            </p>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            disabled={anulando}
            aria-label="Cerrar"
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100 disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <label className="mt-4 block text-slate-300">
          Motivo de anulación (opcional, recomendado para auditoría)
          <input
            type="text"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value.slice(0, 255))}
            placeholder="Ej: Error de imputación, pago duplicado..."
            maxLength={255}
            disabled={anulando}
            className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-rose-500/60 focus:ring-1 focus:ring-rose-500/40"
          />
        </label>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onCerrar}
            disabled={anulando}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={anulando}
            className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-wait disabled:opacity-50"
          >
            {anulando ? 'Anulando...' : 'Confirmar anulación'}
          </button>
        </div>
      </form>
    </DialogoNativo>
  );
}
