import { useEffect, useMemo, useState } from 'react';
import { Bell, CheckCircle, FileCheck, History, RefreshCw, Search, Trash2, X, XCircle } from 'lucide-react';
import { cambiarEstadoContrato, createContrato, deleteContrato, getContratos, procesarVencimientosContratos, renovarContrato } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getPropiedades } from '../api/propiedadService';
import { useAuth } from '../context/AuthContext.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import { formatearDireccionCompleta } from '../utils/propiedades.js';
import { fechaHoy } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const valoresIniciales = {
  propiedad_id: '',
  inquilino_id: '',
  fecha_inicio: '',
  fecha_fin: '',
  monto_mensual: '',
  dia_pago: '10',
  porcentaje_mora_diaria: '0',
};

const filtrarMontoPositivo = (valor) => {
  const texto = String(valor ?? '').replace(/[^0-9.]/g, '');
  const indicePunto = texto.indexOf('.');
  if (indicePunto === -1) return texto;
  const entero = texto.slice(0, indicePunto + 1);
  const decimales = texto.slice(indicePunto + 1).replace(/\./g, '').slice(0, 2);
  return `${entero}${decimales}`;
};

const filtrarDiaPago = (valor) => String(valor ?? '').replace(/\D/g, '').slice(0, 2);

const validarContrato = (datos) => {
  const fallos = {};
  if (!datos.propiedad_id) fallos.propiedad_id = 'Seleccioná una propiedad.';
  if (!datos.inquilino_id) fallos.inquilino_id = 'Seleccioná un inquilino.';
  if (!datos.fecha_inicio) fallos.fecha_inicio = 'La fecha de inicio es obligatoria.';
  if (!datos.fecha_fin) fallos.fecha_fin = 'La fecha de fin es obligatoria.';
  if (datos.fecha_inicio && datos.fecha_fin && datos.fecha_fin <= datos.fecha_inicio) {
    fallos.fecha_fin = 'La fecha de fin debe ser posterior a la fecha de inicio.';
  }
  const monto = String(datos.monto_mensual ?? '').trim();
  if (monto === '') fallos.monto_mensual = 'El monto mensual es obligatorio.';
  else if (Number.isNaN(Number(monto)) || Number(monto) <= 0) {
    fallos.monto_mensual = 'El monto mensual debe ser mayor a 0.';
  }
  const dia = String(datos.dia_pago ?? '').trim();
  if (dia !== '' && (!/^\d+$/.test(dia) || Number(dia) < 1 || Number(dia) > 31)) {
    fallos.dia_pago = 'El día de pago debe estar entre 1 y 31.';
  }
  const mora = String(datos.porcentaje_mora_diaria ?? '').trim();
  if (mora !== '' && (Number.isNaN(Number(mora)) || Number(mora) < 0 || Number(mora) > 100)) {
    fallos.porcentaje_mora_diaria = 'El % de mora debe estar entre 0 y 100.';
  }
  return fallos;
};

const CLASE_INPUT_BASE_CONTRATO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoContrato = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_CONTRATO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_CONTRATO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

const claseInsignia = (estado) => {
  const base = 'inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
  if (estado === 'activo') return `${base} border border-emerald-800/60 bg-emerald-950/60 text-emerald-400`;
  if (estado === 'finalizado') return `${base} border border-slate-700 bg-slate-800 text-slate-300`;
  return `${base} border border-rose-800/60 bg-rose-950/60 text-rose-400`;
};

// "2026-08-01" -> "01/08/2026" (corte a 10 chars, sin conversiones de zona horaria).
const formatearFecha = (fechaISO) => {
  if (!fechaISO) return '—';
  const [anio, mes, dia] = String(fechaISO).slice(0, 10).split('-');
  if (!anio || !mes || !dia) return String(fechaISO);
  return `${dia}/${mes}/${anio}`;
};

export default function ContratosPage() {
  const { isAdmin } = useAuth();
  const [contratos, setContratos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [errores, setErrores] = useState({});
  const [accionandoId, setAccionandoId] = useState(null);
  const [contratoPendiente, setContratoPendiente] = useState(null);
  // Borrado de historial: solo contratos sin pagos (el backend lo exige).
  const [contratoAEliminar, setContratoAEliminar] = useState(null);
  // Rescisión formal: modal propio con fecha (hoy por defecto) y motivo opcional.
  const [rescisionPendiente, setRescisionPendiente] = useState(null);
  const [formRescision, setFormRescision] = useState({ fecha_rescision: '', motivo_rescision: '' });
  const [guardandoRescision, setGuardandoRescision] = useState(false);
  const [errorRescision, setErrorRescision] = useState(null);
  const [contratoARenovar, setContratoARenovar] = useState(null);
  const [formRenovacion, setFormRenovacion] = useState({
    fecha_inicio: '',
    fecha_fin: '',
    monto_mensual: '',
    dia_pago: '10',
    porcentaje_mora_diaria: '0',
  });
  const [guardandoRenovacion, setGuardandoRenovacion] = useState(false);
  const [errorRenovacion, setErrorRenovacion] = useState(null);
  const [erroresRenovacion, setErroresRenovacion] = useState({});
  const [descartePendiente, setDescartePendiente] = useState(false);
  const [busquedaContrato, setBusquedaContrato] = useState('');
  // Pestaña de vigencia: 'vigentes' (activo, predeterminada) o
  // 'historial' (finalizado/rescindido, con borrado admin si no tiene pagos).
  const [pestanaContratos, setPestanaContratos] = useState('vigentes');
  // Indica si el monto actual proviene del autocompletado (precio base).
  // Se apaga ante edición manual para respetar el valor del usuario.
  const [montoSugerido, setMontoSugerido] = useState(false);
  const [procesandoVencimientos, setProcesandoVencimientos] = useState(false);
  const [avisoVencimientos, setAvisoVencimientos] = useState(null);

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
    let valor = evento.target.value;
    if (campo === 'monto_mensual' || campo === 'porcentaje_mora_diaria') valor = filtrarMontoPositivo(valor);
    if (campo === 'dia_pago') valor = filtrarDiaPago(valor);
    // Autorrelleno reactivo: al elegir propiedad se sugiere su precio base
    // como monto mensual; al deseleccionar se limpia al placeholder.
    if (campo === 'propiedad_id') {
      const propiedad = propiedadPorId[valor];
      const precio = propiedad?.precio_base ?? propiedad?.precio;
      const sugerencia = valor !== '' && precio !== null && precio !== undefined && String(precio) !== ''
        ? String(precio)
        : '';
      setFormulario((previo) => ({ ...previo, propiedad_id: valor, monto_mensual: sugerencia }));
      setMontoSugerido(sugerencia !== '');
      setErrores((previo) => {
        if (!previo.propiedad_id && !previo.monto_mensual) return previo;
        const copia = { ...previo };
        delete copia.propiedad_id;
        delete copia.monto_mensual;
        return copia;
      });
      return;
    }
    // Edición manual del monto: respetar el valor (apaga la sugerencia).
    if (campo === 'monto_mensual') setMontoSugerido(false);
    setFormulario((previo) => ({ ...previo, [campo]: valor }));
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario(valoresIniciales);
    setErrorFormulario(null);
    setErrores({});
    setMontoSugerido(false);
  };

  const hayCambiosCreacion =
    formulario.propiedad_id !== '' ||
    formulario.inquilino_id !== '' ||
    formulario.fecha_inicio !== '' ||
    formulario.fecha_fin !== '' ||
    String(formulario.monto_mensual) !== '' ||
    String(formulario.dia_pago) !== '10' ||
    String(formulario.porcentaje_mora_diaria) !== '0';

  const solicitarCerrarCreacion = () => {
    if (!hayCambiosCreacion) cerrarFormulario();
    else setDescartePendiente(true);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    const fallos = validarContrato(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

    try {
      setGuardando(true);
      await createContrato({
        propiedad_id: Number(formulario.propiedad_id),
        inquilino_id: Number(formulario.inquilino_id),
        fecha_inicio: formulario.fecha_inicio,
        fecha_fin: formulario.fecha_fin,
        monto_mensual: formulario.monto_mensual,
        dia_pago: formulario.dia_pago,
        porcentaje_mora_diaria: formulario.porcentaje_mora_diaria,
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

  const solicitarCambioEstado = (contrato, nuevoEstado) => {
    // La rescisión pide fecha y motivo en su propio modal formal.
    if (nuevoEstado === 'rescindido') {
      abrirRescision(contrato);
      return;
    }
    setContratoPendiente({ contrato, nuevoEstado });
  };

  const abrirRescision = (contrato) => {
    setContratoPendiente(null);
    setRescisionPendiente(contrato);
    setFormRescision({ fecha_rescision: fechaHoy(), motivo_rescision: '' });
    setErrorRescision(null);
  };

  const cerrarRescision = () => {
    if (guardandoRescision) return;
    setRescisionPendiente(null);
    setErrorRescision(null);
    setGuardandoRescision(false);
  };

  const actualizarCampoRescision = (campo) => (evento) => {
    const valor = campo === 'motivo_rescision'
      ? String(evento.target.value ?? '').slice(0, 255)
      : evento.target.value;
    setFormRescision((previo) => ({ ...previo, [campo]: valor }));
    if (errorRescision) setErrorRescision(null);
  };

  const confirmarRescision = async () => {
    if (!rescisionPendiente || guardandoRescision) return;
    if (!formRescision.fecha_rescision) {
      setErrorRescision('La fecha de rescisión es obligatoria.');
      return;
    }
    try {
      setGuardandoRescision(true);
      setAccionandoId(rescisionPendiente.id);
      await cambiarEstadoContrato(rescisionPendiente.id, 'rescindido', {
        fecha_rescision: formRescision.fecha_rescision,
        motivo_rescision: String(formRescision.motivo_rescision ?? '').trim(),
      });
      setRescisionPendiente(null);
      await cargarDatos();
    } catch (err) {
      console.error('Error al rescindir contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setRescisionPendiente(null);
      setAlerta({
        titulo: 'No se puede rescindir el contrato',
        mensaje: mensajeBackend || 'No se pudo rescindir el contrato. Intentá de nuevo.',
      });
    } finally {
      setGuardandoRescision(false);
      setAccionandoId(null);
    }
  };

  const abrirRenovacion = (contrato) => {
    setContratoARenovar(contrato);
    setFormRenovacion({
      fecha_inicio: '',
      fecha_fin: '',
      monto_mensual: contrato.monto_mensual ?? '',
      dia_pago: String(contrato.dia_pago ?? 10),
      porcentaje_mora_diaria: String(contrato.porcentaje_mora_diaria ?? 0),
    });
    setErrorRenovacion(null);
    setErroresRenovacion({});
  };

  const cerrarRenovacion = () => {
    setContratoARenovar(null);
    setErrorRenovacion(null);
    setErroresRenovacion({});
    setGuardandoRenovacion(false);
  };

  const actualizarCampoRenovacion = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'monto_mensual' || campo === 'porcentaje_mora_diaria') valor = filtrarMontoPositivo(valor);
    if (campo === 'dia_pago') valor = filtrarDiaPago(valor);
    setFormRenovacion((previo) => ({ ...previo, [campo]: valor }));
    setErroresRenovacion((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const manejarRenovacion = async (evento) => {
    evento.preventDefault();
    if (!contratoARenovar) return;
    setErrorRenovacion(null);
    const fallos = validarContrato({
      propiedad_id: contratoARenovar.propiedad_id,
      inquilino_id: contratoARenovar.inquilino_id,
      ...formRenovacion,
    });
    delete fallos.propiedad_id;
    delete fallos.inquilino_id;
    setErroresRenovacion(fallos);
    if (Object.keys(fallos).length > 0) return;
    try {
      setGuardandoRenovacion(true);
      setAccionandoId(contratoARenovar.id);
      await renovarContrato(contratoARenovar.id, {
        fecha_inicio: formRenovacion.fecha_inicio,
        fecha_fin: formRenovacion.fecha_fin,
        monto_mensual: formRenovacion.monto_mensual,
        dia_pago: formRenovacion.dia_pago,
        porcentaje_mora_diaria: formRenovacion.porcentaje_mora_diaria,
      });
      cerrarRenovacion();
      await cargarDatos();
    } catch (err) {
      console.error('Error al renovar contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorRenovacion(mensajeBackend || 'No se pudo renovar el contrato. Intentá de nuevo.');
    } finally {
      setGuardandoRenovacion(false);
      setAccionandoId(null);
    }
  };

  const confirmarCambioEstado = async () => {
    if (!contratoPendiente) return;
    const { contrato, nuevoEstado } = contratoPendiente;
    const accion = nuevoEstado === 'finalizado' ? 'Finalizar' : 'Rescindir';
    try {
      setAccionandoId(contrato.id);
      await cambiarEstadoContrato(contrato.id, nuevoEstado);
      setContratoPendiente(null);
      await cargarDatos();
    } catch (err) {
      console.error(`Error al ${accion.toLowerCase()} contrato:`, err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setContratoPendiente(null);
      setAlerta({
        titulo: `No se puede ${accion.toLowerCase()} el contrato`,
        mensaje: mensajeBackend || `No se pudo ${accion.toLowerCase()} el contrato. Intentá de nuevo.`,
      });
    } finally {
      setAccionandoId(null);
    }
  };

  const confirmarEliminarContrato = async () => {
    if (!contratoAEliminar) return;
    const contrato = contratoAEliminar;
    try {
      setAccionandoId(contrato.id);
      await deleteContrato(contrato.id);
      setContratoAEliminar(null);
      await cargarDatos();
    } catch (err) {
      console.error('Error al eliminar contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setContratoAEliminar(null);
      setAlerta({
        titulo: 'No se puede eliminar el contrato',
        mensaje: mensajeBackend || 'No se pudo eliminar el contrato. Intentá de nuevo.',
      });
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
    return propiedad ? formatearDireccionCompleta(propiedad) : `ID ${contrato.propiedad_id}`;
  };

  const dniInquilino = (contrato) => inquilinoPorId[contrato.inquilino_id]?.dni ?? '—';

  // Historial: en rescindidos muestra fecha/motivo de rescisión en lugar
  // de la fecha de fin pactada; en finalizados conserva el fin pactado.
  const lineaHistorial = (contrato) => {
    if (pestanaContratos !== 'historial') return null;
    const clase = 'mt-1 text-xs text-slate-400';
    if (contrato.estado === 'rescindido') {
      return (
        <>
          <p className={clase}>
            Rescindido: {formatearFecha(contrato.fecha_rescision ?? contrato.fecha_fin)}
          </p>
          <p className={clase}>
            Motivo: {String(contrato.motivo_rescision ?? '').trim() || '—'}
          </p>
        </>
      );
    }
    return <p className={clase}>Fin: {formatearFecha(contrato.fecha_fin)}</p>;
  };

  const tipoPropiedad = (contrato) => propiedadPorId[contrato.propiedad_id]?.tipo ?? null;

  // Clasificación por pestaña: vigentes = estado 'activo'; historial =
  // cualquier estado no activo (finalizado, rescindido). El backend ya
  // expone ?estado= en GET /api/contratos/, pero una sola carga y el
  // filtrado en memoria evitan refetch al cambiar de pestaña.
  const contratosEnPestana = useMemo(() => (
    pestanaContratos === 'historial'
      ? contratos.filter((contrato) => contrato.estado !== 'activo')
      : contratos.filter((contrato) => contrato.estado === 'activo')
  ), [contratos, pestanaContratos]);

  const conteoVigentes = useMemo(
    () => contratos.filter((contrato) => contrato.estado === 'activo').length,
    [contratos],
  );
  const conteoHistorial = useMemo(
    () => contratos.filter((contrato) => contrato.estado !== 'activo').length,
    [contratos],
  );

  const contratosFiltrados = useMemo(() => {
    const texto = busquedaContrato.trim().toLowerCase().replace(/^#/, '');
    const inquilinoMap = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
    const propiedadMap = Object.fromEntries(propiedades.map((p) => [p.id, p]));
    return contratosEnPestana.filter((contrato) => {
      if (!texto) return true;
      const inquilino = inquilinoMap[contrato.inquilino_id];
      const propiedad = propiedadMap[contrato.propiedad_id];
      const campos = [
        inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '',
        inquilino?.dni,
        propiedad?.direccion,
        propiedad ? formatearDireccionCompleta(propiedad) : '',
        String(contrato.id),
      ];
      return campos.some((campo) => String(campo ?? '').toLowerCase().includes(texto));
    });
  }, [contratosEnPestana, inquilinos, propiedades, busquedaContrato]);

  const filtrosContratosActivos = busquedaContrato.trim() !== '' || pestanaContratos !== 'vigentes';

  const limpiarFiltrosContratos = () => {
    setBusquedaContrato('');
    setPestanaContratos('vigentes');
  };

  const clasePestanaContrato = (activa, variante) => {
    const base = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all';
    if (!activa) return `${base} text-slate-400 hover:bg-slate-800/60 hover:text-slate-100`;
    if (variante === 'historial') return `${base} bg-slate-700 text-white shadow-sm`;
    return `${base} bg-emerald-600 text-white shadow-lg shadow-emerald-600/20`;
  };

  const claseContadorPestana = (activa, variante) => {
    const base = 'rounded-full px-2 py-0.5 text-xs font-bold tabular-nums';
    if (!activa) {
      if (variante === 'historial') return `${base} bg-slate-800 text-slate-300`;
      return `${base} bg-emerald-950/60 text-emerald-400`;
    }
    return `${base} bg-white/25 text-white`;
  };

  const accionesContrato = (contrato, tamano = 'normal') => {
    if (contrato.estado !== 'activo') {
      const etiqueta = contrato.estado === 'finalizado' ? 'Completado' : 'Rescindido';
      const deshabilitado = accionandoId === contrato.id;
      return (
        <div className="flex items-center gap-1">
          <span className="text-xs text-slate-500">{etiqueta}</span>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setContratoAEliminar(contrato)}
              disabled={deshabilitado}
              title="Eliminar contrato sin pagos"
              aria-label={`Eliminar contrato ${contrato.id}`}
              className="rounded-lg p-1.5 text-rose-400 transition-colors hover:bg-slate-800/60 disabled:opacity-50"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      );
    }
    const claseBase =
      tamano === 'compacto'
        ? 'rounded-lg p-1.5 transition-colors hover:bg-slate-800/60 disabled:opacity-50'
        : 'inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50';
    const deshabilitado = accionandoId === contrato.id;
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => abrirRenovacion(contrato)}
          disabled={deshabilitado}
          title="Renovar"
          aria-label={`Renovar contrato ${contrato.id}`}
          className={`${claseBase} text-sky-400`}
        >
          <RefreshCw size={16} />
          {tamano !== 'compacto' && 'Renovar'}
        </button>
        <button
          type="button"
          onClick={() => solicitarCambioEstado(contrato, 'finalizado')}
          disabled={deshabilitado}
          title="Finalizar"
          aria-label={`Finalizar contrato ${contrato.id}`}
          className={`${claseBase} text-emerald-400`}
        >
          <CheckCircle size={16} />
          {tamano !== 'compacto' && 'Finalizar'}
        </button>
        <button
          type="button"
          onClick={() => solicitarCambioEstado(contrato, 'rescindido')}
          disabled={deshabilitado}
          title="Rescindir"
          aria-label={`Rescindir contrato ${contrato.id}`}
          className={`${claseBase} text-rose-400`}
        >
          <XCircle size={16} />
          {tamano !== 'compacto' && 'Rescindir'}
        </button>
      </div>
    );
  };

  // Gatillo manual masivo: notifica vencimientos a 30 días y muestra
  // el resultado del backend en un banner descriptivo.
  const notificarVencimientos = async () => {
    setProcesandoVencimientos(true);
    setAvisoVencimientos(null);
    try {
      const metricas = await procesarVencimientosContratos();
      const encontrados = Number(metricas?.encontrados) || 0;
      const enviados = Number(metricas?.enviados) || 0;
      const errores = Number(metricas?.errores) || 0;
      const ids = Array.isArray(metricas?.notificados)
        ? metricas.notificados.filter((id) => Number.isFinite(Number(id)))
        : [];
      if (encontrados === 0) {
        setAvisoVencimientos({ tipo: 'info', mensaje: 'No hay contratos pendientes de notificación en los próximos 30 días.' });
      } else {
        const detalleIds = enviados > 0 && ids.length > 0
          ? ` (contratos ${ids.map((id) => `#${id}`).join(', ')})`
          : '';
        setAvisoVencimientos({
          tipo: errores > 0 ? 'advertencia' : 'exito',
          mensaje: `Se notificó a ${enviados} de ${encontrados} inquilino(s) con contratos próximos a vencer${errores > 0 ? ` (${errores} con error)` : ''}${detalleIds}.`,
        });
      }
    } catch (err) {
      console.error('Error al notificar vencimientos:', err);
      const mensajeBackend = err.response?.data?.error;
      setAvisoVencimientos({ tipo: 'error', mensaje: mensajeBackend || 'No se pudo procesar la notificación de vencimientos. Intentá de nuevo.' });
    } finally {
      setProcesandoVencimientos(false);
    }
  };

  const claseBannerVencimientos = (tipo) => {
    const base = 'mt-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm shadow-sm';
    if (tipo === 'exito') return `${base} border-emerald-500/30 bg-emerald-500/10 text-emerald-300`;
    if (tipo === 'advertencia') return `${base} border-amber-500/30 bg-amber-500/10 text-amber-300`;
    if (tipo === 'error') return `${base} border-rose-500/30 bg-rose-500/10 text-rose-300`;
    return `${base} border-slate-800 bg-slate-900/60 text-slate-300`;
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Contratos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={notificarVencimientos}
            disabled={procesandoVencimientos}
            title="Enviar avisos de vencimiento a contratos próximos a finalizar"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:cursor-wait disabled:opacity-50"
          >
            <Bell size={16} />
            {procesandoVencimientos ? 'Verificando...' : 'Notificar Vencimientos'}
          </button>
          <button
            type="button"
            onClick={() => (mostrarFormulario ? solicitarCerrarCreacion() : setMostrarFormulario(true))}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
          >
            {mostrarFormulario ? 'Cancelar' : 'Nuevo Contrato'}
          </button>
        </div>
      </div>

      {avisoVencimientos?.mensaje && (
        <div role={avisoVencimientos.tipo === 'error' ? 'alert' : 'status'} className={claseBannerVencimientos(avisoVencimientos.tipo)}>
          <span>{avisoVencimientos.mensaje}</span>
          <button
            type="button"
            onClick={() => setAvisoVencimientos(null)}
            aria-label="Descartar aviso"
            className="rounded p-1 text-slate-400 transition-colors hover:bg-white/10"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
        >
          <label>
            Propiedad
            <select
              value={formulario.propiedad_id}
              onChange={actualizarCampo('propiedad_id')}
              aria-invalid={!!errores.propiedad_id}
              className={claseCampoContrato(!!errores.propiedad_id)}
            >
              <option value="">Seleccionar...</option>
              {propiedadesDisponibles.map((propiedad) => (
                <option key={propiedad.id} value={propiedad.id}>
                  {formatearDireccionCompleta(propiedad)} (${propiedad.precio_base})
                </option>
              ))}
            </select>
            {errores.propiedad_id && <p className="mt-1 text-xs text-rose-400">{errores.propiedad_id}</p>}
          </label>
          <label>
            Inquilino
            <select
              value={formulario.inquilino_id}
              onChange={actualizarCampo('inquilino_id')}
              aria-invalid={!!errores.inquilino_id}
              className={claseCampoContrato(!!errores.inquilino_id)}
            >
              <option value="">Seleccionar...</option>
              {inquilinos.map((inquilino) => (
                <option key={inquilino.id} value={inquilino.id}>
                  {inquilino.nombre} {inquilino.apellido} (DNI {inquilino.dni})
                </option>
              ))}
            </select>
            {errores.inquilino_id && <p className="mt-1 text-xs text-rose-400">{errores.inquilino_id}</p>}
          </label>
          <label>
            Fecha inicio
            <input
              type="date"
              value={formulario.fecha_inicio}
              onChange={actualizarCampo('fecha_inicio')}
              aria-invalid={!!errores.fecha_inicio}
              className={claseCampoContrato(!!errores.fecha_inicio)}
            />
            {errores.fecha_inicio && <p className="mt-1 text-xs text-rose-400">{errores.fecha_inicio}</p>}
          </label>
          <label>
            Fecha fin
            <input
              type="date"
              value={formulario.fecha_fin}
              onChange={actualizarCampo('fecha_fin')}
              aria-invalid={!!errores.fecha_fin}
              className={claseCampoContrato(!!errores.fecha_fin)}
            />
            {errores.fecha_fin && <p className="mt-1 text-xs text-rose-400">{errores.fecha_fin}</p>}
          </label>
          <label>
            Monto mensual
            <input
              type="text"
              inputMode="decimal"
              value={formulario.monto_mensual}
              onChange={actualizarCampo('monto_mensual')}
              placeholder="Ej: 150000.00"
              aria-invalid={!!errores.monto_mensual}
              className={claseCampoContrato(!!errores.monto_mensual)}
            />
            {montoSugerido && formulario.propiedad_id && !errores.monto_mensual && (
              <p className="mt-1 text-xs text-slate-400">
                Autocompletado desde el precio base de la propiedad. Podés editarlo por acuerdos o descuentos.
              </p>
            )}
            {errores.monto_mensual && <p className="mt-1 text-xs text-rose-400">{errores.monto_mensual}</p>}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              Día de pago
              <input
                type="text"
                inputMode="numeric"
                value={formulario.dia_pago}
                onChange={actualizarCampo('dia_pago')}
                placeholder="10"
                aria-invalid={!!errores.dia_pago}
                className={claseCampoContrato(!!errores.dia_pago)}
              />
              {errores.dia_pago && <p className="mt-1 text-xs text-rose-400">{errores.dia_pago}</p>}
            </label>
            <label>
              % mora diaria
              <input
                type="text"
                inputMode="decimal"
                value={formulario.porcentaje_mora_diaria}
                onChange={actualizarCampo('porcentaje_mora_diaria')}
                placeholder="0"
                aria-invalid={!!errores.porcentaje_mora_diaria}
                className={claseCampoContrato(!!errores.porcentaje_mora_diaria)}
              />
              {errores.porcentaje_mora_diaria && <p className="mt-1 text-xs text-rose-400">{errores.porcentaje_mora_diaria}</p>}
            </label>
          </div>
          {errorFormulario && (
            <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar contrato'}
          </button>
        </form>
      )}

      <div className="mt-5">
        {cargando && <p>Cargando contratos...</p>}

        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-400">{error}</p>
        )}

        {!cargando && !error && contratos.length === 0 && (
          <p>No hay contratos registrados.</p>
        )}

        {!cargando && !error && contratos.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div role="tablist" aria-label="Filtrar contratos por vigencia" className="inline-flex gap-1 rounded-xl border border-slate-800 bg-slate-950/60 p-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaContratos === 'vigentes'}
                  onClick={() => setPestanaContratos('vigentes')}
                  className={clasePestanaContrato(pestanaContratos === 'vigentes', 'vigentes')}
                >
                  <FileCheck size={16} />
                  Contratos Vigentes
                  <span className={claseContadorPestana(pestanaContratos === 'vigentes', 'vigentes')}>{conteoVigentes}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaContratos === 'historial'}
                  onClick={() => setPestanaContratos('historial')}
                  className={clasePestanaContrato(pestanaContratos === 'historial', 'historial')}
                >
                  <History size={16} />
                  Historial
                  <span className={claseContadorPestana(pestanaContratos === 'historial', 'historial')}>{conteoHistorial}</span>
                </button>
              </div>
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={busquedaContrato}
                  onChange={(e) => setBusquedaContrato(e.target.value)}
                  placeholder="Buscar por inquilino, DNI, dirección o #contrato..."
                  aria-label="Buscar contratos"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
                />
              </div>
              {filtrosContratosActivos && (
                <button
                  type="button"
                  onClick={limpiarFiltrosContratos}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
                >
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>

            {contratosEnPestana.length === 0 ? (
              <p>
                {pestanaContratos === 'historial'
                  ? 'No hay contratos finalizados ni rescindidos en el historial.'
                  : 'No hay contratos vigentes.'}
              </p>
            ) : (
              <>
                <p className="mb-3 text-sm text-slate-400">
                  Mostrando {contratosFiltrados.length} de {contratosEnPestana.length} contratos
                  {pestanaContratos === 'historial' ? ' en historial' : ' vigentes'}
                </p>

                {contratosFiltrados.length === 0 ? (
                  <p>No se encontraron contratos con los filtros aplicados.</p>
                ) : (
                  <>
                    <div className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md md:block">
                      <table className="w-full divide-y divide-slate-800/40 text-sm">
                    <thead className="bg-slate-950/40">
                      <tr>
                        <th scope="col" className="w-24 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400"># Contrato</th>
                        <th scope="col" className="min-w-[220px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Inmueble</th>
                        <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Inquilino</th>
                        <th scope="col" className="w-52 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Vigencia</th>
                        <th scope="col" className="w-36 px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Canon mensual</th>
                        <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Estado</th>
                        <th scope="col" className="w-52 px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/40">
                      {contratosFiltrados.map((contrato) => (
                        <tr key={contrato.id} className="transition-colors hover:bg-slate-800/30">
                          <td className="whitespace-nowrap px-4 py-3 font-bold text-slate-100">#{contrato.id}</td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-100">{direccionPropiedad(contrato)}</p>
                            {tipoPropiedad(contrato) && (
                              <p className="text-xs capitalize text-slate-400">{tipoPropiedad(contrato)}</p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-100">{nombreInquilino(contrato)}</p>
                            <p className="text-xs text-slate-400">DNI {dniInquilino(contrato)}</p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-slate-100">
                            {formatCurrency(contrato.monto_mensual)}
                            <p className="text-xs font-normal text-slate-400">
                              Día {contrato.dia_pago ?? 10} · Mora {contrato.porcentaje_mora_diaria ?? 0}%/día
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-center">
                            <span className={claseInsignia(contrato.estado)}>{contrato.estado}</span>
                            {lineaHistorial(contrato)}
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
                    <div key={contrato.id} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-slate-100">Contrato #{contrato.id}</p>
                          <p className="text-sm font-semibold text-slate-200">{direccionPropiedad(contrato)}</p>
                          <p className="text-xs text-slate-400">
                            {nombreInquilino(contrato)} · DNI {dniInquilino(contrato)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={claseInsignia(contrato.estado)}>{contrato.estado}</span>
                          {lineaHistorial(contrato)}
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs text-slate-400">
                            {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                          </p>
                          <p className="font-bold tabular-nums text-slate-100">{formatCurrency(contrato.monto_mensual)}</p>
                          <p className="text-xs text-slate-400">
                            Día {contrato.dia_pago ?? 10} · Mora {contrato.porcentaje_mora_diaria ?? 0}%/día
                          </p>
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
          </>
        )}
      </div>

      {contratoARenovar && (
        <div role="dialog" aria-modal="true" aria-label={`Renovar contrato ${contratoARenovar.id}`} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <form
            onSubmit={manejarRenovacion}
            className="grid w-full max-w-md gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
          >
            <h2 className="text-base font-bold tracking-tight text-slate-100">
              Renovar contrato #{contratoARenovar.id}
            </h2>
            <p className="m-0 text-xs text-slate-400">
              {direccionPropiedad(contratoARenovar)} · {nombreInquilino(contratoARenovar)} (fijos de la renovación)
            </p>
            <label>
              Nueva fecha inicio
              <input
                type="date"
                value={formRenovacion.fecha_inicio}
                onChange={actualizarCampoRenovacion('fecha_inicio')}
                aria-invalid={!!erroresRenovacion.fecha_inicio}
                className={claseCampoContrato(!!erroresRenovacion.fecha_inicio)}
              />
              {erroresRenovacion.fecha_inicio && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.fecha_inicio}</p>}
            </label>
            <label>
              Nueva fecha fin
              <input
                type="date"
                value={formRenovacion.fecha_fin}
                onChange={actualizarCampoRenovacion('fecha_fin')}
                aria-invalid={!!erroresRenovacion.fecha_fin}
                className={claseCampoContrato(!!erroresRenovacion.fecha_fin)}
              />
              {erroresRenovacion.fecha_fin && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.fecha_fin}</p>}
            </label>
            <label>
              Nuevo monto mensual
              <input
                type="text"
                inputMode="decimal"
                value={formRenovacion.monto_mensual}
                onChange={actualizarCampoRenovacion('monto_mensual')}
                aria-invalid={!!erroresRenovacion.monto_mensual}
                className={claseCampoContrato(!!erroresRenovacion.monto_mensual)}
              />
              {erroresRenovacion.monto_mensual && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.monto_mensual}</p>}
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Día de pago
                <input
                  type="text"
                  inputMode="numeric"
                  value={formRenovacion.dia_pago}
                  onChange={actualizarCampoRenovacion('dia_pago')}
                  aria-invalid={!!erroresRenovacion.dia_pago}
                  className={claseCampoContrato(!!erroresRenovacion.dia_pago)}
                />
                {erroresRenovacion.dia_pago && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.dia_pago}</p>}
              </label>
              <label>
                % mora diaria
                <input
                  type="text"
                  inputMode="decimal"
                  value={formRenovacion.porcentaje_mora_diaria}
                  onChange={actualizarCampoRenovacion('porcentaje_mora_diaria')}
                  aria-invalid={!!erroresRenovacion.porcentaje_mora_diaria}
                  className={claseCampoContrato(!!erroresRenovacion.porcentaje_mora_diaria)}
                />
                {erroresRenovacion.porcentaje_mora_diaria && <p className="mt-1 text-xs text-rose-400">{erroresRenovacion.porcentaje_mora_diaria}</p>}
              </label>
            </div>
            {errorRenovacion && (
              <p role="alert" className="m-0 text-sm text-rose-400">{errorRenovacion}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={cerrarRenovacion}
                disabled={guardandoRenovacion}
                className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoRenovacion}
                className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-sky-600/20 transition-all hover:bg-sky-500 disabled:cursor-wait disabled:opacity-50"
              >
                {guardandoRenovacion ? 'Renovando...' : 'Confirmar renovación'}
              </button>
            </div>
          </form>
        </div>
      )}

      {rescisionPendiente && (
        <div role="dialog" aria-modal="true" aria-label={`Rescindir contrato ${rescisionPendiente.id}`} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="grid w-full max-w-md gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl">
            <h2 className="m-0 text-lg font-semibold tracking-tight text-slate-100">
              Rescindir contrato #{rescisionPendiente.id}
            </h2>
            <p className="m-0 text-xs text-slate-400">
              Se registra la fecha y el motivo como trazabilidad y la propiedad vuelve a estar disponible. Esta acción no se puede deshacer.
            </p>
            <label>
              Fecha de rescisión
              <input
                type="date"
                value={formRescision.fecha_rescision}
                onChange={actualizarCampoRescision('fecha_rescision')}
                className={claseCampoContrato(!formRescision.fecha_rescision && !!errorRescision)}
              />
            </label>
            <label>
              Motivo (opcional)
              <input
                type="text"
                value={formRescision.motivo_rescision}
                onChange={actualizarCampoRescision('motivo_rescision')}
                placeholder="Ej: Mudanza laboral, incumplimiento"
                maxLength={255}
                className={claseCampoContrato(false)}
              />
            </label>
            {errorRescision && (
              <p role="alert" className="m-0 text-sm text-rose-400">{errorRescision}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={cerrarRescision}
                disabled={guardandoRescision}
                className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmarRescision}
                disabled={guardandoRescision}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-rose-600/20 transition-all hover:bg-rose-500 disabled:cursor-wait disabled:opacity-50"
              >
                {guardandoRescision ? 'Rescindiendo...' : 'Confirmar rescisión'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!contratoPendiente}
        title={contratoPendiente?.nuevoEstado === 'finalizado' ? 'Finalizar contrato' : 'Rescindir contrato'}
        message={
          contratoPendiente
            ? `¿${contratoPendiente.nuevoEstado === 'finalizado' ? 'Finalizar' : 'Rescindir'} el contrato #${contratoPendiente.contrato.id}? La propiedad volverá a estar disponible. Esta acción no se puede deshacer.`
            : ''
        }
        confirmText={contratoPendiente?.nuevoEstado === 'finalizado' ? 'Finalizar' : 'Rescindir'}
        cancelText="Cancelar"
        variant="danger"
        loading={contratoPendiente ? accionandoId === contratoPendiente.contrato.id : false}
        onConfirm={confirmarCambioEstado}
        onClose={() => { if (!accionandoId) setContratoPendiente(null); }}
      />

      <ConfirmModal
        isOpen={!!contratoAEliminar}
        title="Eliminar contrato"
        message={
          contratoAEliminar
            ? `¿Eliminar el contrato #${contratoAEliminar.id} del historial? Solo es posible si no tiene pagos registrados. Esta acción no se puede deshacer.`
            : ''
        }
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={contratoAEliminar ? accionandoId === contratoAEliminar.id : false}
        onConfirm={confirmarEliminarContrato}
        onClose={() => { if (!accionandoId) setContratoAEliminar(null); }}
      />

      <ConfirmModal
        isOpen={descartePendiente}
        title="¿Descartar cambios?"
        message="Tienes información sin guardar que se perderá si sales ahora."
        confirmText="Descartar cambios"
        cancelText="Continuar editando"
        variant="warning"
        onConfirm={() => { cerrarFormulario(); setDescartePendiente(false); }}
        onClose={() => setDescartePendiente(false)}
      />

      <ModalAlerta
        isOpen={!!alerta}
        titulo={alerta?.titulo}
        mensaje={alerta?.mensaje}
        onClose={() => setAlerta(null)}
      />
    </div>
  );
}
