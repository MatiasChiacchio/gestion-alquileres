import { useEffect, useMemo, useState } from 'react';
import { Edit, FileText, MessageCircle, ReceiptText, Search, Trash2, X } from 'lucide-react';
import api from '../api/client';
import { getContratos, getEstadoSaldo } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { createPago, deletePago, getPagos, updatePago } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import { formatoMonedaRecibo, periodoLegibleRecibo } from '../utils/pdfGenerator';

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

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MEDIOS_LEGIBLES = { efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito' };

// YYYY-MM-DD -> DD/MM/YYYY (sin desfase de zona horaria).
const formatearFecha = (fecha) => {
  const [anio, mes, dia] = String(fecha ?? '').split('-');
  if (!anio || !mes || !dia) return String(fecha ?? '-');
  return `${dia}/${mes}/${anio}`;
};

// "2026-09" -> "Septiembre 2026".
const periodoLegible = (periodo) => {
  const coincidencia = String(periodo ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!coincidencia) return String(periodo ?? '-');
  return `${MESES[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
};

// "2026-09" -> "Sep 2026" (formato compacto para tabla).
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const periodoCorto = (periodo) => {
  const coincidencia = String(periodo ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!coincidencia) return String(periodo ?? '-');
  return `${MESES_CORTOS[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
};

const formatoMoneda = (valor) =>
  new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(valor) || 0);

const medioLegible = (medio) => MEDIOS_LEGIBLES[medio] ?? String(medio ?? '-');

// Normaliza a formato internacional argentino (wa.me): solo dígitos con prefijo 549.
const normalizarTelefonoAR = (telefono) => {
  let digitos = String(telefono ?? '').replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.startsWith('549') || digitos.startsWith('54')) return digitos;
  digitos = digitos.replace(/^0+/, '');
  if (digitos.startsWith('15')) digitos = digitos.slice(2);
  return `549${digitos}`;
};

function ModalComprobante({ pago, inquilino, propiedad, onClose }) {
  const telefonoNormalizado = normalizarTelefonoAR(inquilino?.telefono);
  const baseBackend = String(api.defaults?.baseURL ?? 'http://127.0.0.1:5000/api').replace(/\/$/, '');
  const reciboUrl = `${baseBackend}/pagos/${pago.id}/recibo`;
  const mensajeWhatsApp =
    `Hola ${inquilino?.nombre ?? `Contrato #${pago.contrato_id}`}, confirmamos la recepción de tu pago de ` +
    `$${formatoMonedaRecibo(pago.monto)} correspondiente al período ${periodoLegibleRecibo(pago.periodo)}.\n\n` +
    `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${reciboUrl}\n\n¡Muchas gracias!`;

  const compartirWhatsApp = () => {
    if (!telefonoNormalizado) return;
    window.open(`https://wa.me/${telefonoNormalizado}?text=${encodeURIComponent(mensajeWhatsApp)}`, '_blank');
  };

  const verReciboPdf = () => {
    window.open(reciboUrl, '_blank', 'noopener');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comprobante de pago ${pago.id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          title="Cerrar"
          aria-label="Cerrar comprobante"
          className="absolute right-3 top-3 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        >
          <X size={18} />
        </button>
        <p className="text-center text-lg font-bold tracking-wide text-gray-900">COMPROBANTE DE PAGO DE ALQUILER</p>
        <p className="mt-1 text-center text-sm text-gray-500">
          Transacción #{pago.id} · Emitido el {formatearFecha(pago.fecha_pago)}
        </p>

        <div className="mt-4 rounded-lg border border-gray-200 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500">Locatario</p>
          <p className="mt-1 font-medium text-gray-900">
            {inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '-'}
          </p>
          <p className="text-sm text-gray-600">DNI: {inquilino?.dni ?? '-'}</p>
          <p className="text-sm text-gray-600">Teléfono: {inquilino?.telefono ?? '-'}</p>
        </div>

        <div className="mt-3 rounded-lg border border-gray-200 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500">Inmueble</p>
          <p className="mt-1 font-medium text-gray-900">{propiedad?.direccion ?? '-'}</p>
          <p className="text-sm text-gray-600">{propiedad?.tipo ?? 'Sin categoría'}</p>
        </div>

        <dl className="mt-3 space-y-1 rounded-lg bg-gray-50 p-4 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500">Período cancelado</dt>
            <dd className="font-medium text-gray-900">{periodoLegible(pago.periodo)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500">Monto abonado</dt>
            <dd className="font-bold text-gray-900">${formatoMoneda(pago.monto)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500">Medio de pago</dt>
            <dd className="font-medium text-gray-900">{medioLegible(pago.medio_pago)}</dd>
          </div>
        </dl>

        {!telefonoNormalizado && (
          <p className="mt-3 text-sm text-amber-600">Sin teléfono registrado: no se puede compartir por WhatsApp.</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={compartirWhatsApp}
            disabled={!telefonoNormalizado}
            title={telefonoNormalizado ? 'Enviar por WhatsApp' : 'Sin teléfono registrado'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </button>
          <button
            type="button"
            onClick={verReciboPdf}
            title="Ver o descargar el recibo oficial generado por el backend"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
          >
            <FileText size={16} /> Ver / Descargar PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-gray-500 hover:bg-gray-100"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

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
  const [estadoSaldo, setEstadoSaldo] = useState(null);
  const [cargandoSaldo, setCargandoSaldo] = useState(false);
  const [busquedaPago, setBusquedaPago] = useState('');
  const [filtroPeriodo, setFiltroPeriodo] = useState('todos');
  const [filtroEstadoPago, setFiltroEstadoPago] = useState('todos');

  // Estado para edición en modal
  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState({ monto: '', fecha_pago: '', periodo: '', medio_pago: '' });
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [comprobante, setComprobante] = useState(null);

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

  // RF05: al elegir contrato + período válido, traer canon/abonado/saldo
  // y sugerir el saldo restante como monto (sin pisar lo que el usuario editó).
  // Sin refs: cada respuesta se etiqueta con su clave y solo se aplica si
  // el formulario sigue pidiendo la misma combinación (anti-carreras).
  const consultarSaldo = (contratoId, periodo) => {
    const per = String(periodo ?? '').trim();
    if (!contratoId || !PATRON_PERIODO.test(per)) {
      setEstadoSaldo(null);
      setCargandoSaldo(false);
      return;
    }
    const clave = `${contratoId}|${per}`;
    setCargandoSaldo(true);
    getEstadoSaldo(contratoId, per)
      .then((datos) => {
        setEstadoSaldo({ ...datos, _clave: clave });
        if (Number(datos.saldo_restante) > 0) {
          setFormulario((previo) => {
            if (`${previo.contrato_id}|${String(previo.periodo ?? '').trim()}` !== clave) return previo;
            const actual = String(previo.monto ?? '');
            const sugerido = String(datos.saldo_restante);
            if (actual === sugerido) return previo;
            if (actual !== '' && Number(actual) !== Number(datos.canon_pactado)) return previo;
            return { ...previo, monto: sugerido };
          });
        }
      })
      .catch(() => {
        setEstadoSaldo(null);
      })
      .finally(() => {
        setCargandoSaldo(false);
      });
  };

  const claveSaldoFormulario = `${formulario.contrato_id}|${String(formulario.periodo ?? '').trim()}`;
  const saldoVisible = estadoSaldo && estadoSaldo._clave === claveSaldoFormulario ? estadoSaldo : null;

  const contratoPorId = Object.fromEntries(contratos.map((c) => [c.id, c]));
  const inquilinoPorId = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
  const propiedadPorId = Object.fromEntries(propiedades.map((p) => [p.id, p]));
  // El backend solo acepta pagos en contratos activos.
  const contratosActivos = contratos.filter((c) => c.estado === 'activo');

  // RF05: acumulado por (contrato, período) para el badge de cada pago.
  const estadoPagoPorId = useMemo(() => {
    const resultado = {};
    const acumulados = {};
    const canonPorContrato = Object.fromEntries(
      contratos.map((c) => [c.id, Number(c.monto_mensual) || 0])
    );
    [...pagos]
      .sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
      .forEach((pago) => {
        const clave = `${pago.contrato_id}|${pago.periodo}`;
        const canon = canonPorContrato[pago.contrato_id] || 0;
        acumulados[clave] = (acumulados[clave] || 0) + (Number(pago.monto) || 0);
        resultado[pago.id] = { acumulado: acumulados[clave], canon };
      });
    return resultado;
  }, [pagos, contratos]);

  const periodosUnicos = useMemo(
    () => [...new Set(pagos.map((pago) => pago.periodo).filter(Boolean))].sort().reverse(),
    [pagos]
  );

  const pagosFiltrados = useMemo(() => {
    const texto = busquedaPago.trim().toLowerCase();
    const contratoMap = Object.fromEntries(contratos.map((c) => [c.id, c]));
    const inquilinoMap = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
    const propiedadMap = Object.fromEntries(propiedades.map((p) => [p.id, p]));
    return pagos.filter((pago) => {
      if (filtroPeriodo !== 'todos' && pago.periodo !== filtroPeriodo) return false;
      if (filtroEstadoPago !== 'todos') {
        const estado = estadoPagoPorId[pago.id];
        const saldado = Boolean(estado && estado.canon > 0 && estado.acumulado >= estado.canon);
        if (filtroEstadoPago === 'total' && !saldado) return false;
        if (filtroEstadoPago === 'cuenta' && saldado) return false;
      }
      if (!texto) return true;
      const contrato = contratoMap[pago.contrato_id];
      const inquilino = contrato ? inquilinoMap[contrato.inquilino_id] : null;
      const propiedad = contrato ? propiedadMap[contrato.propiedad_id] : null;
      const campos = [
        inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '',
        inquilino?.dni,
        propiedad?.direccion,
        String(pago.id),
      ];
      return campos.some((campo) => String(campo ?? '').toLowerCase().includes(texto));
    });
  }, [pagos, contratos, inquilinos, propiedades, busquedaPago, filtroPeriodo, filtroEstadoPago, estadoPagoPorId]);

  const filtrosPagosActivos =
    busquedaPago.trim() !== '' || filtroPeriodo !== 'todos' || filtroEstadoPago !== 'todos';

  const limpiarFiltrosPagos = () => {
    setBusquedaPago('');
    setFiltroPeriodo('todos');
    setFiltroEstadoPago('todos');
  };

  const badgeEstadoPago = (pago) => {
    const estado = estadoPagoPorId[pago.id];
    if (!estado || !(estado.canon > 0)) return <span className="text-xs text-gray-400">—</span>;
    return estado.acumulado >= estado.canon ? (
      <span className="inline-block whitespace-nowrap rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">
        Total
      </span>
    ) : (
      <span className="inline-block whitespace-nowrap rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
        A cuenta / Resta ${formatoMoneda(estado.canon - estado.acumulado)}
      </span>
    );
  };

  const nombreLocatarioPago = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Contrato #${pago.contrato_id}`;
  };

  const direccionPago = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
    return propiedad?.direccion ?? '—';
  };

  const botonesAccionPago = (pago, tamano = 'normal') => {
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
    const claseBase =
      tamano === 'compacto'
        ? 'rounded p-1.5 hover:bg-gray-100'
        : 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-gray-50';
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setComprobante({ pago, contrato, inquilino, propiedad })}
          title="Comprobante"
          aria-label={`Ver comprobante del pago ${pago.id}`}
          className={`${claseBase} text-blue-700`}
        >
          <ReceiptText size={16} />
          {tamano !== 'compacto' && 'Comprobante'}
        </button>
        <button
          type="button"
          onClick={() => abrirEdicion(pago)}
          title="Editar"
          aria-label={`Editar pago ${pago.id}`}
          className={`${claseBase} text-gray-700`}
        >
          <Edit size={16} />
          {tamano !== 'compacto' && 'Editar'}
        </button>
        <button
          type="button"
          onClick={() => manejarEliminar(pago)}
          disabled={eliminandoId === pago.id}
          title="Eliminar"
          aria-label={`Eliminar pago ${pago.id}`}
          className={`${claseBase} text-red-700 disabled:opacity-50`}
        >
          <Trash2 size={16} />
          {tamano !== 'compacto' && (eliminandoId === pago.id ? 'Eliminando...' : 'Eliminar')}
        </button>
      </div>
    );
  };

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
    if (campo === 'contrato_id' || campo === 'periodo') {
      consultarSaldo(
        campo === 'contrato_id' ? valor : formulario.contrato_id,
        campo === 'periodo' ? valor : formulario.periodo
      );
    }
  };

  const actualizarCampoEdicion = (campo) => (evento) => {
    setFormEdicion((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario({ ...valoresIniciales, fecha_pago: fechaHoy() });
    setErrorFormulario(null);
    setEstadoSaldo(null);
    setCargandoSaldo(false);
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
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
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
          {cargandoSaldo && (
            <p style={{ margin: 0, color: '#555' }}>Consultando saldo del período...</p>
          )}
          {!cargandoSaldo && saldoVisible && Number(saldoVisible.saldo_restante) > 0 && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-gray-800">
              <p className="m-0"><strong>Canon pactado:</strong> ${formatoMoneda(saldoVisible.canon_pactado)}</p>
              <p className="m-0"><strong>Ya abonado:</strong> ${formatoMoneda(saldoVisible.total_abonado)}</p>
              <p className="m-0"><strong>Saldo pendiente:</strong> ${formatoMoneda(saldoVisible.saldo_restante)}</p>
            </div>
          )}
          {!cargandoSaldo && saldoVisible && Number(saldoVisible.saldo_restante) <= 0 && (
            <p role="alert" style={{ margin: 0, color: '#a00' }}>
              El período {saldoVisible.periodo} ya se encuentra totalmente saldado.
            </p>
          )}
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
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={busquedaPago}
                  onChange={(e) => setBusquedaPago(e.target.value)}
                  placeholder="Buscar por inquilino, DNI, dirección o #recibo..."
                  aria-label="Buscar pagos"
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-10 pr-4 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <select
                value={filtroPeriodo}
                onChange={(e) => setFiltroPeriodo(e.target.value)}
                aria-label="Filtrar por período"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="todos">Todos los períodos</option>
                {periodosUnicos.map((periodo) => (
                  <option key={periodo} value={periodo}>{periodo}</option>
                ))}
              </select>
              <select
                value={filtroEstadoPago}
                onChange={(e) => setFiltroEstadoPago(e.target.value)}
                aria-label="Filtrar por estado financiero"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="todos">Todos los estados</option>
                <option value="total">Cancelación total</option>
                <option value="cuenta">Pago a cuenta (con deuda)</option>
              </select>
              {filtrosPagosActivos && (
                <button
                  type="button"
                  onClick={limpiarFiltrosPagos}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
                >
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>

            <p className="mb-3 text-sm text-gray-500">
              Mostrando {pagosFiltrados.length} de {pagos.length} pagos
            </p>

            {pagosFiltrados.length === 0 ? (
              <p>No se encontraron pagos con los filtros aplicados.</p>
            ) : (
              <>
                <div className="hidden w-full overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-sm md:block">
                  <table className="w-full divide-y divide-gray-200 text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th scope="col" className="w-28 px-4 py-3 text-left font-semibold text-gray-600"># Recibo</th>
                        <th scope="col" className="min-w-[240px] px-4 py-3 text-left font-semibold text-gray-600">Locatario e inmueble</th>
                        <th scope="col" className="w-32 px-4 py-3 text-center font-semibold text-gray-600">Período</th>
                        <th scope="col" className="w-36 px-4 py-3 text-right font-semibold text-gray-600">Importe</th>
                        <th scope="col" className="w-32 px-4 py-3 text-center font-semibold text-gray-600">Medio</th>
                        <th scope="col" className="w-48 px-4 py-3 text-center font-semibold text-gray-600">Estado</th>
                        <th scope="col" className="w-44 px-4 py-3 text-right font-semibold text-gray-600">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {pagosFiltrados.map((pago) => (
                        <tr key={pago.id} className="hover:bg-gray-50">
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <p className="font-bold text-gray-900">#{pago.id}</p>
                            <p className="text-xs text-gray-500">{formatearFecha(pago.fecha_pago)}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900">{nombreLocatarioPago(pago)}</p>
                            <p className="text-xs text-gray-500">{direccionPago(pago)}</p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center text-gray-700">{periodoCorto(pago.periodo)}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900">
                            ${formatoMoneda(pago.monto)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <span className="inline-block rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-700">
                              {medioLegible(pago.medio_pago)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center">{badgeEstadoPago(pago)}</td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <div className="flex justify-end">{botonesAccionPago(pago, 'compacto')}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2 md:hidden">
                  {pagosFiltrados.map((pago) => (
                    <div key={pago.id} className="rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-gray-900">#{pago.id} · {nombreLocatarioPago(pago)}</p>
                          <p className="text-xs text-gray-500">
                            {direccionPago(pago)} · {periodoCorto(pago.periodo)} · {medioLegible(pago.medio_pago)}
                          </p>
                        </div>
                        {badgeEstadoPago(pago)}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="font-bold text-gray-900">${formatoMoneda(pago.monto)}</span>
                        {botonesAccionPago(pago, 'compacto')}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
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

      {comprobante && (
        <ModalComprobante
          pago={comprobante.pago}
          inquilino={comprobante.inquilino}
          propiedad={comprobante.propiedad}
          onClose={() => setComprobante(null)}
        />
      )}
    </div>
  );
}
