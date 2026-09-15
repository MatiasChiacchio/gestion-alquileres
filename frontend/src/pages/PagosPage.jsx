import { useEffect, useState } from 'react';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { createPago, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';

const fechaHoy = () => new Date().toISOString().slice(0, 10);

const valoresIniciales = {
  contrato_id: '',
  monto: '',
  fecha_pago: fechaHoy(),
  medio_pago: '',
  periodo: '',
};

const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

export default function PagosPage() {
  const [pagos, setPagos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      setError(null);
      const [datosPagos, datosContratos, datosInquilinos, datosPropiedades] = await Promise.all([
        getPagos(),
        getContratos(),
        getInquilinos(),
        getPropiedades(),
      ]);
      setPagos(Array.isArray(datosPagos) ? datosPagos : []);
      setContratos(Array.isArray(datosContratos) ? datosContratos : []);
      setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
      setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
    } catch (err) {
      console.error('Error al traer pagos:', err);
      setError('No se pudieron cargar los pagos. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarDatos();
  }, []);

  const contratoPorId = Object.fromEntries(contratos.map((c) => [c.id, c]));
  const inquilinoPorId = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
  const propiedadPorId = Object.fromEntries(propiedades.map((p) => [p.id, p]));
  // El backend solo acepta pagos en contratos activos.
  const contratosActivos = contratos.filter((c) => c.estado === 'activo');

  const etiquetaContrato = (contrato) => {
    const inquilino = inquilinoPorId[contrato.inquilino_id];
    const propiedad = propiedadPorId[contrato.propiedad_id];
    const nombre = inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Inquilino ${contrato.inquilino_id}`;
    const direccion = propiedad ? propiedad.direccion : `Propiedad ${contrato.propiedad_id}`;
    return `Contrato #${contrato.id} - ${nombre} - ${direccion}`;
  };

  const actualizarCampo = (campo) => (evento) => {
    const valor = evento.target.value;
    setFormulario((previo) => {
      // Al elegir contrato, precargar el monto con el monto mensual si aún no se editó.
      if (campo === 'contrato_id' && (previo.monto === '' || previo.monto == null)) {
        const contrato = contratoPorId[valor];
        const montoSugerido = contrato?.monto_mensual ?? '';
        return { ...previo, [campo]: valor, monto: montoSugerido === '' ? '' : String(montoSugerido) };
      }
      return { ...previo, [campo]: valor };
    });
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario({ ...valoresIniciales, fecha_pago: fechaHoy() });
    setErrorFormulario(null);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    if (!formulario.contrato_id) {
      setErrorFormulario('Seleccioná un contrato.');
      return;
    }
    if (formulario.monto === '' || Number(formulario.monto) <= 0) {
      setErrorFormulario('El monto debe ser mayor a 0.');
      return;
    }
    if (!formulario.fecha_pago) {
      setErrorFormulario('La fecha de pago es obligatoria.');
      return;
    }
    if (!PATRON_PERIODO.test(formulario.periodo.trim())) {
      setErrorFormulario('El período debe tener formato YYYY-MM (ej. 2026-09).');
      return;
    }
    if (!formulario.medio_pago) {
      setErrorFormulario('Seleccioná un medio de pago.');
      return;
    }

    try {
      setGuardando(true);
      await createPago({
        contrato_id: Number(formulario.contrato_id),
        monto: formulario.monto,
        fecha_pago: formulario.fecha_pago,
        periodo: formulario.periodo.trim(),
        medio_pago: formulario.medio_pago,
      });
      cerrarFormulario();
      await cargarDatos();
    } catch (err) {
      console.error('Error al registrar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo registrar el pago. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        <h1>Pagos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? cerrarFormulario() : setMostrarFormulario(true))}
          style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
        >
          {mostrarFormulario ? 'Cancelar' : 'Registrar Pago'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          style={{ marginTop: '15px', border: '1px solid #ccc', borderRadius: '8px', padding: '15px', display: 'grid', gap: '10px', maxWidth: '450px' }}
        >
          <label>
            Contrato
            <select
              value={formulario.contrato_id}
              onChange={actualizarCampo('contrato_id')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            >
              <option value="">Seleccionar...</option>
              {contratosActivos.map((contrato) => (
                <option key={contrato.id} value={contrato.id}>
                  {etiquetaContrato(contrato)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Monto
            <input
              type="number"
              step="0.01"
              min="0"
              value={formulario.monto}
              onChange={actualizarCampo('monto')}
              placeholder="Ej: 150000.00"
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Fecha de pago
            <input
              type="date"
              value={formulario.fecha_pago}
              onChange={actualizarCampo('fecha_pago')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Período (YYYY-MM)
            <input
              type="month"
              value={formulario.periodo}
              onChange={actualizarCampo('periodo')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            />
          </label>
          <label>
            Medio de pago
            <select
              value={formulario.medio_pago}
              onChange={actualizarCampo('medio_pago')}
              style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
            >
              <option value="">Seleccionar...</option>
              <option value="transferencia">Transferencia</option>
              <option value="efectivo">Efectivo</option>
              <option value="deposito">Depósito</option>
            </select>
          </label>
          {errorFormulario && (
            <p role="alert" style={{ color: 'red', margin: 0 }}>{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #333', cursor: guardando ? 'wait' : 'pointer' }}
          >
            {guardando ? 'Guardando...' : 'Guardar pago'}
          </button>
        </form>
      )}

      <div style={{ marginTop: '20px' }}>
        {cargando && <p>Cargando pagos...</p>}

        {!cargando && error && (
          <p role="alert" style={{ color: 'red' }}>{error}</p>
        )}

        {!cargando && !error && pagos.length === 0 && (
          <p>No hay pagos registrados.</p>
        )}

        {!cargando && !error && pagos.length > 0 && (
          <div style={{ display: 'grid', gap: '15px', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            {pagos.map((pago) => {
              const contrato = contratoPorId[pago.contrato_id];
              return (
                <div key={pago.id} style={{ border: '1px solid #ccc', borderRadius: '8px', padding: '15px' }}>
                  <h3>Pago #{pago.id}</h3>
                  <p><strong>Contrato:</strong> {contrato ? etiquetaContrato(contrato) : `ID ${pago.contrato_id}`}</p>
                  <p><strong>Fecha de pago:</strong> {pago.fecha_pago}</p>
                  <p><strong>Período:</strong> {pago.periodo}</p>
                  <p><strong>Monto:</strong> ${pago.monto}</p>
                  <p><strong>Medio de pago:</strong> {pago.medio_pago}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
