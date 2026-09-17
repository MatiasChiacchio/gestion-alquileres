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
  const base = 'inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold';
  if (estado === 'activo') return `${base} bg-green-100 text-green-800`;
  if (estado === 'finalizado') return `${base} bg-gray-100 text-gray-700`;
  return `${base} bg-red-100 text-red-800`;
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
      return <span className="text-xs text-gray-400">{etiqueta} — sin acciones</span>;
    }
    const claseBase =
      tamano === 'compacto'
        ? 'rounded p-1.5 hover:bg-gray-100 disabled:opacity-50'
        : 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-gray-50 disabled:opacity-50';
    const deshabilitado = accionandoId === contrato.id;
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => manejarCambioEstado(contrato, 'finalizado')}
          disabled={deshabilitado}
          title="Finalizar"
          aria-label={`Finalizar contrato ${contrato.id}`}
          className={`${claseBase} text-green-700`}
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
          className={`${claseBase} text-red-700`}
        >
          <XCircle size={16} />
          {tamano !== 'compacto' && 'Rescindir'}
        </button>
      </div>
    );
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h1>Contratos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
        >
          {mostrarFormulario ? 'Cancelar' : 'Nuevo Contrato'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          style={{ marginTop: '15px', border: '1px solid #ccc', borderRadius: '8px', padding: '15px', display: 'grid', gap: '10px', maxWidth: '450px' }}
        >
          <label>
            Propiedad
            <select
              value={formulario.propiedad_id}
              onChange={actualizarCampo('propiedad_id')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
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
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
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
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Fecha fin
            <input
              type="date"
              value={formulario.fecha_fin}
              onChange={actualizarCampo('fecha_fin')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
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
            {guardando ? 'Guardando...' : 'Guardar contrato'}
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {cargando && <p>Cargando contratos...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && contratos.length === 0 && (
          <p>No hay contratos registrados.</p>
        )}

        {!cargando && !error && contratos.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={busquedaContrato}
                  onChange={(e) => setBusquedaContrato(e.target.value)}
                  placeholder="Buscar por inquilino, DNI, dirección o #contrato..."
                  aria-label="Buscar contratos"
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-10 pr-4 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
                aria-label="Filtrar por estado"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                >
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>

            <p className="mb-3 text-sm text-gray-500">
              Mostrando {contratosFiltrados.length} de {contratos.length} contratos
            </p>

            {contratosFiltrados.length === 0 ? (
              <p>No se encontraron contratos con los filtros aplicados.</p>
            ) : (
              <>
                <div className="hidden w-full overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm md:block">
                  <table className="w-full divide-y divide-gray-200 text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th scope="col" className="w-24 px-4 py-3 text-left font-semibold text-gray-600"># Contrato</th>
                        <th scope="col" className="min-w-[220px] px-4 py-3 text-left font-semibold text-gray-600">Inmueble</th>
                        <th scope="col" className="min-w-[200px] px-4 py-3 text-left font-semibold text-gray-600">Inquilino</th>
                        <th scope="col" className="w-52 px-4 py-3 text-left font-semibold text-gray-600">Vigencia</th>
                        <th scope="col" className="w-36 px-4 py-3 text-right font-semibold text-gray-600">Canon mensual</th>
                        <th scope="col" className="w-36 px-4 py-3 text-center font-semibold text-gray-600">Estado</th>
                        <th scope="col" className="w-52 px-4 py-3 text-right font-semibold text-gray-600">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {contratosFiltrados.map((contrato) => (
                        <tr key={contrato.id} className="hover:bg-gray-50">
                          <td className="whitespace-nowrap px-4 py-3 font-bold text-gray-900">#{contrato.id}</td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900">{direccionPropiedad(contrato)}</p>
                            {tipoPropiedad(contrato) && (
                              <p className="text-xs capitalize text-gray-500">{tipoPropiedad(contrato)}</p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900">{nombreInquilino(contrato)}</p>
                            <p className="text-xs text-gray-500">DNI {dniInquilino(contrato)}</p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-gray-700">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900">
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
                    <div key={contrato.id} className="rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-gray-900">Contrato #{contrato.id}</p>
                          <p className="text-sm font-semibold text-gray-800">{direccionPropiedad(contrato)}</p>
                          <p className="text-xs text-gray-500">
                            {nombreInquilino(contrato)} · DNI {dniInquilino(contrato)}
                          </p>
                        </div>
                        <span className={claseInsignia(contrato.estado)}>{contrato.estado}</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs text-gray-500">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </p>
                          <p className="font-bold tabular-nums text-gray-900">${formatoMoneda(contrato.monto_mensual)}</p>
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
