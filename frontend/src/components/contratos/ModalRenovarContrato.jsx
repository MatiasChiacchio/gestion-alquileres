import { useId } from 'react';
import DialogoNativo from '../ui/DialogoNativo.jsx';

const CLASE_INPUT_BASE_CONTRATO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoContrato = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_CONTRATO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_CONTRATO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function ModalRenovarContrato({
  contrato,
  direccion,
  inquilino,
  formRenovacion,
  erroresRenovacion,
  errorRenovacion,
  guardandoRenovacion,
  equivalenciaMora,
  puedeTransferirDeposito,
  onCambiarCampo,
  onEnviar,
  onCerrar,
}) {
  const idTitulo = useId();
  if (!contrato) return null;

  return (
    <DialogoNativo
      abierto={Boolean(contrato)}
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      bloquearCierre={guardandoRenovacion}
    >
      <form
        onSubmit={onEnviar}
        className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
      >
        <h1 id={idTitulo} className="text-base font-bold tracking-tight text-slate-100">
          Renovar contrato #{contrato.numero ?? contrato.id}
        </h1>
        <p className="m-0 text-xs text-slate-400">
          {direccion} · {inquilino} (fijos de la renovación)
        </p>
        <label>
          Nueva fecha inicio
          <input
            type="date"
            value={formRenovacion.fecha_inicio}
            onChange={(e) => onCambiarCampo('fecha_inicio', e.target.value)}
            aria-invalid={!!erroresRenovacion.fecha_inicio}
            className={claseCampoContrato(!!erroresRenovacion.fecha_inicio)}
          />
          {erroresRenovacion.fecha_inicio && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.fecha_inicio}</p>}
        </label>
        <label>
          Nueva fecha fin
          <input
            type="date"
            value={formRenovacion.fecha_fin}
            onChange={(e) => onCambiarCampo('fecha_fin', e.target.value)}
            aria-invalid={!!erroresRenovacion.fecha_fin}
            className={claseCampoContrato(!!erroresRenovacion.fecha_fin)}
          />
          {erroresRenovacion.fecha_fin && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.fecha_fin}</p>}
        </label>
        <label>
          Nuevo monto mensual
          <input
            type="text"
            inputMode="decimal"
            value={formRenovacion.monto_mensual}
            onChange={(e) => onCambiarCampo('monto_mensual', e.target.value)}
            aria-invalid={!!erroresRenovacion.monto_mensual}
            className={claseCampoContrato(!!erroresRenovacion.monto_mensual)}
          />
          {erroresRenovacion.monto_mensual && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.monto_mensual}</p>}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Día de pago
            <input
              type="text"
              inputMode="numeric"
              value={formRenovacion.dia_pago}
              onChange={(e) => onCambiarCampo('dia_pago', e.target.value)}
              aria-invalid={!!erroresRenovacion.dia_pago}
              className={claseCampoContrato(!!erroresRenovacion.dia_pago)}
            />
            {erroresRenovacion.dia_pago && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.dia_pago}</p>}
          </label>
          <label>
            % mora diaria (por día de atraso)
            <input
              type="text"
              inputMode="decimal"
              value={formRenovacion.porcentaje_mora_diaria}
              onChange={(e) => onCambiarCampo('porcentaje_mora_diaria', e.target.value)}
              aria-invalid={!!erroresRenovacion.porcentaje_mora_diaria}
              className={claseCampoContrato(!!erroresRenovacion.porcentaje_mora_diaria)}
            />
            <span className="mt-1 block text-xs font-normal text-slate-400">
              Tasa <strong className="font-semibold text-slate-400">diaria</strong> (no mensual){equivalenciaMora ? ` (≈ ${equivalenciaMora} % en 30 días)` : ''}.
            </span>
            {erroresRenovacion.porcentaje_mora_diaria && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.porcentaje_mora_diaria}</p>}
          </label>
        </div>

        {puedeTransferirDeposito && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
            <input
              type="checkbox"
              checked={!!formRenovacion.transferir_deposito}
              onChange={(e) => onCambiarCampo('transferir_deposito', e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
            />
            <span className="text-xs font-medium text-slate-200">
              Transferir depósito en custodia al nuevo contrato
              <span className="mt-0.5 block font-normal text-slate-400">
                El contrato anterior pasa a depósito transferido sin necesidad de cobrarlo nuevamente.
              </span>
            </span>
          </label>
        )}

        {!formRenovacion.transferir_deposito && (
          <label>
            Nuevo depósito en garantía (opcional)
            <input
              type="text"
              inputMode="decimal"
              value={formRenovacion.deposito_monto ?? ''}
              onChange={(e) => onCambiarCampo('deposito_monto', e.target.value)}
              placeholder="Dejar vacío si no requiere"
              aria-invalid={!!erroresRenovacion.deposito_monto}
              className={claseCampoContrato(!!erroresRenovacion.deposito_monto)}
            />
            {erroresRenovacion.deposito_monto && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.deposito_monto}</p>}
          </label>
        )}

        {errorRenovacion && (
          <p role="alert" className="m-0 text-sm text-rose-400">{errorRenovacion}</p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCerrar}
            disabled={guardandoRenovacion}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={guardandoRenovacion}
            className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-sky-600/20 transition-all hover:bg-sky-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardandoRenovacion ? 'Renovando...' : 'Confirmar renovación'}
          </button>
        </div>
      </form>
    </DialogoNativo>
  );
}
