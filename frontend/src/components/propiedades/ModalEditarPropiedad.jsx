import { useId } from 'react';
import { TriangleExclamationPoint, Check, MapPin, X } from 'lucide-react';
import DialogoNativo from '../ui/DialogoNativo.jsx';
import { formatCurrency } from '../../utils/formatters.js';
import {
  LONGITUD_MAX_LOCALIDAD,
  LONGITUD_MAX_MOTIVO_MANTENIMIENTO,
  LONGITUD_MAX_PROVINCIA,
  esDepartamento,
} from '../../utils/propiedades.js';

const ESTADOS = ['disponible', 'alquilada', 'mantenimiento'];
const CLASE_INPUT_BASE_PROPIEDAD =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoPropiedad = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_PROPIEDAD} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_PROPIEDAD} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function ModalEditarPropiedad({
  propiedad,
  formEdicion,
  erroresEdicion,
  errorEdicion,
  guardandoEdicion,
  guardandoExpensas,
  feedbackExpensas,
  propietarios,
  onCambiarCampo,
  onGuardarExpensasRapido,
  onEnviar,
  onSolicitarCerrar,
}) {
  const idTitulo = useId();
  if (!propiedad) return null;

  return (
    <DialogoNativo
      abierto={Boolean(propiedad)}
      onCerrar={onSolicitarCerrar}
      onSolicitudCierre={onSolicitarCerrar}
      etiquetaId={idTitulo}
      bloquearCierre={guardandoEdicion || guardandoExpensas}
    >
      <form
        onSubmit={onEnviar}
        className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/95 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-800/80 bg-slate-900/95 p-6 backdrop-blur">
          <h1 id={idTitulo} className="m-0 text-lg font-semibold tracking-tight text-slate-100">Editar propiedad #{propiedad.id}</h1>
          <button
            type="button"
            onClick={onSolicitarCerrar}
            aria-label="Cerrar edición"
            title="Cerrar"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-3 overflow-y-auto p-6 [scrollbar-width:thin] [scrollbar-color:var(--color-slate-700)_transparent]">
          <label>
            <span className="inline-flex items-center gap-1.5">
              <MapPin size={15} className="text-slate-500" />
              Provincia
            </span>
            <input
              type="text"
              value={formEdicion.provincia}
              onChange={onCambiarCampo('provincia')}
              maxLength={LONGITUD_MAX_PROVINCIA}
              aria-invalid={!!erroresEdicion.provincia}
              className={claseCampoPropiedad(!!erroresEdicion.provincia)}
            />
            {erroresEdicion.provincia && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.provincia}</p>}
          </label>
          <label>
            Localidad
            <input
              type="text"
              value={formEdicion.localidad}
              onChange={onCambiarCampo('localidad')}
              maxLength={LONGITUD_MAX_LOCALIDAD}
              aria-invalid={!!erroresEdicion.localidad}
              className={claseCampoPropiedad(!!erroresEdicion.localidad)}
            />
            {erroresEdicion.localidad && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.localidad}</p>}
          </label>
          <label>
            Dirección
            <input
              type="text"
              value={formEdicion.direccion}
              onChange={onCambiarCampo('direccion')}
              aria-invalid={!!erroresEdicion.direccion}
              className={claseCampoPropiedad(!!erroresEdicion.direccion)}
            />
            {erroresEdicion.direccion && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.direccion}</p>}
          </label>
          <label>
            Tipo
            <select
              value={formEdicion.tipo ?? ''}
              onChange={onCambiarCampo('tipo')}
              aria-invalid={!!erroresEdicion.tipo}
              className={claseCampoPropiedad(!!erroresEdicion.tipo)}
            >
              <option value="">Sin tipo</option>
              <option value="Departamento">Departamento</option>
              <option value="Casa">Casa</option>
              <option value="Local Comercial">Local Comercial</option>
              <option value="Garage">Garage</option>
            </select>
            {erroresEdicion.tipo && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.tipo}</p>}
          </label>
          <label>
            Propietario (opcional)
            <select
              value={formEdicion.propietario_id ?? ''}
              onChange={onCambiarCampo('propietario_id')}
              className={claseCampoPropiedad(false)}
            >
              <option value="">Sin asignar</option>
              {propietarios.map((p) => (
                <option key={p.id} value={p.id}>{p.nombre_completo}</option>
              ))}
            </select>
          </label>
          {esDepartamento(formEdicion.tipo) && (
            <fieldset className="grid gap-3 rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-emerald-400">
                Datos del Departamento
              </legend>
              <label>
                Piso *
                <input
                  type="text"
                  value={formEdicion.piso}
                  onChange={onCambiarCampo('piso')}
                  placeholder="Ej: 4, PB, 12"
                  maxLength={10}
                  aria-invalid={!!erroresEdicion.piso}
                  className={claseCampoPropiedad(!!erroresEdicion.piso)}
                />
                {erroresEdicion.piso && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.piso}</p>}
              </label>
              <label>
                Departamento / Unidad *
                <input
                  type="text"
                  value={formEdicion.numero_depto}
                  onChange={onCambiarCampo('numero_depto')}
                  placeholder="Ej: A, 4B, 02"
                  maxLength={10}
                  aria-invalid={!!erroresEdicion.numero_depto}
                  className={claseCampoPropiedad(!!erroresEdicion.numero_depto)}
                />
                {erroresEdicion.numero_depto && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.numero_depto}</p>}
              </label>
              <label>
                Torre (opcional)
                <input
                  type="text"
                  value={formEdicion.torre}
                  onChange={onCambiarCampo('torre')}
                  placeholder="Ej: Torre Norte"
                  maxLength={50}
                  aria-invalid={!!erroresEdicion.torre}
                  className={claseCampoPropiedad(!!erroresEdicion.torre)}
                />
                {erroresEdicion.torre && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.torre}</p>}
              </label>
              <div className="grid gap-2">
                <label>
                  Expensas mensuales (opcional)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={formEdicion.expensas}
                    onChange={onCambiarCampo('expensas')}
                    placeholder="Ej: 25000.00"
                    aria-invalid={!!erroresEdicion.expensas}
                    aria-describedby="ayuda-expensas-edicion"
                    className={claseCampoPropiedad(!!erroresEdicion.expensas)}
                  />
                  {erroresEdicion.expensas ? (
                    <p className="mt-1 text-xs text-rose-400">{erroresEdicion.expensas}</p>
                  ) : (
                    <p id="ayuda-expensas-edicion" className="mt-1 text-xs text-slate-500">
                      {String(formEdicion.expensas ?? '').trim() === ''
                        ? 'Sin expensas: se cobra solo el canon. Usá 0 para quitar las expensas.'
                        : `Equivale a ${formatCurrency(Number(formEdicion.expensas), true)} por mes.`}
                    </p>
                  )}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onGuardarExpensasRapido}
                    disabled={guardandoExpensas || !!erroresEdicion.expensas}
                    className="rounded-lg border border-emerald-700/60 bg-emerald-950/50 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-all hover:bg-emerald-900/50 disabled:cursor-wait disabled:opacity-50"
                  >
                    {guardandoExpensas ? 'Guardando expensas…' : 'Guardar expensas ahora'}
                  </button>
                  <span className="text-[11px] text-slate-500">
                    Aplica a cobros pendientes/futuros, no a pagos ya registrados.
                  </span>
                </div>
                {feedbackExpensas && (
                  <p
                    role="status"
                    className={`m-0 inline-flex items-start gap-1.5 text-xs ${
                      feedbackExpensas.tipo === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {feedbackExpensas.tipo === 'ok' ? (
                      <Check size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <TriangleExclamationPoint size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{feedbackExpensas.mensaje}</span>
                  </p>
                )}
              </div>
            </fieldset>
          )}
          <label>
            Precio base
            <input
              type="text"
              inputMode="decimal"
              value={formEdicion.precio_base}
              onChange={onCambiarCampo('precio_base')}
              aria-invalid={!!erroresEdicion.precio_base}
              className={claseCampoPropiedad(!!erroresEdicion.precio_base)}
            />
            {erroresEdicion.precio_base && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.precio_base}</p>}
          </label>
          <label>
            Estado
            <select
              value={formEdicion.estado}
              onChange={onCambiarCampo('estado')}
              aria-invalid={!!erroresEdicion.estado}
              className={claseCampoPropiedad(!!erroresEdicion.estado)}
            >
              {ESTADOS.map((estado) => (
                <option key={estado} value={estado}>{estado}</option>
              ))}
            </select>
            {erroresEdicion.estado && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.estado}</p>}
          </label>
          {formEdicion.estado === 'mantenimiento' && (
            <label>
              Motivo del mantenimiento
              <textarea
                rows={3}
                value={formEdicion.motivo_mantenimiento}
                onChange={onCambiarCampo('motivo_mantenimiento')}
                placeholder="Ej: Reparación de cañerías en el baño, pintura general, cambio de termotanque…"
                maxLength={LONGITUD_MAX_MOTIVO_MANTENIMIENTO}
                aria-invalid={!!erroresEdicion.motivo_mantenimiento}
                aria-describedby="ayuda-motivo-mantenimiento"
                className={`${claseCampoPropiedad(!!erroresEdicion.motivo_mantenimiento)} resize-y`}
              />
              {erroresEdicion.motivo_mantenimiento ? (
                <p className="mt-1 text-xs text-rose-400">{erroresEdicion.motivo_mantenimiento}</p>
              ) : (
                <p className="mt-1 text-xs text-slate-500">
                  Visible como badge en el listado. Se limpia al volver a disponible o pasar a alquilada.
                </p>
              )}
              <p id="ayuda-motivo-mantenimiento" className="mt-1 text-xs text-slate-500">
                No incluir datos sensibles (salud, ideología, antecedentes o
                información ajena al contrato).
              </p>
            </label>
          )}
          {errorEdicion && (
            <p role="alert" className="m-0 text-sm text-rose-400">{errorEdicion}</p>
          )}
        </div>
        <div className="sticky bottom-0 z-10 flex justify-end gap-3 border-t border-slate-800/80 bg-slate-900/95 p-6 backdrop-blur">
          <button
            type="button"
            onClick={onSolicitarCerrar}
            disabled={guardandoEdicion}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={guardandoEdicion}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardandoEdicion ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </DialogoNativo>
  );
}
