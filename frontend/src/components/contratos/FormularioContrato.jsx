import { formatCurrency } from '../../utils/formatters.js';
import { formatearDireccionCompleta } from '../../utils/propiedades.js';

const CLASE_INPUT_BASE_CONTRATO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoContrato = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_CONTRATO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_CONTRATO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function FormularioContrato({
  formulario,
  errores,
  errorFormulario,
  guardando,
  propiedadesDisponibles,
  inquilinosActivos,
  montoSugerido,
  depositoSugerido,
  equivalenciaMora,
  onCambiarCampo,
  onEnviar,
}) {
  return (
    <form
      onSubmit={onEnviar}
      className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
    >
      <label>
        Propiedad
        <select
          value={formulario.propiedad_id}
          onChange={onCambiarCampo('propiedad_id')}
          aria-invalid={!!errores.propiedad_id}
          className={claseCampoContrato(!!errores.propiedad_id)}
        >
          <option value="">Seleccionar...</option>
          {propiedadesDisponibles.map((propiedad) => (
            <option key={propiedad.id} value={propiedad.id}>
              {formatearDireccionCompleta(propiedad)} ({formatCurrency(propiedad.precio_base)})
            </option>
          ))}
        </select>
        {errores.propiedad_id && <p className="mt-1 text-xs text-rose-400">{errores.propiedad_id}</p>}
      </label>
      <label>
        Inquilino
        <select
          value={formulario.inquilino_id}
          onChange={onCambiarCampo('inquilino_id')}
          aria-invalid={!!errores.inquilino_id}
          className={claseCampoContrato(!!errores.inquilino_id)}
        >
          <option value="">Seleccionar...</option>
          {inquilinosActivos.map((inquilino) => (
            <option key={inquilino.id} value={inquilino.id}>
              {inquilino.nombre} {inquilino.apellido} (DNI {inquilino.dni})
            </option>
          ))}
        </select>
        {errores.inquilino_id && <p className="mt-1 text-xs text-rose-400">{errores.inquilino_id}</p>}
      </label>
      <label>
        Fecha inicio
        <input
          type="date"
          value={formulario.fecha_inicio}
          onChange={onCambiarCampo('fecha_inicio')}
          aria-invalid={!!errores.fecha_inicio}
          className={claseCampoContrato(!!errores.fecha_inicio)}
        />
        {errores.fecha_inicio && <p className="mt-1 text-xs text-rose-400">{errores.fecha_inicio}</p>}
      </label>
      <label>
        Fecha fin
        <input
          type="date"
          value={formulario.fecha_fin}
          onChange={onCambiarCampo('fecha_fin')}
          aria-invalid={!!errores.fecha_fin}
          className={claseCampoContrato(!!errores.fecha_fin)}
        />
        {errores.fecha_fin && <p className="mt-1 text-xs text-rose-400">{errores.fecha_fin}</p>}
      </label>
      <label>
        Monto mensual
        <input
          type="text"
          inputMode="decimal"
          value={formulario.monto_mensual}
          onChange={onCambiarCampo('monto_mensual')}
          placeholder="Ej: 150000.00"
          aria-invalid={!!errores.monto_mensual}
          className={claseCampoContrato(!!errores.monto_mensual)}
        />
        {montoSugerido && formulario.propiedad_id && !errores.monto_mensual && (
          <p className="mt-1 text-xs text-slate-400">
            Autocompletado desde el precio base de la propiedad. Podés editarlo por acuerdos o descuentos.
          </p>
        )}
        {errores.monto_mensual && <p className="mt-1 text-xs text-rose-400">{errores.monto_mensual}</p>}
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          Día de pago
          <input
            type="text"
            inputMode="numeric"
            value={formulario.dia_pago}
            onChange={onCambiarCampo('dia_pago')}
            placeholder="10"
            aria-invalid={!!errores.dia_pago}
            className={claseCampoContrato(!!errores.dia_pago)}
          />
          {errores.dia_pago && <p className="mt-1 text-xs text-rose-400">{errores.dia_pago}</p>}
        </label>
        <label>
          % mora diaria (por día de atraso)
          <input
            type="text"
            inputMode="decimal"
            value={formulario.porcentaje_mora_diaria}
            onChange={onCambiarCampo('porcentaje_mora_diaria')}
            placeholder="0.1"
            aria-invalid={!!errores.porcentaje_mora_diaria}
            className={claseCampoContrato(!!errores.porcentaje_mora_diaria)}
          />
          <span className="mt-1 block text-xs font-normal text-slate-400">
            Tasa <strong className="font-semibold text-slate-400">diaria</strong> (no mensual): se aplica por cada día de atraso sobre el saldo.
            Admite decimales (ej. 0,1 = 0,1 % diario{equivalenciaMora ? `, ≈ ${equivalenciaMora} % en 30 días` : ''}).
          </span>
          {errores.porcentaje_mora_diaria && <p className="mt-1 text-xs text-rose-400">{errores.porcentaje_mora_diaria}</p>}
        </label>
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5">
        <input
          type="checkbox"
          checked={!!formulario.requiere_deposito}
          onChange={onCambiarCampo('requiere_deposito')}
          className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
        />
        <span className="text-sm font-medium text-slate-200">
          Requiere depósito en garantía
          <span className="block text-xs font-normal text-slate-400">
            Se cobra por separado del alquiler, sin mora ni vencimiento mensual.
          </span>
        </span>
      </label>
      {formulario.requiere_deposito && (
        <label>
          Monto del depósito
          <input
            type="text"
            inputMode="decimal"
            value={formulario.deposito_monto}
            onChange={onCambiarCampo('deposito_monto')}
            placeholder="Ej: 150000.00"
            aria-invalid={!!errores.deposito_monto}
            className={claseCampoContrato(!!errores.deposito_monto)}
          />
          {depositoSugerido && String(formulario.monto_mensual ?? '').trim() !== '' && !errores.deposito_monto && (
            <p className="mt-1 text-xs text-slate-400">
              Sugerido igual al canon mensual. Podés editarlo según lo pactado.
            </p>
          )}
          {errores.deposito_monto && <p className="mt-1 text-xs text-rose-400">{errores.deposito_monto}</p>}
        </label>
      )}
      {errorFormulario && (
        <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
      )}
      <button
        type="submit"
        disabled={guardando}
        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
      >
        {guardando ? 'Guardando...' : 'Guardar contrato'}
      </button>
    </form>
  );
}
