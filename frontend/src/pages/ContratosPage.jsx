import { useEffect, useState } from 'react';
import { CheckCircle, XCircle } from 'lucide-react';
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

const estiloInsignia = (estado) => {
  const base = { display: 'inline-block', padding: '2px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 'bold' };
  if (estado === 'activo') return { ...base, backgroundColor: '#e6f4ea', color: '#137333', border: '1px solid #137333' };
  if (estado === 'finalizado') return { ...base, backgroundColor: '#f1f3f4', color: '#5f6368', border: '1px solid #9aa0a6' };
  return { ...base, backgroundColor: '#fce8e6', color: '#a50e0e', border: '1px solid #d93025' };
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

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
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
          <div style={{ display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            {contratos.map((contrato) => (
              <div key={contrato.id} style={{ border: '1px solid #ccc', borderRadius: '8px', padding: '15px' }}>
                <h3>Contrato #{contrato.id}</h3>
                <p><strong>Propiedad:</strong> {direccionPropiedad(contrato)}</p>
                <p><strong>Inquilino:</strong> {nombreInquilino(contrato)}</p>
                <p><strong>Inicio:</strong> {contrato.fecha_inicio} <strong>Fin:</strong> {contrato.fecha_fin}</p>
                <p><strong>Monto mensual:</strong> ${contrato.monto_mensual}</p>
                <p><strong>Estado:</strong> <span style={estiloInsignia(contrato.estado)}>{contrato.estado}</span></p>
                {contrato.estado === 'activo' ? (
                  <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                    <button
                      type="button"
                      onClick={() => manejarCambioEstado(contrato, 'finalizado')}
                      disabled={accionandoId === contrato.id}
                      title="Finalizar"
                      aria-label={`Finalizar contrato ${contrato.id}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #137333', color: '#137333', cursor: accionandoId === contrato.id ? 'wait' : 'pointer' }}
                    >
                      <CheckCircle size={16} /> Finalizar
                    </button>
                    <button
                      type="button"
                      onClick={() => manejarCambioEstado(contrato, 'rescindido')}
                      disabled={accionandoId === contrato.id}
                      title="Rescindir"
                      aria-label={`Rescindir contrato ${contrato.id}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #a00', color: '#a00', cursor: accionandoId === contrato.id ? 'wait' : 'pointer' }}
                    >
                      <XCircle size={16} /> Rescindir
                    </button>
                  </div>
                ) : (
                  <p style={{ marginTop: '12px', color: '#5f6368', fontSize: '13px' }}>
                    Contrato {contrato.estado} — sin acciones disponibles.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
