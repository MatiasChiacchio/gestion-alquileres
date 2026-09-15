import { useEffect, useState } from 'react';
import { createPropiedad, getPropiedades } from '../api/propiedadService';

const valoresIniciales = { direccion: '', tipo: '', precio_base: '' };

export default function PropiedadesPage() {
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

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

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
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
        {cargando && <p>Cargando propiedades...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && propiedades.length === 0 && (
          <p>No hay propiedades registradas.</p>
        )}

        {!cargando && !error && propiedades.length > 0 && (
          <div style={{ display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
            {propiedades.map((propiedad) => (
              <div key={propiedad.id} style={{ border: '1px solid #ccc', borderRadius: '8px', padding: '15px' }}>
                <h3>{propiedad.direccion}</h3>
                <p><strong>Tipo:</strong> {propiedad.tipo ?? '-'}</p>
                <p><strong>Estado:</strong> {propiedad.estado}</p>
                <p><strong>Precio base:</strong> ${propiedad.precio_base}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
