import { useEffect, useState } from 'react';
import { Edit, Trash2 } from 'lucide-react';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { createPago, deletePago, getPagos, updatePago } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';

const fechaHoy = () => new Date().toISOString().slice(0, 10);

const valoresIniciales = {
  contrato_id: '',
  monto: '',
  fecha_pago: fechaHoy(),
  medio_pago: '',
  periodo: '',
};

const MEDIOS_PAGO = ['efectivo', 'transferencia', 'deposito'];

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

  // Estado para edición en modal
  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState({ monto: '', fecha_pago: '', periodo: '', medio_pago: '' });
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);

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

  const actualizarCampoEdicion = (campo) => (evento) => {
    setFormEdicion((previo) => ({ ...previo, [campo]: evento.target.value }));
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

  const abrirEdicion = (pago) => {
    setPagoEnEdicion(pago);
    setFormEdicion({
      monto: pago.monto ?? '',
      fecha_pago: pago.fecha_pago ?? fechaHoy(),
      periodo: pago.periodo ?? '',
      medio_pago: pago.medio_pago ?? '',
    });
    setErrorEdicion(null);
  };

  const cerrarEdicion = () => {
    setPagoEnEdicion(null);
    setErrorEdicion(null);
    setGuardandoEdicion(false);
  };

  const manejarEnvioEdicion = async (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);

    if (formEdicion.monto === '' || Number(formEdicion.monto) <= 0) {
      setErrorEdicion('El monto debe ser mayor a 0.');
      return;
    }
    if (!formEdicion.fecha_pago) {
      setErrorEdicion('La fecha de pago es obligatoria.');
      return;
    }
    if (!PATRON_PERIODO.test(String(formEdicion.periodo).trim())) {
      setErrorEdicion('El período debe tener formato YYYY-MM (ej. 2026-09).');
      return;
    }
    if (!MEDIOS_PAGO.includes(formEdicion.medio_pago)) {
      setErrorEdicion('Seleccioná un medio de pago válido.');
      return;
    }

    try {
      setGuardandoEdicion(true);
      await updatePago(pagoEnEdicion.id, {
        monto: formEdicion.monto,
        fecha_pago: formEdicion.fecha_pago,
        periodo: String(formEdicion.periodo).trim(),
        medio_pago: formEdicion.medio_pago,
      });
      cerrarEdicion();
      await cargarDatos();
    } catch (err) {
      console.error('Error al actualizar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorEdicion(mensajeBackend || 'No se pudo actualizar el pago. Intentá de nuevo.');
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const manejarEliminar = async (pago) => {
    const confirmado = window.confirm('¿Eliminar este registro de pago? Esta acción no se puede deshacer.');
    if (!confirmado) return;
    try {
      setEliminandoId(pago.id);
      setError(null);
      await deletePago(pago.id);
      await cargarDatos();
    } catch (err) {
      console.error('Error al eliminar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setError(mensajeBackend || 'No se pudo eliminar el pago. Intentá de nuevo.');
    } finally {
      setEliminandoId(null);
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
                  <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                    <button
                      type="button"
                      onClick={() => abrirEdicion(pago)}
                      title="Editar"
                      aria-label={`Editar pago ${pago.id}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #333', cursor: 'pointer' }}
                    >
                      <Edit size={16} /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => manejarEliminar(pago)}
                      disabled={eliminandoId === pago.id}
                      title="Eliminar"
                      aria-label={`Eliminar pago ${pago.id}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px', borderRadius: '6px', border: '1px solid #a00', color: '#a00', cursor: eliminandoId === pago.id ? 'wait' : 'pointer' }}
                    >
                      <Trash2 size={16} /> {eliminandoId === pago.id ? 'Eliminando...' : 'Eliminar'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pagoEnEdicion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Editar pago"
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 50 }}
          onClick={(e) => { if (e.target === e.currentTarget) cerrarEdicion(); }}
        >
          <form
            onSubmit={manejarEnvioEdicion}
            style={{ backgroundColor: '#fff', borderRadius: '8px', padding: '20px', display: 'grid', gap: '10px', width: '100%', maxWidth: '450px' }}
          >
            <h2 style={{ margin: 0 }}>Editar pago #{pagoEnEdicion.id}</h2>
            <label>
              Monto
              <input
                type="number"
                step="0.01"
                min="0"
                value={formEdicion.monto}
                onChange={actualizarCampoEdicion('monto')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Fecha de pago
              <input
                type="date"
                value={formEdicion.fecha_pago}
                onChange={actualizarCampoEdicion('fecha_pago')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Período (YYYY-MM)
              <input
                type="month"
                value={formEdicion.periodo}
                onChange={actualizarCampoEdicion('periodo')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              />
            </label>
            <label>
              Medio de pago
              <select
                value={formEdicion.medio_pago}
                onChange={actualizarCampoEdicion('medio_pago')}
                style={{ display: 'block', width: '100%', marginTop: '4px', padding: '8px' }}
              >
                <option value="">Seleccionar...</option>
                {MEDIOS_PAGO.map((medio) => (
                  <option key={medio} value={medio}>{medio}</option>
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
