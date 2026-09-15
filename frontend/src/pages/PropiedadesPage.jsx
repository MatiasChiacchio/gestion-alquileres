import { useEffect, useState } from 'react';
import { getPropiedades } from '../api/propiedadService';

export default function PropiedadesPage() {
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let montado = true;

    const cargarPropiedades = async () => {
      try {
        setCargando(true);
        setError(null);
        const datos = await getPropiedades();
        if (montado) {
          setPropiedades(Array.isArray(datos) ? datos : []);
        }
      } catch (err) {
        console.error('Error al traer propiedades:', err);
        if (montado) {
          setError('No se pudieron cargar las propiedades. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
        }
      } finally {
        if (montado) {
          setCargando(false);
        }
      }
    };

    cargarPropiedades();

    return () => {
      montado = false;
    };
  }, []);

  if (cargando) {
    return <p style={{ padding: '20px' }}>Cargando propiedades...</p>;
  }

  if (error) {
    return (
      <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
        <h1>Propiedades</h1>
        <p role="alert" style={{ color: 'red' }}>{error}</p>
      </div>
    );
  }

  if (propiedades.length === 0) {
    return (
      <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
        <h1>Propiedades</h1>
        <p>No hay propiedades registradas.</p>
      </div>
    );
  }

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
      <h1>Propiedades Registradas</h1>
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
    </div>
  );
}
