import { useEffect, useMemo, useState } from 'react';
import { Edit, Search, Trash2, X } from 'lucide-react';
import { createPropiedad, deletePropiedad, getPropiedades, updatePropiedad } from '../api/propiedadService';

const valoresIniciales = { direccion: '', tipo: '', precio_base: '' };
const ESTADOS = ['disponible', 'alquilada', 'mantenimiento'];

export default function PropiedadesPage() {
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
    const base = 'inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold';
    if (estado === 'disponible') return `${base} bg-green-100 text-green-800`;
    if (estado === 'alquilada') return `${base} bg-blue-100 text-blue-800`;
    return `${base} bg-amber-100 text-amber-800`;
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
          className="rounded p-1.5 text-gray-700 hover:bg-gray-100"
        >
          <Edit size={16} />
        </button>
        <button
          type="button"
          onClick={() => manejarEliminar(propiedad)}
          disabled={deshabilitado}
          title="Eliminar"
          aria-label={`Eliminar ${propiedad.direccion}`}
          className="rounded p-1.5 text-red-700 hover:bg-gray-100 disabled:opacity-50"
        >
          <Trash2 size={16} />
        </button>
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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h1>Propiedades Registradas</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
        >
          {mostrarFormulario ? 'Cancelar' : 'Nueva Propiedad'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          style={{ marginTop: '15px', border: '1px solid #ccc', borderRadius: '8px', padding: '15px', display: 'grid', gap: '10px', maxWidth: '450px' }}
        >
          <label>
            Dirección
            <input
              type="text"
              value={formulario.direccion}
              onChange={actualizarCampo('direccion')}
              placeholder="Ej: Av. Siempre Viva 123"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Tipo
            <select
              value={formulario.tipo}
              onChange={actualizarCampo('tipo')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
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
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          {errorFormulario && (
            <p role="alert" style={{ color: 'red', margin: 0 }}>{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: guardando ? 'wait' : 'pointer' }}
          >
            {guardando ? 'Guardando...' : 'Guardar propiedad'}
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="relative min-w-52 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={filtroTexto}
              onChange={(e) => setFiltroTexto(e.target.value)}
              placeholder="Buscar por dirección..."
              aria-label="Buscar propiedades por dirección"
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-10 pr-4 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <select
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value)}
            aria-label="Filtrar por tipo de inmueble"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            >
              <X size={16} /> Limpiar filtros
            </button>
          )}
        </div>

        {!cargando && !error && propiedades.length > 0 && (
          <p className="mb-3 text-sm text-gray-500">
            Mostrando {propiedadesFiltradas.length} de {propiedades.length} propiedades
          </p>
        )}

        {cargando && <p>Cargando propiedades...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && propiedades.length === 0 && (
          <p>No hay propiedades registradas.</p>
        )}

        {!cargando && !error && propiedades.length > 0 && propiedadesFiltradas.length === 0 && (
          <p>No se encontraron propiedades con los filtros seleccionados.</p>
        )}

        {!cargando && !error && propiedadesFiltradas.length > 0 && (
          <>
            <div className="hidden w-full overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm md:block">
              <table className="w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th scope="col" className="min-w-[240px] px-4 py-3 text-left font-semibold text-gray-600">Dirección</th>
                    <th scope="col" className="w-36 px-4 py-3 text-center font-semibold text-gray-600">Tipo</th>
                    <th scope="col" className="w-36 px-4 py-3 text-right font-semibold text-gray-600">Precio base</th>
                    <th scope="col" className="w-40 px-4 py-3 text-center font-semibold text-gray-600">Estado</th>
                    <th scope="col" className="w-44 px-4 py-3 text-right font-semibold text-gray-600">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {propiedadesFiltradas.map((propiedad) => (
                    <tr key={propiedad.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-900">{propiedad.direccion}</p>
                        <p className="text-xs text-gray-500">ID #{propiedad.id}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        {propiedad.tipo ? (
                          <span className="inline-block rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-700">
                            {propiedad.tipo}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900">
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
                <div key={propiedad.id} className="rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-gray-900">{propiedad.direccion}</p>
                      <p className="text-xs text-gray-500">
                        {[propiedad.tipo, `ID #${propiedad.id}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className={claseInsigniaEstado(propiedad.estado)}>{propiedad.estado}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="font-bold tabular-nums text-gray-900">${formatoMoneda(propiedad.precio_base)}</span>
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
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 50 }}
          onClick={(e) => { if (e.target === e.currentTarget) cerrarEdicion(); }}
        >
          <form
            onSubmit={manejarEnvioEdicion}
            style={{ backgroundColor: '#fff', borderRadius: '8px', padding: '20px', display: 'grid', gap: '10px', width: '100%', maxWidth: '450px' }}
          >
            <h2 style={{ margin: 0 }}>Editar propiedad #{propiedadEnEdicion.id}</h2>
            <label>
              Dirección
              <input
                type="text"
                value={formEdicion.direccion}
                onChange={actualizarCampoEdicion('direccion')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Tipo
              <select
                value={formEdicion.tipo ?? ''}
                onChange={actualizarCampoEdicion('tipo')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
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
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Estado
              <select
                value={formEdicion.estado}
                onChange={actualizarCampoEdicion('estado')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              >
                {ESTADOS.map((estado) => (
                  <option key={estado} value={estado}>{estado}</option>
                ))}
              </select>
            </label>
            {errorEdicion && (
              <p role="alert" style={{ color: 'red', margin: 0 }}>{errorEdicion}</p>
            )}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={cerrarEdicion}
                disabled={guardandoEdicion}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoEdicion}
                style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: guardandoEdicion ? 'wait' : 'pointer' }}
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
