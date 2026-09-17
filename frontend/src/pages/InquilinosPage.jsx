import { useEffect, useMemo, useState } from 'react';
import { Edit, Search, Trash2, X } from 'lucide-react';
import { createInquilino, deleteInquilino, getInquilinos, updateInquilino } from '../api/inquilinoService';

const valoresIniciales = { nombre: '', apellido: '', dni: '', email: '', telefono: '' };
const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export default function InquilinosPage() {
  const [inquilinos, setInquilinos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  // Estado para edición en modal
  const [inquilinoEnEdicion, setInquilinoEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState(valoresIniciales);
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [busqueda, setBusqueda] = useState('');

  const inquilinosFiltrados = useMemo(() => {
    const termino = busqueda.trim().toLowerCase();
    if (!termino) return inquilinos;
    return inquilinos.filter((inquilino) =>
      [inquilino.nombre, inquilino.apellido, inquilino.dni, inquilino.email, inquilino.telefono]
        .some((campo) => String(campo ?? '').toLowerCase().includes(termino))
    );
  }, [inquilinos, busqueda]);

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

    if (!formulario.nombre.trim() || !formulario.apellido.trim()) {
      setErrorFormulario('Nombre y apellido son obligatorios.');
      return;
    }
    if (!formulario.dni.trim()) {
      setErrorFormulario('El DNI es obligatorio.');
      return;
    }
    if (formulario.email.trim() && !PATRON_EMAIL.test(formulario.email.trim())) {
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

  const abrirEdicion = (inquilino) => {
    setInquilinoEnEdicion(inquilino);
    setFormEdicion({
      nombre: inquilino.nombre ?? '',
      apellido: inquilino.apellido ?? '',
      dni: inquilino.dni ?? '',
      email: inquilino.email ?? '',
      telefono: inquilino.telefono ?? '',
    });
    setErrorEdicion(null);
  };

  const cerrarEdicion = () => {
    setInquilinoEnEdicion(null);
    setErrorEdicion(null);
    setGuardandoEdicion(false);
  };

  const manejarEnvioEdicion = async (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);

    if (!formEdicion.nombre.trim() || !formEdicion.apellido.trim()) {
      setErrorEdicion('Nombre y apellido son obligatorios.');
      return;
    }
    if (!formEdicion.dni.trim()) {
      setErrorEdicion('El DNI es obligatorio.');
      return;
    }
    if (formEdicion.email.trim() && !PATRON_EMAIL.test(formEdicion.email.trim())) {
      setErrorEdicion('El email no tiene un formato válido.');
      return;
    }

    try {
      setGuardandoEdicion(true);
      await updateInquilino(inquilinoEnEdicion.id, {
        nombre: formEdicion.nombre.trim(),
        apellido: formEdicion.apellido.trim(),
        dni: formEdicion.dni.trim(),
        email: formEdicion.email.trim() || null,
        telefono: formEdicion.telefono.trim() || null,
      });
      cerrarEdicion();
      await cargarInquilinos();
    } catch (err) {
      console.error('Error al actualizar inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorEdicion(mensajeBackend || 'No se pudo actualizar el inquilino. Intentá de nuevo.');
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const manejarEliminar = async (inquilino) => {
    const confirmado = window.confirm(`¿Eliminar al inquilino "${inquilino.nombre} ${inquilino.apellido}"? Esta acción no se puede deshacer.`);
    if (!confirmado) return;
    try {
      setEliminandoId(inquilino.id);
      setError(null);
      await deleteInquilino(inquilino.id);
      await cargarInquilinos();
    } catch (err) {
      console.error('Error al eliminar inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setError(mensajeBackend || 'No se pudo eliminar el inquilino. Intentá de nuevo.');
    } finally {
      setEliminandoId(null);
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
        <div className="relative mb-4 max-w-md">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por nombre, apellido o DNI..."
            aria-label="Buscar inquilinos"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-10 pr-10 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          {busqueda && (
            <button
              type="button"
              onClick={() => setBusqueda('')}
              title="Limpiar búsqueda"
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {cargando && <p>Cargando inquilinos...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && inquilinos.length === 0 && (
          <p>No hay inquilinos registrados.</p>
        )}

        {!cargando && !error && inquilinos.length > 0 && inquilinosFiltrados.length === 0 && (
          <p>No se encontraron inquilinos que coincidan con &lsquo;{busqueda.trim()}&rsquo;.</p>
        )}

        {!cargando && !error && inquilinosFiltrados.length > 0 && (
          <div style={{ display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
            {inquilinosFiltrados.map((inquilino) => (
              <div key={inquilino.id} style={{ border: '1px solid #ccc', borderRadius: '8px', padding: '15px' }}>
                <h3>{inquilino.nombre} {inquilino.apellido}</h3>
                <p><strong>DNI:</strong> {inquilino.dni}</p>
                <p><strong>Email:</strong> {inquilino.email ?? '-'}</p>
                <p><strong>Teléfono:</strong> {inquilino.telefono ?? '-'}</p>
                <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                  <button
                    type="button"
                    onClick={() => abrirEdicion(inquilino)}
                    title="Editar"
                    aria-label={`Editar ${inquilino.nombre} ${inquilino.apellido}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
                  >
                    <Edit size={16} /> Editar
                  </button>
                  <button
                    type="button"
                    onClick={() => manejarEliminar(inquilino)}
                    disabled={eliminandoId === inquilino.id}
                    title="Eliminar"
                    aria-label={`Eliminar ${inquilino.nombre} ${inquilino.apellido}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #a00', color: '#a00', cursor: eliminandoId === inquilino.id ? 'wait' : 'pointer' }}
                  >
                    <Trash2 size={16} /> {eliminandoId === inquilino.id ? 'Eliminando...' : 'Eliminar'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {inquilinoEnEdicion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Editar inquilino"
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 50 }}
          onClick={(e) => { if (e.target === e.currentTarget) cerrarEdicion(); }}
        >
          <form
            onSubmit={manejarEnvioEdicion}
            style={{ backgroundColor: '#fff', borderRadius: '8px', padding: '20px', display: 'grid', gap: '10px', width: '100%', maxWidth: '450px' }}
          >
            <h2 style={{ margin: 0 }}>Editar inquilino #{inquilinoEnEdicion.id}</h2>
            <label>
              Nombre
              <input
                type="text"
                value={formEdicion.nombre}
                onChange={actualizarCampoEdicion('nombre')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Apellido
              <input
                type="text"
                value={formEdicion.apellido}
                onChange={actualizarCampoEdicion('apellido')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              DNI
              <input
                type="text"
                value={formEdicion.dni}
                onChange={actualizarCampoEdicion('dni')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Email
              <input
                type="email"
                value={formEdicion.email}
                onChange={actualizarCampoEdicion('email')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Teléfono
              <input
                type="text"
                value={formEdicion.telefono}
                onChange={actualizarCampoEdicion('telefono')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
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
