import { useEffect, useMemo, useState } from 'react';
import { Edit, Search, Trash2, X } from 'lucide-react';
import { createPropiedad, deletePropiedad, getPropiedades, updatePropiedad } from '../api/propiedadService';
import { useAuth } from '../context/AuthContext.jsx';

const valoresIniciales = { direccion: '', tipo: '', precio_base: '' };
const ESTADOS = ['disponible', 'alquilada', 'mantenimiento'];

export default function PropiedadesPage() {
  const { isAdmin } = useAuth();
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  // Estado para edición en modal
  const [propiedadEnEdicion, setPropiedadEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState({ direccion: '', tipo: '', precio_base: '', estado: 'disponible' });
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('todos');
  const [filtroEstado, setFiltroEstado] = useState('todos');

  const propiedadesFiltradas = useMemo(() => {
    const texto = filtroTexto.trim().toLowerCase();
    return propiedades.filter((propiedad) => {
      const coincideTexto =
        !texto || String(propiedad.direccion ?? '').toLowerCase().includes(texto);
      const tipo = String(propiedad.tipo ?? '').toLowerCase();
      const coincideTipo =
        filtroTipo === 'todos' ||
        (filtroTipo === 'local' ? tipo.includes('local') : tipo === filtroTipo);
      const coincideEstado = filtroEstado === 'todos' || propiedad.estado === filtroEstado;
      return coincideTexto && coincideTipo && coincideEstado;
    });
  }, [propiedades, filtroTexto, filtroTipo, filtroEstado]);

  const filtrosActivos = filtroTexto.trim() !== '' || filtroTipo !== 'todos' || filtroEstado !== 'todos';

  const limpiarFiltros = () => {
    setFiltroTexto('');
    setFiltroTipo('todos');
    setFiltroEstado('todos');
  };

  const formatoMoneda = (valor) => {
    const numero = Number(valor);
    if (Number.isNaN(numero)) return '0,00';
    return numero.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const claseInsigniaEstado = (estado) => {
    const base = 'inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
    if (estado === 'disponible') return `${base} border border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
    if (estado === 'alquilada') return `${base} border border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/60 dark:text-sky-400`;
    return `${base} border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400`;
  };

  const botonesAccion = (propiedad) => {
    const deshabilitado = eliminandoId === propiedad.id;
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => abrirEdicion(propiedad)}
          title="Editar"
          aria-label={`Editar ${propiedad.direccion}`}
          className="rounded p-1.5 text-gray-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <Edit size={16} />
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => manejarEliminar(propiedad)}
            disabled={deshabilitado}
            title="Eliminar"
            aria-label={`Eliminar ${propiedad.direccion}`}
            className="rounded p-1.5 text-red-700 dark:text-rose-400 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
    );
  };

  const cargarPropiedades = async () => {
    try {
      setCargando(true);
      setError(null);
      const datos = await getPropiedades();
      setPropiedades(Array.isArray(datos) ? datos : []);
    } catch (err) {
      console.error('Error al traer propiedades:', err);
      setError('No se pudieron cargar las propiedades. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarPropiedades();
  }, []);

  const actualizarCampo = (campo) => (evento) => {
    setFormulario((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const actualizarCampoEdicion = (campo) => (evento) => {
    setFormEdicion((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario(valoresIniciales);
    setErrorFormulario(null);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    if (!formulario.direccion.trim()) {
      setErrorFormulario('La dirección es obligatoria.');
      return;
    }
    if (!formulario.tipo) {
      setErrorFormulario('Seleccioná un tipo de propiedad.');
      return;
    }
    if (formulario.precio_base === '' || Number(formulario.precio_base) < 0) {
      setErrorFormulario('El precio base debe ser un número mayor o igual a 0.');
      return;
    }

    try {
      setGuardando(true);
      await createPropiedad({
        direccion: formulario.direccion.trim(),
        tipo: formulario.tipo,
        precio_base: formulario.precio_base,
      });
      cerrarFormulario();
      await cargarPropiedades();
    } catch (err) {
      console.error('Error al crear propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar la propiedad. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const abrirEdicion = (propiedad) => {
    setPropiedadEnEdicion(propiedad);
    setFormEdicion({
      direccion: propiedad.direccion ?? '',
      tipo: propiedad.tipo ?? '',
      precio_base: propiedad.precio_base ?? '',
      estado: propiedad.estado ?? 'disponible',
    });
    setErrorEdicion(null);
  };

  const cerrarEdicion = () => {
    setPropiedadEnEdicion(null);
    setErrorEdicion(null);
    setGuardandoEdicion(false);
  };

  const manejarEnvioEdicion = async (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);

    if (!formEdicion.direccion.trim()) {
      setErrorEdicion('La dirección es obligatoria.');
      return;
    }
    if (formEdicion.precio_base === '' || Number(formEdicion.precio_base) < 0) {
      setErrorEdicion('El precio base debe ser un número mayor o igual a 0.');
      return;
    }
    if (!ESTADOS.includes(formEdicion.estado)) {
      setErrorEdicion('Seleccioná un estado válido.');
      return;
    }

    try {
      setGuardandoEdicion(true);
      await updatePropiedad(propiedadEnEdicion.id, {
        direccion: formEdicion.direccion.trim(),
        tipo: formEdicion.tipo || null,
        precio_base: formEdicion.precio_base,
        estado: formEdicion.estado,
      });
      cerrarEdicion();
      await cargarPropiedades();
    } catch (err) {
      console.error('Error al actualizar propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorEdicion(mensajeBackend || 'No se pudo actualizar la propiedad. Intentá de nuevo.');
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const manejarEliminar = async (propiedad) => {
    const confirmado = window.confirm(`¿Eliminar la propiedad "${propiedad.direccion}"? Esta acción no se puede deshacer.`);
    if (!confirmado) return;
    try {
      setEliminandoId(propiedad.id);
      setError(null);
      await deletePropiedad(propiedad.id);
      await cargarPropiedades();
    } catch (err) {
      console.error('Error al eliminar propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setError(mensajeBackend || 'No se pudo eliminar la propiedad. Intentá de nuevo.');
    } finally {
      setEliminandoId(null);
    }
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Propiedades Registradas</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-700 dark:hover:bg-emerald-500"
        >
          {mostrarFormulario ? 'Cancelar' : 'Nueva Propiedad'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-xl border border-slate-200 bg-white dark:bg-slate-900 p-4 text-sm text-slate-800 shadow-sm dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-200"
        >
          <label>
            Dirección
            <input
              type="text"
              value={formulario.direccion}
              onChange={actualizarCampo('direccion')}
              placeholder="Ej: Av. Siempre Viva 123"
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            />
          </label>
          <label>
            Tipo
            <select
              value={formulario.tipo}
              onChange={actualizarCampo('tipo')}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
            >
              <option value="">Seleccionar...</option>
              <option value="Departamento">Departamento</option>
              <option value="Casa">Casa</option>
              <option value="Local Comercial">Local Comercial</option>
            </select>
          </label>
          <label>
            Precio base
            <input
              type="number"
              step="0.01"
              min="0"
              value={formulario.precio_base}
              onChange={actualizarCampo('precio_base')}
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
            {guardando ? 'Guardando...' : 'Guardar propiedad'}
          </button>
        </form>
      )}

      <div className="mt-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="relative min-w-52 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
            <input
              type="text"
              value={filtroTexto}
              onChange={(e) => setFiltroTexto(e.target.value)}
              placeholder="Buscar por dirección..."
              aria-label="Buscar propiedades por dirección"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
            />
          </div>
          <select
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value)}
            aria-label="Filtrar por tipo de inmueble"
            className="rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
          >
            <option value="todos">Todos los tipos</option>
            <option value="departamento">Departamento</option>
            <option value="casa">Casa</option>
            <option value="local">Local</option>
            <option value="cochera">Cochera</option>
          </select>
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            aria-label="Filtrar por estado operativo"
            className="rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
          >
            <option value="todos">Todos los estados</option>
            <option value="disponible">Disponible</option>
            <option value="alquilada">Alquilada</option>
            <option value="mantenimiento">Mantenimiento</option>
          </select>
          {filtrosActivos && (
            <button
              type="button"
              onClick={limpiarFiltros}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors"
            >
              <X size={16} /> Limpiar filtros
            </button>
          )}
        </div>

        {!cargando && !error && propiedades.length > 0 && (
          <p className="mb-3 text-sm text-gray-500 dark:text-slate-400">
            Mostrando {propiedadesFiltradas.length} de {propiedades.length} propiedades
          </p>
        )}

        {cargando && <p>Cargando propiedades...</p>}

        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
        )}

        {!cargando && !error && propiedades.length === 0 && (
          <p>No hay propiedades registradas.</p>
        )}

        {!cargando && !error && propiedades.length > 0 && propiedadesFiltradas.length === 0 && (
          <p>No se encontraron propiedades con los filtros seleccionados.</p>
        )}

        {!cargando && !error && propiedadesFiltradas.length > 0 && (
          <>
            <div className="hidden w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm md:block">
              <table className="w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                <thead className="bg-slate-100/80 dark:bg-slate-950/50">
                  <tr>
                    <th scope="col" className="min-w-[240px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Dirección</th>
                    <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Tipo</th>
                    <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Precio base</th>
                    <th scope="col" className="w-40 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Estado</th>
                    <th scope="col" className="w-44 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                  {propiedadesFiltradas.map((propiedad) => (
                    <tr key={propiedad.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-900 dark:text-slate-100">{propiedad.direccion}</p>
                        <p className="text-xs text-gray-500 dark:text-slate-400">ID #{propiedad.id}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        {propiedad.tipo ? (
                          <span className="inline-block rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {propiedad.tipo}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400 dark:text-slate-500">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-slate-100">
                        ${formatoMoneda(propiedad.precio_base)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <span className={claseInsigniaEstado(propiedad.estado)}>{propiedad.estado}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex justify-end">{botonesAccion(propiedad)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 md:hidden">
              {propiedadesFiltradas.map((propiedad) => (
                <div key={propiedad.id} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-gray-900 dark:text-slate-100">{propiedad.direccion}</p>
                      <p className="text-xs text-gray-500 dark:text-slate-400">
                        {[propiedad.tipo, `ID #${propiedad.id}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className={claseInsigniaEstado(propiedad.estado)}>{propiedad.estado}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="font-bold tabular-nums text-gray-900 dark:text-slate-100">${formatoMoneda(propiedad.precio_base)}</span>
                    {botonesAccion(propiedad)}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {propiedadEnEdicion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Editar propiedad"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) cerrarEdicion(); }}
        >
          <form
            onSubmit={manejarEnvioEdicion}
            className="grid w-full max-w-md gap-3 rounded-xl border border-slate-200 bg-white dark:bg-slate-900 p-5 text-sm text-slate-800 shadow-xl dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-200"
          >
            <h2 className="m-0 text-lg font-semibold text-slate-900 dark:text-slate-100">Editar propiedad #{propiedadEnEdicion.id}</h2>
            <label>
              Dirección
              <input
                type="text"
                value={formEdicion.direccion}
                onChange={actualizarCampoEdicion('direccion')}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
              />
            </label>
            <label>
              Tipo
              <select
                value={formEdicion.tipo ?? ''}
                onChange={actualizarCampoEdicion('tipo')}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
              >
                <option value="">Sin tipo</option>
                <option value="Departamento">Departamento</option>
                <option value="Casa">Casa</option>
                <option value="Local Comercial">Local Comercial</option>
              </select>
            </label>
            <label>
              Precio base
              <input
                type="number"
                step="0.01"
                min="0"
                value={formEdicion.precio_base}
                onChange={actualizarCampoEdicion('precio_base')}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
              />
            </label>
            <label>
              Estado
              <select
                value={formEdicion.estado}
                onChange={actualizarCampoEdicion('estado')}
                className="mt-1 block w-full rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
              >
                {ESTADOS.map((estado) => (
                  <option key={estado} value={estado}>{estado}</option>
                ))}
              </select>
            </label>
            {errorEdicion && (
              <p role="alert" className="m-0 text-sm text-rose-600 dark:text-rose-400">{errorEdicion}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={cerrarEdicion}
                disabled={guardandoEdicion}
                className="rounded-lg border border-slate-300 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-700 transition-all hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoEdicion}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-700 dark:hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
              >
                {guardandoEdicion ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
