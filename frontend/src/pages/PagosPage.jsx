import { useEffect, useMemo, useState } from 'react';
import { Edit, FileText, MessageCircle, ReceiptText, Search, Trash2, X } from 'lucide-react';
import api from '../api/client';
import { getContratos, getEstadoSaldo } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { createPago, deletePago, getPagos, updatePago } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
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

const filtrarMontoPositivo = (valor) => {
  const texto = String(valor ?? '').replace(/[^0-9.]/g, '');
  const indicePunto = texto.indexOf('.');
  if (indicePunto === -1) return texto;
  const entero = texto.slice(0, indicePunto + 1);
  const decimales = texto.slice(indicePunto + 1).replace(/\./g, '').slice(0, 2);
  return `${entero}${decimales}`;
};

const validarPago = (datos) => {
  const fallos = {};
  if (!datos.contrato_id) fallos.contrato_id = 'Seleccioná un contrato.';
  const monto = String(datos.monto ?? '').trim();
  if (monto === '') fallos.monto = 'El monto es obligatorio.';
  else if (Number.isNaN(Number(monto)) || Number(monto) <= 0) {
    fallos.monto = 'El monto debe ser mayor a 0.';
  }
  if (!datos.fecha_pago) fallos.fecha_pago = 'La fecha de pago es obligatoria.';
  if (!PATRON_PERIODO.test(String(datos.periodo ?? '').trim())) {
    fallos.periodo = 'El período debe tener formato YYYY-MM (ej. 2026-09).';
  }
  if (!datos.medio_pago) fallos.medio_pago = 'Seleccioná un medio de pago.';
  else if (!MEDIOS_PAGO.includes(datos.medio_pago)) fallos.medio_pago = 'Seleccioná un medio de pago válido.';
  return fallos;
};

const CLASE_INPUT_BASE_PAGO =
  'mt-1 block w-full rounded-lg border bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 dark:focus:ring-emerald-500/40';
const claseCampoPago = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_PAGO} border-red-500 focus:border-red-500 focus:ring-red-500/30 dark:border-red-500`
    : `${CLASE_INPUT_BASE_PAGO} border-slate-300 dark:border-slate-700/80 focus:border-emerald-500 focus:ring-emerald-500/20`;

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
  const baseBackend = String(api.defaults?.baseURL ?? '/api').replace(/\/$/, '');
  const reciboUrl = `${baseBackend}/pagos/${pago.id}/recibo`;
  const mensajeWhatsApp =
    `Hola ${inquilino?.nombre ?? `Contrato #${pago.contrato_id}`}, confirmamos la recepción de tu pago de ` +
    `$${formatoMonedaRecibo(pago.monto)} correspondiente al período ${periodoLegibleRecibo(pago.periodo)}.\n\n` +
    `Puedes ver y descargar tu recibo oficial en el siguiente enlace:\n${reciboUrl}\n\n¡Muchas gracias!`;

  const compartirWhatsApp = () => {
    if (!telefonoNormalizado) return;
    window.open(`https://wa.me/${telefonoNormalizado}?text=${encodeURIComponent(mensajeWhatsApp)}`, '_blank');
  };

  // Descarga el PDF con el token (el interceptor lo adjunta) y lo abre en pestaña nueva.
  const verReciboPdf = async () => {
    try {
      const respuesta = await api.get(`/pagos/${pago.id}/recibo`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([respuesta.data], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
    } catch {
      alert('No se pudo abrir el recibo.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Comprobante de pago ${pago.id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <button
          type="button"
          onClick={onClose}
          title="Cerrar"
          aria-label="Cerrar comprobante"
          className="absolute right-3 top-3 rounded p-1 text-gray-400 dark:text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300"
        >
          <X size={18} />
        </button>
        <p className="text-center text-lg font-bold tracking-wide text-gray-900 dark:text-slate-100">COMPROBANTE DE PAGO DE ALQUILER</p>
        <p className="mt-1 text-center text-sm text-gray-500 dark:text-slate-400">
          Transacción #{pago.id} · Emitido el {formatearFecha(pago.fecha_pago)}
        </p>

        <div className="mt-4 rounded-lg border border-slate-200 dark:border-slate-800/80 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500 dark:text-slate-400">Locatario</p>
          <p className="mt-1 font-medium text-gray-900 dark:text-slate-100">
            {inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '-'}
          </p>
          <p className="text-sm text-gray-600 dark:text-slate-400">DNI: {inquilino?.dni ?? '-'}</p>
          <p className="text-sm text-gray-600 dark:text-slate-400">Teléfono: {inquilino?.telefono ?? '-'}</p>
        </div>

        <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-800/80 p-4">
          <p className="text-xs font-semibold uppercase text-gray-500 dark:text-slate-400">Inmueble</p>
          <p className="mt-1 font-medium text-gray-900 dark:text-slate-100">{propiedad?.direccion ?? '-'}</p>
          <p className="text-sm text-gray-600 dark:text-slate-400">{propiedad?.tipo ?? 'Sin categoría'}</p>
        </div>

        <dl className="mt-3 space-y-1 rounded-lg bg-slate-100/80 dark:bg-slate-950/50 p-4 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Período cancelado</dt>
            <dd className="font-medium text-gray-900 dark:text-slate-100">{periodoLegible(pago.periodo)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Monto abonado</dt>
            <dd className="font-bold text-gray-900 dark:text-slate-100">${formatoMoneda(pago.monto)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-gray-500 dark:text-slate-400">Medio de pago</dt>
            <dd className="font-medium text-gray-900 dark:text-slate-100">{medioLegible(pago.medio_pago)}</dd>
          </div>
        </dl>

        {!telefonoNormalizado && (
          <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">Sin teléfono registrado: no se puede compartir por WhatsApp.</p>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={compartirWhatsApp}
            disabled={!telefonoNormalizado}
            title={telefonoNormalizado ? 'Enviar por WhatsApp' : 'Sin teléfono registrado'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-emerald-700 dark:hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <MessageCircle size={16} /> Enviar por WhatsApp
          </button>
          <button
            type="button"
            onClick={verReciboPdf}
            title="Ver o descargar el recibo oficial generado por el backend"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors"
          >
            <FileText size={16} /> Ver / Descargar PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-gray-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PagosPage() {
  const { isAdmin } = useAuth();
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
  const [errores, setErrores] = useState({});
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
  const [erroresEdicion, setErroresEdicion] = useState({});
  const [eliminandoId, setEliminandoId] = useState(null);
  const [pagoAEliminar, setPagoAEliminar] = useState(null);
  const [descartePendiente, setDescartePendiente] = useState(null);
  const [confirmarGuardadoEdicion, setConfirmarGuardadoEdicion] = useState(false);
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
    if (!estado || !(estado.canon > 0)) return <span className="text-xs text-gray-400 dark:text-slate-500">—</span>;
    return estado.acumulado >= estado.canon ? (
      <span className="inline-block whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400">
        Total
      </span>
    ) : (
      <span className="inline-block whitespace-nowrap rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400">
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
        ? 'rounded p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800'
        : 'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors';
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setComprobante({ pago, contrato, inquilino, propiedad })}
          title="Comprobante"
          aria-label={`Ver comprobante del pago ${pago.id}`}
          className={`${claseBase} text-blue-700 dark:text-emerald-400`}
        >
          <ReceiptText size={16} />
          {tamano !== 'compacto' && 'Comprobante'}
        </button>
        <button
          type="button"
          onClick={() => abrirEdicion(pago)}
          title="Editar"
          aria-label={`Editar pago ${pago.id}`}
          className={`${claseBase} text-gray-700 dark:text-slate-300`}
        >
          <Edit size={16} />
          {tamano !== 'compacto' && 'Editar'}
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setPagoAEliminar(pago)}
            disabled={eliminandoId === pago.id}
            title="Eliminar"
            aria-label={`Eliminar pago ${pago.id}`}
            className={`${claseBase} text-red-700 dark:text-rose-400 disabled:opacity-50`}
          >
            <Trash2 size={16} />
            {tamano !== 'compacto' && (eliminandoId === pago.id ? 'Eliminando...' : 'Eliminar')}
          </button>
        )}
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
    let valor = evento.target.value;
    if (campo === 'monto') valor = filtrarMontoPositivo(valor);
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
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
    let valor = evento.target.value;
    if (campo === 'monto') valor = filtrarMontoPositivo(valor);
    setFormEdicion((previo) => ({ ...previo, [campo]: valor }));
    setErroresEdicion((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario({ ...valoresIniciales, fecha_pago: fechaHoy() });
    setErrorFormulario(null);
    setErrores({});
    setEstadoSaldo(null);
    setCargandoSaldo(false);
  };

  const hayCambiosCreacion =
    formulario.contrato_id !== '' ||
    String(formulario.monto) !== '' ||
    String(formulario.periodo ?? '').trim() !== '' ||
    formulario.medio_pago !== '';

  const hayCambiosEdicion = pagoEnEdicion
    ? String(formEdicion.monto ?? '') !== String(pagoEnEdicion.monto ?? '') ||
      (formEdicion.fecha_pago ?? '') !== (pagoEnEdicion.fecha_pago ?? '') ||
      String(formEdicion.periodo ?? '').trim() !== String(pagoEnEdicion.periodo ?? '').trim() ||
      (formEdicion.medio_pago ?? '') !== (pagoEnEdicion.medio_pago ?? '')
    : false;

  const solicitarCerrarCreacion = () => {
    if (!hayCambiosCreacion) cerrarFormulario();
    else setDescartePendiente('crear');
  };

  const solicitarCerrarEdicion = () => {
    if (!hayCambiosEdicion) cerrarEdicion();
    else setDescartePendiente('editar');
  };

  const confirmarDescarte = () => {
    if (descartePendiente === 'crear') cerrarFormulario();
    if (descartePendiente === 'editar') cerrarEdicion();
    setDescartePendiente(null);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    const fallos = validarPago(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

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
    setErroresEdicion({});
  };

  const cerrarEdicion = () => {
    setPagoEnEdicion(null);
    setErrorEdicion(null);
    setErroresEdicion({});
    setGuardandoEdicion(false);
    setConfirmarGuardadoEdicion(false);
  };

  const manejarEnvioEdicion = (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);

    const fallos = validarPago({ ...formEdicion, contrato_id: pagoEnEdicion?.contrato_id ?? 'edicion' });
    if (fallos.contrato_id) delete fallos.contrato_id;
    setErroresEdicion(fallos);
    if (Object.keys(fallos).length > 0) return;

    setConfirmarGuardadoEdicion(true);
  };

  const ejecutarActualizacionEdicion = async () => {
    if (!pagoEnEdicion) return;
    setErrorEdicion(null);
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
      setConfirmarGuardadoEdicion(false);
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const confirmarEliminar = async () => {
    if (!pagoAEliminar) return;
    try {
      setEliminandoId(pagoAEliminar.id);
      setError(null);
      await deletePago(pagoAEliminar.id);
      setPagoAEliminar(null);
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
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Pagos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? solicitarCerrarCreacion() : setMostrarFormulario(true))}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500"
        >
          {mostrarFormulario ? 'Cancelar' : 'Registrar Pago'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-4 text-sm text-slate-800 dark:text-slate-200 shadow-sm"
        >
          <label>
            Contrato
            <select
              value={formulario.contrato_id}
              onChange={actualizarCampo('contrato_id')}
              aria-invalid={!!errores.contrato_id}
              className={claseCampoPago(!!errores.contrato_id)}
            >
              <option value="">Seleccionar...</option>
              {contratosActivos.map((contrato) => (
                <option key={contrato.id} value={contrato.id}>
                  {etiquetaContrato(contrato)}
                </option>
              ))}
            </select>
            {errores.contrato_id && <p className="text-xs text-red-500 mt-1">{errores.contrato_id}</p>}
          </label>
          <label>
            Monto
            <input
              type="text"
              inputMode="decimal"
              value={formulario.monto}
              onChange={actualizarCampo('monto')}
              placeholder="Ej: 150000.00"
              aria-invalid={!!errores.monto}
              className={claseCampoPago(!!errores.monto)}
            />
            {errores.monto && <p className="text-xs text-red-500 mt-1">{errores.monto}</p>}
          </label>
          <label>
            Fecha de pago
            <input
              type="date"
              value={formulario.fecha_pago}
              onChange={actualizarCampo('fecha_pago')}
              aria-invalid={!!errores.fecha_pago}
              className={claseCampoPago(!!errores.fecha_pago)}
            />
            {errores.fecha_pago && <p className="text-xs text-red-500 mt-1">{errores.fecha_pago}</p>}
          </label>
          <label>
            Período (YYYY-MM)
            <input
              type="month"
              value={formulario.periodo}
              onChange={actualizarCampo('periodo')}
              aria-invalid={!!errores.periodo}
              className={claseCampoPago(!!errores.periodo)}
            />
            {errores.periodo && <p className="text-xs text-red-500 mt-1">{errores.periodo}</p>}
          </label>
          <label>
            Medio de pago
            <select
              value={formulario.medio_pago}
              onChange={actualizarCampo('medio_pago')}
              aria-invalid={!!errores.medio_pago}
              className={claseCampoPago(!!errores.medio_pago)}
            >
              <option value="">Seleccionar...</option>
              <option value="transferencia">Transferencia</option>
              <option value="efectivo">Efectivo</option>
              <option value="deposito">Depósito</option>
            </select>
            {errores.medio_pago && <p className="text-xs text-red-500 mt-1">{errores.medio_pago}</p>}
          </label>
          {cargandoSaldo && (
            <p className="m-0 text-sm text-slate-500 dark:text-slate-400">Consultando saldo del período...</p>
          )}
          {!cargandoSaldo && saldoVisible && Number(saldoVisible.saldo_restante) > 0 && (
            <div className="rounded-lg border border-sky-800/60 bg-sky-950/40 p-3 text-sm text-slate-800 dark:text-slate-200">
              <p className="m-0"><strong>Canon pactado:</strong> ${formatoMoneda(saldoVisible.canon_pactado)}</p>
              <p className="m-0"><strong>Ya abonado:</strong> ${formatoMoneda(saldoVisible.total_abonado)}</p>
              <p className="m-0"><strong>Saldo pendiente:</strong> ${formatoMoneda(saldoVisible.saldo_restante)}</p>
            </div>
          )}
          {!cargandoSaldo && saldoVisible && Number(saldoVisible.saldo_restante) <= 0 && (
            <p role="alert" className="m-0 text-sm text-rose-400">
              El período {saldoVisible.periodo} ya se encuentra totalmente saldado.
            </p>
          )}
          {!cargandoSaldo && saldoVisible && (
            <div className={`rounded-lg border p-3 text-sm ${Number(saldoVisible.dias_retraso) > 0 ? 'border-amber-800/60 bg-amber-950/40 text-slate-800 dark:text-slate-200' : 'border-slate-200 dark:border-slate-800/80 bg-slate-100/80 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200'}`}>
              <p className="m-0"><strong>Monto alquiler (saldo):</strong> ${formatoMoneda(saldoVisible.saldo_restante)}</p>
              <p className="m-0"><strong>Vencimiento:</strong> {formatearFecha(saldoVisible.fecha_vencimiento)} (día {saldoVisible.dia_pago ?? 10})</p>
              <p className="m-0"><strong>Días de atraso:</strong> {saldoVisible.dias_retraso ?? 0}</p>
              <p className="m-0"><strong>Recargo por mora ({saldoVisible.porcentaje_mora_diaria ?? 0}% diario):</strong> ${formatoMoneda(saldoVisible.interes_estimado)}</p>
              <p className="m-0"><strong>Total a cobrar (estimado):</strong> ${formatoMoneda(saldoVisible.total_estimado)}</p>
            </div>
          )}
          {errorFormulario && (
            <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar pago'}
          </button>
        </form>
      )}

      <div className="mt-5">
        {cargando && <p>Cargando pagos...</p>}

        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-400">{error}</p>
        )}

        {!cargando && !error && pagos.length === 0 && (
          <p>No hay pagos registrados.</p>
        )}

        {!cargando && !error && pagos.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
                <input
                  type="text"
                  value={busquedaPago}
                  onChange={(e) => setBusquedaPago(e.target.value)}
                  placeholder="Buscar por inquilino, DNI, dirección o #recibo..."
                  aria-label="Buscar pagos"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
                />
              </div>
              <select
                value={filtroPeriodo}
                onChange={(e) => setFiltroPeriodo(e.target.value)}
                aria-label="Filtrar por período"
                className="rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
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
                className="rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
              >
                <option value="todos">Todos los estados</option>
                <option value="total">Cancelación total</option>
                <option value="cuenta">Pago a cuenta (con deuda)</option>
              </select>
              {filtrosPagosActivos && (
                <button
                  type="button"
                  onClick={limpiarFiltrosPagos}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm hover:bg-slate-100 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>

            <p className="mb-3 text-sm text-gray-500 dark:text-slate-400">
              Mostrando {pagosFiltrados.length} de {pagos.length} pagos
            </p>

            {pagosFiltrados.length === 0 ? (
              <p>No se encontraron pagos con los filtros aplicados.</p>
            ) : (
              <>
                <div className="hidden w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm md:block">
                  <table className="w-full divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    <thead className="bg-slate-100/80 dark:bg-slate-950/50">
                      <tr>
                        <th scope="col" className="w-28 px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400"># Recibo</th>
                        <th scope="col" className="min-w-[240px] px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Locatario e inmueble</th>
                        <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Período</th>
                        <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Importe</th>
                        <th scope="col" className="w-32 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Medio</th>
                        <th scope="col" className="w-48 px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Estado</th>
                        <th scope="col" className="w-44 px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-600 dark:text-slate-400">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                      {pagosFiltrados.map((pago) => (
                        <tr key={pago.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <p className="font-bold text-gray-900 dark:text-slate-100">#{pago.id}</p>
                            <p className="text-xs text-gray-500 dark:text-slate-400">{formatearFecha(pago.fecha_pago)}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-gray-900 dark:text-slate-100">{nombreLocatarioPago(pago)}</p>
                            <p className="text-xs text-gray-500 dark:text-slate-400">{direccionPago(pago)}</p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center text-gray-700 dark:text-slate-300">{periodoCorto(pago.periodo)}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-gray-900 dark:text-slate-100">
                            ${formatoMoneda(pago.monto)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <span className="inline-block rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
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
                    <div key={pago.id} className="rounded-lg border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-3 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-gray-900 dark:text-slate-100">#{pago.id} · {nombreLocatarioPago(pago)}</p>
                          <p className="text-xs text-gray-500 dark:text-slate-400">
                            {direccionPago(pago)} · {periodoCorto(pago.periodo)} · {medioLegible(pago.medio_pago)}
                          </p>
                        </div>
                        {badgeEstadoPago(pago)}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="font-bold text-gray-900 dark:text-slate-100">${formatoMoneda(pago.monto)}</span>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) solicitarCerrarEdicion(); }}
        >
          <form
            onSubmit={manejarEnvioEdicion}
            className="grid w-full max-w-md gap-3 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-5 text-sm text-slate-800 dark:text-slate-200 shadow-xl"
          >
            <h2 className="m-0 text-lg font-semibold text-slate-900 dark:text-slate-100">Editar pago #{pagoEnEdicion.id}</h2>
            <label>
              Monto
              <input
                type="text"
                inputMode="decimal"
                value={formEdicion.monto}
                onChange={actualizarCampoEdicion('monto')}
                aria-invalid={!!erroresEdicion.monto}
                className={claseCampoPago(!!erroresEdicion.monto)}
              />
              {erroresEdicion.monto && <p className="text-xs text-red-500 mt-1">{erroresEdicion.monto}</p>}
            </label>
            <label>
              Fecha de pago
              <input
                type="date"
                value={formEdicion.fecha_pago}
                onChange={actualizarCampoEdicion('fecha_pago')}
                aria-invalid={!!erroresEdicion.fecha_pago}
                className={claseCampoPago(!!erroresEdicion.fecha_pago)}
              />
              {erroresEdicion.fecha_pago && <p className="text-xs text-red-500 mt-1">{erroresEdicion.fecha_pago}</p>}
            </label>
            <label>
              Período (YYYY-MM)
              <input
                type="month"
                value={formEdicion.periodo}
                onChange={actualizarCampoEdicion('periodo')}
                aria-invalid={!!erroresEdicion.periodo}
                className={claseCampoPago(!!erroresEdicion.periodo)}
              />
              {erroresEdicion.periodo && <p className="text-xs text-red-500 mt-1">{erroresEdicion.periodo}</p>}
            </label>
            <label>
              Medio de pago
              <select
                value={formEdicion.medio_pago}
                onChange={actualizarCampoEdicion('medio_pago')}
                aria-invalid={!!erroresEdicion.medio_pago}
                className={claseCampoPago(!!erroresEdicion.medio_pago)}
              >
                <option value="">Seleccionar...</option>
                {MEDIOS_PAGO.map((medio) => (
                  <option key={medio} value={medio}>{medio}</option>
                ))}
              </select>
              {erroresEdicion.medio_pago && <p className="text-xs text-red-500 mt-1">{erroresEdicion.medio_pago}</p>}
            </label>
            {errorEdicion && (
              <p role="alert" className="m-0 text-sm text-rose-400">{errorEdicion}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={solicitarCerrarEdicion}
                disabled={guardandoEdicion}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 transition-all hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoEdicion}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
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

      <ConfirmModal
        isOpen={!!pagoAEliminar}
        title="Eliminar pago"
        message={pagoAEliminar ? `¿Eliminar el registro de pago #${pagoAEliminar.id} (${periodoLegible(pagoAEliminar.periodo)} · $${formatoMoneda(pagoAEliminar.monto)})? Esta acción no se puede deshacer y alterará el saldo del período.` : ''}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={pagoAEliminar ? eliminandoId === pagoAEliminar.id : false}
        onConfirm={confirmarEliminar}
        onClose={() => { if (!eliminandoId) setPagoAEliminar(null); }}
      />

      <ConfirmModal
        isOpen={!!descartePendiente}
        title="¿Descartar cambios?"
        message="Tienes información sin guardar que se perderá si sales ahora."
        confirmText="Descartar cambios"
        cancelText="Continuar editando"
        variant="warning"
        onConfirm={confirmarDescarte}
        onClose={() => setDescartePendiente(null)}
      />

      <ConfirmModal
        isOpen={confirmarGuardadoEdicion}
        title="¿Guardar cambios?"
        message="Se actualizará la información del registro en el sistema."
        confirmText="Guardar"
        cancelText="Seguir revisando"
        variant="primary"
        loading={guardandoEdicion}
        onConfirm={ejecutarActualizacionEdicion}
        onClose={() => { if (!guardandoEdicion) setConfirmarGuardadoEdicion(false); }}
      />
    </div>
  );
}
