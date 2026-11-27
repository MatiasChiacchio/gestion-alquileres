import { MapPin } from 'lucide-react';
import { formatCurrency } from '../../utils/formatters.js';
import {
  LONGITUD_MAX_LOCALIDAD,
  LONGITUD_MAX_PROVINCIA,
  esDepartamento,
} from '../../utils/propiedades.js';

const CLASE_INPUT_BASE_PROPIEDAD =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoPropiedad = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_PROPIEDAD} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_PROPIEDAD} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function FormularioPropiedad({
  formulario,
  errores,
  errorFormulario,
  guardando,
  propietarios,
  onCambiarCampo,
  onEnviar,
}) {
  return (
    <form
      onSubmit={onEnviar}
      className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
    >
      <label>
        <span className="inline-flex items-center gap-1.5">
          <MapPin size={15} className="text-slate-500" />
          Provincia
        </span>
        <input
          type="text"
          value={formulario.provincia}
          onChange={onCambiarCampo('provincia')}
          placeholder="Ej: Formosa"
          maxLength={LONGITUD_MAX_PROVINCIA}
          aria-invalid={!!errores.provincia}
          className={claseCampoPropiedad(!!errores.provincia)}
        />
        {errores.provincia && <p className="mt-1 text-xs text-rose-400">{errores.provincia}</p>}
      </label>
      <label>
        Localidad
        <input
          type="text"
          value={formulario.localidad}
          onChange={onCambiarCampo('localidad')}
          placeholder="Ej: Formosa, Clorinda"
          maxLength={LONGITUD_MAX_LOCALIDAD}
          aria-invalid={!!errores.localidad}
          className={claseCampoPropiedad(!!errores.localidad)}
        />
        {errores.localidad && <p className="mt-1 text-xs text-rose-400">{errores.localidad}</p>}
      </label>
      <label>
        Dirección
        <input
          type="text"
          value={formulario.direccion}
          onChange={onCambiarCampo('direccion')}
          placeholder="Ej: Av. Siempre Viva 123"
          aria-invalid={!!errores.direccion}
          className={claseCampoPropiedad(!!errores.direccion)}
        />
        {errores.direccion && <p className="mt-1 text-xs text-rose-400">{errores.direccion}</p>}
      </label>
      <label>
        Tipo
        <select
          value={formulario.tipo}
          onChange={onCambiarCampo('tipo')}
          aria-invalid={!!errores.tipo}
          className={claseCampoPropiedad(!!errores.tipo)}
        >
          <option value="">Seleccionar...</option>
          <option value="Departamento">Departamento</option>
          <option value="Casa">Casa</option>
          <option value="Local Comercial">Local Comercial</option>
          <option value="Garage">Garage</option>
        </select>
        {errores.tipo && <p className="mt-1 text-xs text-rose-400">{errores.tipo}</p>}
      </label>
      <label>
        Propietario (opcional)
        <select
          value={formulario.propietario_id ?? ''}
          onChange={onCambiarCampo('propietario_id')}
          className={claseCampoPropiedad(false)}
        >
          <option value="">Sin asignar</option>
          {propietarios.map((p) => (
            <option key={p.id} value={p.id}>{p.nombre_completo}</option>
          ))}
        </select>
      </label>
      {esDepartamento(formulario.tipo) && (
        <fieldset className="grid gap-3 rounded-xl border border-emerald-800/60 bg-emerald-950/30 p-4">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-emerald-400">
            Datos del Departamento
          </legend>
          <label>
            Piso *
            <input
              type="text"
              value={formulario.piso}
              onChange={onCambiarCampo('piso')}
              placeholder="Ej: 4, PB, 12"
              maxLength={10}
              aria-invalid={!!errores.piso}
              className={claseCampoPropiedad(!!errores.piso)}
            />
            {errores.piso && <p className="mt-1 text-xs text-rose-400">{errores.piso}</p>}
          </label>
          <label>
            Departamento / Unidad *
            <input
              type="text"
              value={formulario.numero_depto}
              onChange={onCambiarCampo('numero_depto')}
              placeholder="Ej: A, 4B, 02"
              maxLength={10}
              aria-invalid={!!errores.numero_depto}
              className={claseCampoPropiedad(!!errores.numero_depto)}
            />
            {errores.numero_depto && <p className="mt-1 text-xs text-rose-400">{errores.numero_depto}</p>}
          </label>
          <label>
            Torre (opcional)
            <input
              type="text"
              value={formulario.torre}
              onChange={onCambiarCampo('torre')}
              placeholder="Ej: Torre Norte"
              maxLength={50}
              aria-invalid={!!errores.torre}
              className={claseCampoPropiedad(!!errores.torre)}
            />
            {errores.torre && <p className="mt-1 text-xs text-rose-400">{errores.torre}</p>}
          </label>
          <label>
            Expensas (opcional)
            <input
              type="text"
              inputMode="decimal"
              value={formulario.expensas}
              onChange={onCambiarCampo('expensas')}
              placeholder="Ej: 25000.00"
              aria-invalid={!!errores.expensas}
              className={claseCampoPropiedad(!!errores.expensas)}
            />
            {errores.expensas ? (
              <p className="mt-1 text-xs text-rose-400">{errores.expensas}</p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">
                {String(formulario.expensas ?? '').trim() === ''
                  ? 'Sin expensas: se cobra solo el canon.'
                  : `Equivale a ${formatCurrency(Number(formulario.expensas), true)} por mes.`}
              </p>
            )}
          </label>
        </fieldset>
      )}
      <label>
        Precio base
        <input
          type="text"
          inputMode="decimal"
          value={formulario.precio_base}
          onChange={onCambiarCampo('precio_base')}
          placeholder="Ej: 150000.00"
          aria-invalid={!!errores.precio_base}
          className={claseCampoPropiedad(!!errores.precio_base)}
        />
        {errores.precio_base && <p className="mt-1 text-xs text-rose-400">{errores.precio_base}</p>}
      </label>
      {errorFormulario && (
        <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
      )}
      <button
        type="submit"
        disabled={guardando}
        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
      >
        {guardando ? 'Guardando...' : 'Guardar propiedad'}
      </button>
    </form>
  );
}
