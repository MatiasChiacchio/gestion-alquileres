import { useEffect, useMemo, useState } from 'react';
import { CheckCircle, Search, X, XCircle } from 'lucide-react';
import { cambiarEstadoContrato, createContrato, getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getPropiedades } from '../api/propiedadService';

const valoresIniciales = {
  propiedad_id: '',
  inquilino_id: '',
  fecha_inicio: '',
  fecha_fin: '',
  monto_mensual: '',
};

const claseInsignia = (estado) => {
  const base = 'inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
  if (estado === 'activo') return `${base} border border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
  if (estado === 'finalizado') return `${base} border border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300`;
  return `${base} border border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/60 dark:text-rose-400`;
};

// "2026-08-01" -> "01/08/2026" (corte a 10 chars, sin conversiones de zona horaria).
const formatearFecha = (fechaISO) => {
  if (!fechaISO) return '—';
  const [anio, mes, dia] = String(fechaISO).slice(0, 10).split('-');
  if (!anio || !mes || !dia) return String(fechaISO);
  return `${dia}/${mes}/${anio}`;
};

const formatoMoneda = (valor) => {
  const numero = Number(valor);
  if (Number.isNaN(numero)) return '0,00';
  return numero.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export default function ContratosPage() {
  const [contratos, setContratos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [accionandoId, setAccionandoId] = useState(null);
  const [busquedaContrato, setBusquedaContrato] = useState('');
  const [filtroEstado, setFiltroEstado] = useState('todos');

  const cargarDatos = async () => {
    try {
      setCargando(true);
      setError(null);
      const [datosContratos, datosPropiedades, datosInquilinos] = await Promise.all([
        getContratos(),
        getPropiedades(),
        getInquilinos(),
      ]);
      setContratos(Array.isArray(datosContratos) ? datosContratos : []);
      setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
      setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
    } catch (err) {
      console.error('Error al traer contratos:', err);
      setError('No se pudieron cargar los contratos. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarDatos();
  }, []);

  const propiedadPorId = Object.fromEntries(propiedades.map((p) => [p.id, p]));
  const inquilinoPorId = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
  const propiedadesDisponibles = propiedades.filter((p) => p.estado === 'disponible');

  const actualizarCampo = (campo) => (evento) => {
    setFormulario((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario(valoresIniciales);
    setErrorFormulario(null);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    if (!formulario.propiedad_id) {
      setErrorFormulario('Seleccioná una propiedad.');
      return;
    }
    if (!formulario.inquilino_id) {
      setErrorFormulario('Seleccioná un inquilino.');
      return;
    }
    if (!formulario.fecha_inicio || !formulario.fecha_fin) {
      setErrorFormulario('Las fechas de inicio y fin son obligatorias.');
      return;
    }
    if (formulario.fecha_fin <= formulario.fecha_inicio) {
      setErrorFormulario('La fecha de fin debe ser posterior a la fecha de inicio.');
      return;
    }
    if (formulario.monto_mensual === '' || Number(formulario.monto_mensual) <= 0) {
      setErrorFormulario('El monto mensual debe ser mayor a 0.');
      return;
    }

    try {
      setGuardando(true);
      await createContrato({
        propiedad_id: Number(formulario.propiedad_id),
        inquilino_id: Number(formulario.inquilino_id),
        fecha_inicio: formulario.fecha_inicio,
        fecha_fin: formulario.fecha_fin,
        monto_mensual: formulario.monto_mensual,
      });
      cerrarFormulario();
      await cargarDatos();
    } catch (err) {
      console.error('Error al crear contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar el contrato. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const manejarCambioEstado = async (contrato, nuevoEstado) => {
    const accion = nuevoEstado === 'finalizado' ? 'Finalizar' : 'Rescindir';
    const confirmado = window.confirm(
      `¿${accion} el contrato #${contrato.id}? La propiedad volverá a estar disponible.`
    );
    if (!confirmado) return;
    try {
      setAccionandoId(contrato.id);
      setError(null);
      await cambiarEstadoContrato(contrato.id, nuevoEstado);
      await cargarDatos();
    } catch (err) {
      console.error(`Error al ${accion.toLowerCase()} contrato:`, err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setError(mensajeBackend || `No se pudo ${accion.toLowerCase()} el contrato. Intentá de nuevo.`);
    } finally {
      setAccionandoId(null);
    }
  };

  const nombreInquilino = (contrato) => {
    const inquilino = inquilinoPorId[contrato.inquilino_id];
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `ID ${contrato.inquilino_id}`;
  };

  const direccionPropiedad = (contrato) => {
    const propiedad = propiedadPorId[contrato.propiedad_id];
    return propiedad ? propiedad.direccion : `ID ${contrato.propiedad_id}`;
  };

  const dniInquilino = (contrato) => inquilinoPorId[contrato.inquilino_id]?.dni ?? '—';

  const tipoPropiedad = (contrato) => propiedadPorId[contrato.propiedad_id]?.tipo ?? null;

  const contratosFiltrados = useMemo(() => {
    const texto = busquedaContrato.trim().toLowerCase().replace(/^#/, '');
    const inquilinoMap = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
    const propiedadMap = Object.fromEntries(propiedades.map((p) => [p.id, p]));
    return contratos.filter((contrato) => {
      if (filtroEstado !== 'todos' && contrato.estado !== filtroEstado) return false;
      if (!texto) return true;
      const inquilino = inquilinoMap[contrato.inquilino_id];
      const propiedad = propiedadMap[contrato.propiedad_id];
      const campos = [
        inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '',
        inquilino?.dni,
        propiedad?.direccion,
        String(contrato.id),
      ];
      return campos.some((campo) => String(campo ?? '').toLowerCase().includes(texto));
    });
  }, [contratos, inquilinos, propiedades, busquedaContrato, filtroEstado]);

  const filtrosContratosActivos = busquedaContrato.trim() !== '' || filtroEstado !== 'todos';

  const limpiarFiltrosContratos = () => {
    setBusquedaContrato('');
    setFiltroEstado('todos');
  };

  const accionesContrato = (contrato, tamano = 'normal') => {
    if (contrato.estado !== 'activo') {
      const etiqueta = contrato.estado === 'finalizado' ? 'Completado' : 'Rescindido';
      return <span className="text-xs text-gray-400 dark:text-slate-500">{etiqueta} — sin acciones</span>;
    }
    const claseBase =
      tamano === 'compacto'
        ? 'rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50'
        : 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors disabled:opacity-50';
    const deshabilitado = accionandoId === contrato.id;
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => manejarCambioEstado(contrato, 'finalizado')}
          disabled={deshabilitado}
          title="Finalizar"
          aria-label={`Finalizar contrato ${contrato.id}`}
          className={`${claseBase} text-green-700 dark:text-emerald-400`}
        >
          <CheckCircle size={16} />
          {tamano !== 'compacto' && 'Finalizar'}
        </button>
        <button
          type="button"
          onClick={() => manejarCambioEstado(contrato, 'rescindido')}
          disabled={deshabilitado}
          title="Rescindir"
          aria-label={`Rescindir contrato ${contrato.id}`}
          className={`${claseBase} text-red-700 dark:text-rose-400`}
        >
          <XCircle size={16} />
          {tamano !== 'compacto' && 'Rescindir'}
        </button>
      </div>
    );
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Contratos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-700 dark:hover:bg-emerald-500"
        >
          {mostrarFormulario ? 'Cancelar' : 'Nuevo Contrato'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-xl border border-slate-200 bg-white dark:bg-slate-900 p-4 text-sm text-slate-800 shadow-sm dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-200"
        >
          <label>
            Propiedad
            <select
              value={formulario.propiedad_id}
              onChange={actualizarCampo('propiedad_id')}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            >
              <option value="">Seleccionar...</option>
              {propiedadesDisponibles.map((propiedad) => (
                <option key={propiedad.id} value={propiedad.id}>
                  {propiedad.direccion} (${propiedad.precio_base})
                </option>
              ))}
            </select>
          </label>
          <label>
            Inquilino
            <select
              value={formulario.inquilino_id}
              onChange={actualizarCampo('inquilino_id')}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            >
              <option value="">Seleccionar...</option>
              {inquilinos.map((inquilino) => (
                <option key={inquilino.id} value={inquilino.id}>
                  {inquilino.nombre} {inquilino.apellido} (DNI {inquilino.dni})
                </option>
              ))}
            </select>
          </label>
          <label>
            Fecha inicio
            <input
              type="date"
              value={formulario.fecha_inicio}
              onChange={actualizarCampo('fecha_inicio')}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            />
          </label>
          <label>
            Fecha fin
            <input
              type="date"
              value={formulario.fecha_fin}
              onChange={actualizarCampo('fecha_fin')}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            />
          </label>
          <label>
            Monto mensual
            <input
              type="number"
              step="0.01"
              min="0"
              value={formulario.monto_mensual}
              onChange={actualizarCampo('monto_mensual')}
              placeholder="Ej: 150000.00"
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            />
          </label>
          {errorFormulario && (
            <p role="alert" className="m-0 text-sm text-rose-600 dark:text-rose-400">{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-700 dark:hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar contrato'}
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {cargando && <p>Cargando contratos...</p>}

        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
        )}

        {!cargando && !error && contratos.length === 0 && (
          <p>No hay contratos registrados.</p>
        )}

        {!cargando && !error && contratos.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
                <input
                  type="text"
                  value={busquedaContrato}
                  onChange={(e) => setBusquedaContrato(e.target.value)}
                  placeholder="Buscar por inquilino, DNI, dirección o #contrato..."
                  aria-label="Buscar contratos"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
                />
              </div>
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
                aria-label="Filtrar por estado"
                className="rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
              >
                <option value="todos">Todos los estados</option>
                <option value="activo">activo</option>
                <option value="finalizado">finalizado</option>
                <option value="rescindido">rescindido</option>
              </select>
              {filtrosContratosActivos && (
                <button
                  type="button"
                  onClick={limpiarFiltrosContratos}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>

            <p className="mb-3 text-sm text-gray-500 dark:text-slate-400">
              Mostrando {contratosFiltrados.length} de {contratos.length} contratos
            </p>

            {contratosFiltrados.length === 0 ? (
              <p>No se encontraron contratos con los filtros aplicados.</p>
            ) : (
              <>
                <div className="hidden w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm md:block">
                  <table className="w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    <thead className="bg-slate-100/80 dark:bg-slate-950/50">
                      <tr>
                        <th scope="col" className="w-24 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400"># Contrato</th>
                        <th scope="col" className="min-w-[220px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Inmueble</th>
                        <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Inquilino</th>
                        <th scope="col" className="w-52 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Vigencia</th>
                        <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Canon mensual</th>
                        <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Estado</th>
                        <th scope="col" className="w-52 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                      {contratosFiltrados.map((contrato) => (
                        <tr key={contrato.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="whitespace-nowrap px-4 py-3 font-bold text-gray-900 dark:text-slate-100">#{contrato.id}</td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900 dark:text-slate-100">{direccionPropiedad(contrato)}</p>
                            {tipoPropiedad(contrato) && (
                              <p className="text-xs capitalize text-gray-500 dark:text-slate-400">{tipoPropiedad(contrato)}</p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900 dark:text-slate-100">{nombreInquilino(contrato)}</p>
                            <p className="text-xs text-gray-500 dark:text-slate-400">DNI {dniInquilino(contrato)}</p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-slate-300">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-slate-100">
                            ${formatoMoneda(contrato.monto_mensual)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <span className={claseInsignia(contrato.estado)}>{contrato.estado}</span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="flex justify-end">{accionesContrato(contrato, 'compacto')}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2 md:hidden">
                  {contratosFiltrados.map((contrato) => (
                    <div key={contrato.id} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-3 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-gray-900 dark:text-slate-100">Contrato #{contrato.id}</p>
                          <p className="text-sm font-semibold text-gray-800 dark:text-slate-200">{direccionPropiedad(contrato)}</p>
                          <p className="text-xs text-gray-500 dark:text-slate-400">
                            {nombreInquilino(contrato)} · DNI {dniInquilino(contrato)}
                          </p>
                        </div>
                        <span className={claseInsignia(contrato.estado)}>{contrato.estado}</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs text-gray-500 dark:text-slate-400">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </p>
                          <p className="font-bold tabular-nums text-gray-900 dark:text-slate-100">${formatoMoneda(contrato.monto_mensual)}</p>
                        </div>
                        {accionesContrato(contrato, 'compacto')}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
