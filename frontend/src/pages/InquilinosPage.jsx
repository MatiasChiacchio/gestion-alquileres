import { useEffect, useState } from 'react';
import { createInquilino, getInquilinos } from '../api/inquilinoService';

const valoresIniciales = { nombre: '', apellido: '', dni: '', email: '', telefono: '' };

export default function InquilinosPage() {
  const [inquilinos, setInquilinos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  const cargarInquilinos = async () => {
    try {
      setCargando(true);
      setError(null);
      const datos = await getInquilinos();
      setInquilinos(Array.isArray(datos) ? datos : []);
    } catch (err) {
      console.error('Error al traer inquilinos:', err);
      setError('No se pudieron cargar los inquilinos. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarInquilinos();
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

    if (!formulario.nombre.trim() || !formulario.apellido.trim()) {
      setErrorFormulario('Nombre y apellido son obligatorios.');
      return;
    }
    if (!formulario.dni.trim()) {
      setErrorFormulario('El DNI es obligatorio.');
      return;
    }
    if (formulario.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(formulario.email.trim())) {
      setErrorFormulario('El email no tiene un formato válido.');
      return;
    }

    try {
      setGuardando(true);
      await createInquilino({
        nombre: formulario.nombre.trim(),
        apellido: formulario.apellido.trim(),
        dni: formulario.dni.trim(),
        email: formulario.email.trim() || null,
        telefono: formulario.telefono.trim() || null,
      });
      cerrarFormulario();
      await cargarInquilinos();
    } catch (err) {
      console.error('Error al crear inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar el inquilino. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h1>Inquilinos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
        >
          {mostrarFormulario ? 'Cancelar' : 'Nuevo Inquilino'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          style={{ marginTop: '15px', border: '1px solid #ccc', borderRadius: '8px', padding: '15px', display: 'grid', gap: '10px', maxWidth: '450px' }}
        >
          <label>
            Nombre
            <input
              type="text"
              value={formulario.nombre}
              onChange={actualizarCampo('nombre')}
              placeholder="Ej: Juan"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Apellido
            <input
              type="text"
              value={formulario.apellido}
              onChange={actualizarCampo('apellido')}
              placeholder="Ej: Pérez"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            DNI
            <input
              type="text"
              value={formulario.dni}
              onChange={actualizarCampo('dni')}
              placeholder="Ej: 30123456"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              value={formulario.email}
              onChange={actualizarCampo('email')}
              placeholder="Ej: juan@mail.com"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Teléfono
            <input
              type="text"
              value={formulario.telefono}
              onChange={actualizarCampo('telefono')}
              placeholder="Ej: 351-1234567"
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
            {guardando ? 'Guardando...' : 'Guardar inquilino'}
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {cargando && <p>Cargando inquilinos...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && inquilinos.length === 0 && (
          <p>No hay inquilinos registrados.</p>
        )}

        {!cargando && !error && inquilinos.length > 0 && (
          <div style={{ display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
            {inquilinos.map((inquilino) => (
              <div key={inquilino.id} style={{ border: '1px solid #ccc', borderRadius: '8px', padding: '15px' }}>
                <h3>{inquilino.nombre} {inquilino.apellido}</h3>
                <p><strong>DNI:</strong> {inquilino.dni}</p>
                <p><strong>Email:</strong> {inquilino.email ?? '-'}</p>
                <p><strong>Teléfono:</strong> {inquilino.telefono ?? '-'}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
