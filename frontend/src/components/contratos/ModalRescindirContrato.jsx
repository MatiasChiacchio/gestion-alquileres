import { useId } from 'react';
import DialogoNativo from '../ui/DialogoNativo.jsx';

const CLASE_INPUT_BASE_CONTRATO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoContrato = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_CONTRATO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_CONTRATO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function ModalRescindirContrato({
  contrato,
  formRescision,
  errorRescision,
  guardandoRescision,
  onCambiarCampo,
  onConfirmar,
  onCerrar,
}) {
  const idTitulo = useId();
  if (!contrato) return null;

  return (
    <DialogoNativo
      abierto={Boolean(contrato)}
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      rol="alertdialog"
      bloquearCierre={guardandoRescision}
    >
      <div className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
        <h1 id={idTitulo} className="m-0 text-lg font-semibold tracking-tight text-slate-100">
          Rescindir contrato #{contrato.numero ?? contrato.id}
        </h1>
        <p className="m-0 text-xs text-slate-400">
          Se registra la fecha y el motivo como trazabilidad y la propiedad vuelve a estar disponible. Esta acción no se puede deshacer.
        </p>
        <label>
          Fecha de rescisión
          <input
            type="date"
            value={formRescision.fecha_rescision}
            onChange={onCambiarCampo('fecha_rescision')}
            className={claseCampoContrato(!formRescision.fecha_rescision && !!errorRescision)}
          />
        </label>
        <label>
          Motivo (opcional)
          <input
            type="text"
            value={formRescision.motivo_rescision}
            onChange={onCambiarCampo('motivo_rescision')}
            placeholder="Ej: Mudanza laboral, incumplimiento"
            maxLength={255}
            aria-describedby="ayuda-motivo-rescision"
            className={claseCampoContrato(false)}
          />
          <span id="ayuda-motivo-rescision" className="mt-1 block text-xs text-slate-500">
            No incluir datos sensibles (salud, ideología, antecedentes o información ajena al contrato).
          </span>
        </label>
        {errorRescision && (
          <p role="alert" className="m-0 text-sm text-rose-400">{errorRescision}</p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            autoFocus
            onClick={onCerrar}
            disabled={guardandoRescision}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirmar}
            disabled={guardandoRescision}
            className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardandoRescision ? 'Rescindiendo...' : 'Confirmar rescisión'}
          </button>
        </div>
      </div>
    </DialogoNativo>
  );
}
