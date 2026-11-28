import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  TriangleExclamationPoint,
  Bell,
  FileCheck,
  FileText,
  RotateCcwClock,
  Paperclip,
  CirclePlus,
  RefreshCw,
  Scale,
  Search,
  Trash,
  TrendingUp,
  X,
  CircleX,
} from 'lucide-react';
import {
  actualizarDeposito,
  cambiarEstadoContrato,
  createContrato,
  deleteContrato,
  getContratos,
  obtenerAdjuntoContrato,
  procesarVencimientosContratos,
  renovarContrato,
  subirAdjuntoContrato,
} from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getPropiedades } from '../api/propiedadService';
import { useAuth } from '../context/AuthContext.jsx';
import ConfirmModal from '../components/ConfirmModal.jsx';
import FormularioContrato from '../components/contratos/FormularioContrato.jsx';
import ModalRenovarContrato from '../components/contratos/ModalRenovarContrato.jsx';
import ModalRescindirContrato from '../components/contratos/ModalRescindirContrato.jsx';
import ModalAdjuntoContrato from '../components/contratos/ModalAdjuntoContrato.jsx';
import ModalLiquidarDeposito from '../components/contratos/ModalLiquidarDeposito.jsx';
import ModalAjusteIpc from '../components/contratos/ModalAjusteIpc.jsx';
import BadgeEstado from '../components/ui/BadgeEstado.jsx';
import ActionMenu from '../components/ui/ActionMenu.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { estaProximoAVencer, estaVencido } from '../utils/vencimientos.js';
import ModalAlerta from '../components/ModalAlerta.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import { formatearDireccionCompleta } from '../utils/propiedades.js';
import { expensasDeContrato, fechaHoy, filtrarMontoPositivo, formatearFecha } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const MORA_DIARIA_POR_DEFECTO = '0.1';

const valoresIniciales = {
  propiedad_id: '',
  inquilino_id: '',
  fecha_inicio: '',
  fecha_fin: '',
  monto_mensual: '',
  dia_pago: '10',
  porcentaje_mora_diaria: MORA_DIARIA_POR_DEFECTO,
  requiere_deposito: true,
  deposito_monto: '',
};

const ESTADOS_DEPOSITO_TERMINALES = new Set(['DEVUELTO', 'RETENIDO', 'LIQUIDADO_PARCIAL', 'TRANSFERIDO']);

const filtrarPorcentaje = (valor) => filtrarMontoPositivo(String(valor ?? '').replace(',', '.'));

const equivalenciaMensualMora = (valor) => {
  const tasa = Number(String(valor ?? '').replace(',', '.').trim());
  if (!Number.isFinite(tasa) || tasa <= 0) return '';
  return String(Number((tasa * 30).toFixed(2)));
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
    fallos.porcentaje_mora_diaria = 'El % de mora diaria debe estar entre 0 y 100 (admite decimales, ej. 0,1).';
  }
  if (datos.requiere_deposito) {
    const dep = String(datos.deposito_monto ?? '').trim();
    if (dep === '') fallos.deposito_monto = 'El monto del depósito es obligatorio.';
    else if (Number.isNaN(Number(dep)) || Number(dep) <= 0) {
      fallos.deposito_monto = 'El monto del depósito debe ser mayor a 0.';
    }
  }
  return fallos;
};

const insigniaContrato = (contrato) => {
  if (contrato.estado === 'activo') {
    if (estaVencido(contrato.fecha_fin)) {
      return <BadgeEstado tono="gris" texto="Vencido" />;
    }
    if (estaProximoAVencer(contrato.fecha_fin, 30)) {
      return <BadgeEstado tono="ambar" texto="Por vencer" pulsante />;
    }
    return <BadgeEstado tono="verde" texto="activo" pulsante />;
  }
  if (contrato.estado === 'rescindido') return <BadgeEstado tono="rojo" texto="rescindido" />;
  return <BadgeEstado tono="gris" texto={contrato.estado} />;
};

const esContratoVigente = (contrato) =>
  contrato.estado === 'activo' && !estaVencido(contrato.fecha_fin);

const EXTENSIONES_ADJUNTO = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'];
const TAMANO_MAXIMO_ADJUNTO = 10 * 1024 * 1024;

export default function ContratosPage() {
  const { isAdmin } = useAuth();
  const ubicacion = useLocation();
  const [contratos, setContratos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [recargaTick, setRecargaTick] = useState(0);

  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [errores, setErrores] = useState({});
  const [accionandoId, setAccionandoId] = useState(null);
  const [contratoAEliminar, setContratoAEliminar] = useState(null);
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
    porcentaje_mora_diaria: MORA_DIARIA_POR_DEFECTO,
    transferir_deposito: false,
    deposito_monto: '',
  });
  const [guardandoRenovacion, setGuardandoRenovacion] = useState(false);
  const [errorRenovacion, setErrorRenovacion] = useState(null);
  const [erroresRenovacion, setErroresRenovacion] = useState({});
  const [descartePendiente, setDescartePendiente] = useState(false);
  const [busquedaContrato, setBusquedaContrato] = useState('');
  const busquedaContratoDiferida = useDebounce(busquedaContrato, 250);
  const [pestanaContratos, setPestanaContratos] = useState(
    ubicacion?.state?.pestana === 'historial' ? 'historial' : 'vigentes',
  );
  const [montoSugerido, setMontoSugerido] = useState(false);
  const [depositoSugerido, setDepositoSugerido] = useState(false);
  const [adjuntoContrato, setAdjuntoContrato] = useState(null);
  const [archivoAdjunto, setArchivoAdjunto] = useState(null);
  const [subiendoAdjunto, setSubiendoAdjunto] = useState(false);
  const [errorAdjunto, setErrorAdjunto] = useState(null);
  const [viendoAdjuntoId, setViendoAdjuntoId] = useState(null);
  const [procesandoVencimientos, setProcesandoVencimientos] = useState(false);
  const [avisoVencimientos, setAvisoVencimientos] = useState(null);
  const [liquidacionDeposito, setLiquidacionDeposito] = useState(null);
  const [liquidandoDeposito, setLiquidandoDeposito] = useState(false);
  const [errorLiquidacion, setErrorLiquidacion] = useState(null);
  const [ajusteContratoManual, setAjusteContratoManual] = useState(null);
  const [contratoIdPendienteAjuste, setContratoIdPendienteAjuste] = useState(
    () => ubicacion?.state?.contratoIdParaAjuste ?? null,
  );

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    Promise.all([
      getContratos({}, { signal: controlador.signal }),
      getPropiedades({ incluir_inactivos: true }, { signal: controlador.signal }),
      getInquilinos({ incluir_inactivos: true }, { signal: controlador.signal }),
    ])
      .then(([datosContratos, datosPropiedades, datosInquilinos]) => {
        setContratos(Array.isArray(datosContratos) ? datosContratos : []);
        setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer contratos:', err);
        setError('No se pudieron cargar los contratos. Verificá tu conexión e intentá nuevamente.');
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [recargaTick]);

  // Limpia location.state de la historia para no reabrir tras refresh del navegador.
  useEffect(() => {
    if (ubicacion?.state?.contratoIdParaAjuste && window.history?.replaceState) {
      window.history.replaceState({}, document.title);
    }
  }, [ubicacion]);

  const ajusteContrato = useMemo(() => {
    if (ajusteContratoManual) return ajusteContratoManual;
    if (!contratoIdPendienteAjuste || contratos.length === 0) return null;
    return contratos.find((c) => Number(c.id) === Number(contratoIdPendienteAjuste)) ?? null;
  }, [ajusteContratoManual, contratoIdPendienteAjuste, contratos]);

  const cerrarModalAjuste = () => {
    setAjusteContratoManual(null);
    setContratoIdPendienteAjuste(null);
  };

  const propiedadPorId = useMemo(() => Object.fromEntries(propiedades.map((p) => [p.id, p])), [propiedades]);
  const inquilinoPorId = useMemo(() => Object.fromEntries(inquilinos.map((i) => [i.id, i])), [inquilinos]);
  const propiedadesDisponibles = useMemo(
    () => propiedades.filter((p) => p.estado === 'disponible' && p.activo !== false),
    [propiedades],
  );
  const inquilinosActivos = useMemo(
    () => inquilinos.filter((i) => i.activo !== false),
    [inquilinos],
  );

  const actualizarCampo = (campo) => (evento) => {
    if (campo === 'requiere_deposito') {
      const checked = evento.target.checked;
      setFormulario((previo) => ({
        ...previo,
        requiere_deposito: checked,
        deposito_monto: checked
          ? (String(previo.deposito_monto ?? '').trim() !== '' ? previo.deposito_monto : String(previo.monto_mensual ?? ''))
          : '',
      }));
      setDepositoSugerido(checked);
      setErrores((previo) => {
        if (!previo.deposito_monto) return previo;
        const copia = { ...previo };
        delete copia.deposito_monto;
        return copia;
      });
      return;
    }
    let valor = evento.target.value;
    if (campo === 'monto_mensual' || campo === 'deposito_monto') valor = filtrarMontoPositivo(valor);
    if (campo === 'porcentaje_mora_diaria') valor = filtrarPorcentaje(valor);
    if (campo === 'dia_pago') valor = filtrarDiaPago(valor);
    if (campo === 'propiedad_id') {
      const propiedad = propiedadPorId[valor];
      const precio = propiedad?.precio_base ?? propiedad?.precio;
      const sugerencia = valor !== '' && precio !== null && precio !== undefined && String(precio) !== ''
        ? String(precio)
        : '';
      setFormulario((previo) => ({
        ...previo,
        propiedad_id: valor,
        monto_mensual: sugerencia,
        ...(previo.requiere_deposito ? { deposito_monto: sugerencia } : {}),
      }));
      setMontoSugerido(sugerencia !== '');
      setDepositoSugerido(sugerencia !== '' && formulario.requiere_deposito);
      setErrores((previo) => {
        if (!previo.propiedad_id && !previo.monto_mensual && !previo.deposito_monto) return previo;
        const copia = { ...previo };
        delete copia.propiedad_id;
        delete copia.monto_mensual;
        delete copia.deposito_monto;
        return copia;
      });
      return;
    }
    if (campo === 'monto_mensual') {
      setMontoSugerido(false);
      setFormulario((previo) => ({
        ...previo,
        monto_mensual: valor,
        ...(depositoSugerido && previo.requiere_deposito ? { deposito_monto: valor } : {}),
      }));
    } else {
      if (campo === 'deposito_monto') setDepositoSugerido(false);
      setFormulario((previo) => ({ ...previo, [campo]: valor }));
    }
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
    setDepositoSugerido(false);
  };

  const hayCambiosCreacion =
    formulario.propiedad_id !== valoresIniciales.propiedad_id ||
    formulario.inquilino_id !== valoresIniciales.inquilino_id ||
    formulario.fecha_inicio !== valoresIniciales.fecha_inicio ||
    formulario.fecha_fin !== valoresIniciales.fecha_fin ||
    String(formulario.monto_mensual) !== valoresIniciales.monto_mensual ||
    String(formulario.dia_pago) !== valoresIniciales.dia_pago ||
    String(formulario.porcentaje_mora_diaria) !== valoresIniciales.porcentaje_mora_diaria ||
    formulario.requiere_deposito !== valoresIniciales.requiere_deposito ||
    String(formulario.deposito_monto) !== valoresIniciales.deposito_monto;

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
        deposito_monto: formulario.requiere_deposito ? formulario.deposito_monto : null,
      });
      cerrarFormulario();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al crear contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar el contrato. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const abrirRescision = (contrato) => {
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
      solicitarRecarga();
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
    const tieneDepositoEnCustodia =
      contrato.deposito_monto !== null &&
      contrato.deposito_monto !== undefined &&
      !ESTADOS_DEPOSITO_TERMINALES.has(contrato.deposito_estado);
    setContratoARenovar(contrato);
    setFormRenovacion({
      fecha_inicio: '',
      fecha_fin: '',
      monto_mensual: contrato.monto_mensual ?? '',
      dia_pago: String(contrato.dia_pago ?? 10),
      porcentaje_mora_diaria: String(contrato.porcentaje_mora_diaria ?? 0),
      transferir_deposito: tieneDepositoEnCustodia && contrato.deposito_estado === 'PAGADO',
      deposito_monto: '',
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

  const actualizarCampoRenovacion = (campo, valorCrudo) => {
    let valor = valorCrudo;
    if (campo === 'monto_mensual' || campo === 'deposito_monto') valor = filtrarMontoPositivo(valorCrudo);
    if (campo === 'porcentaje_mora_diaria') valor = filtrarPorcentaje(valorCrudo);
    if (campo === 'dia_pago') valor = filtrarDiaPago(valorCrudo);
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
      requiere_deposito: false,
      ...formRenovacion,
    });
    delete fallos.propiedad_id;
    delete fallos.inquilino_id;
    const dep = String(formRenovacion.deposito_monto ?? '').trim();
    if (!formRenovacion.transferir_deposito && dep !== '' && (Number.isNaN(Number(dep)) || Number(dep) <= 0)) {
      fallos.deposito_monto = 'El monto del depósito debe ser mayor a 0.';
    }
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
        transferir_deposito: Boolean(formRenovacion.transferir_deposito),
        ...(!formRenovacion.transferir_deposito && dep !== '' ? { deposito_monto: dep } : {}),
      });
      cerrarRenovacion();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al renovar contrato:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorRenovacion(mensajeBackend || 'No se pudo renovar el contrato. Intentá de nuevo.');
    } finally {
      setGuardandoRenovacion(false);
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
      solicitarRecarga();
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
  const expensasContrato = (contrato) => expensasDeContrato(contrato, propiedadPorId);

  const lineaExpensasContrato = (contrato) => {
    const expensas = expensasContrato(contrato);
    if (!(expensas > 0)) return null;
    const total = (Number(contrato.monto_mensual) || 0) + expensas;
    return (
      <p className="m-0 mt-0.5 text-xs font-medium text-slate-400">
        + {formatCurrency(expensas)} expensas{' '}
        <span className="font-bold text-emerald-400">(Total: {formatCurrency(total)})</span>
      </p>
    );
  };

  const lineaProximoAjuste = (contrato) => {
    if (contrato.ajuste_pendiente && contrato.fecha_ajuste_pendiente) {
      const periodos = Number(contrato.periodos_ajuste_pendientes) || 0;
      return (
        <p className="m-0 inline-flex items-center gap-1 text-xs font-medium text-rose-300">
          <TriangleExclamationPoint size={13} aria-hidden="true" /> Ajuste IPC pendiente desde {formatearFecha(contrato.fecha_ajuste_pendiente)}
          {periodos > 1 ? ` (${periodos} ciclos sin aplicar)` : ''}
        </p>
      );
    }
    if (!contrato.fecha_proximo_ajuste) return null;
    return (
      <p className="m-0 text-xs font-normal text-amber-300/90">
        Próx. ajuste IPC: {formatearFecha(contrato.fecha_proximo_ajuste)}
      </p>
    );
  };

  const insigniaDeposito = (contrato) => {
    if (contrato.deposito_monto === null || contrato.deposito_monto === undefined) {
      return <span className="text-xs text-slate-400">Sin depósito</span>;
    }
    if (contrato.deposito_estado === 'PAGADO') return <BadgeEstado tono="verde" texto="Cobrado" />;
    if (contrato.deposito_estado === 'DEVUELTO') return <BadgeEstado tono="gris" texto="Devuelto" />;
    if (contrato.deposito_estado === 'RETENIDO') return <BadgeEstado tono="rojo" texto="Retenido" />;
    if (contrato.deposito_estado === 'LIQUIDADO_PARCIAL') {
      return <BadgeEstado tono="ambar" texto="Liquidado parcial" />;
    }
    if (contrato.deposito_estado === 'TRANSFERIDO') {
      return <BadgeEstado tono="azul" texto="Transferido" />;
    }
    return <BadgeEstado tono="ambar" texto="Pendiente" pulsante />;
  };

  const requiereLiquidacionDeposito = (contrato) =>
    (contrato.estado === 'finalizado' || contrato.estado === 'rescindido') &&
    contrato.deposito_monto !== null &&
    contrato.deposito_monto !== undefined &&
    contrato.deposito_estado === 'PAGADO';

  const abrirLiquidacionDeposito = (contrato) => {
    setLiquidacionDeposito({ contrato });
    setErrorLiquidacion(null);
  };

  const cerrarLiquidacionDeposito = () => {
    if (liquidandoDeposito) return;
    setLiquidacionDeposito(null);
    setErrorLiquidacion(null);
  };

  const confirmarLiquidacionDeposito = async (payload) => {
    if (!liquidacionDeposito?.contrato || liquidandoDeposito) return;
    const contrato = liquidacionDeposito.contrato;
    const destino = payload?.deposito_estado ?? payload;
    try {
      setLiquidandoDeposito(true);
      setErrorLiquidacion(null);
      await actualizarDeposito(contrato.id, payload);
      setLiquidacionDeposito(null);
      solicitarRecarga();
      const etiquetas = {
        DEVUELTO: ['Depósito devuelto', 'devuelto'],
        RETENIDO: ['Depósito retenido', 'retenido'],
        LIQUIDADO_PARCIAL: ['Liquidación parcial registrada', 'liquidado parcialmente'],
      };
      const [titulo, desc] = etiquetas[destino] ?? ['Depósito actualizado', 'liquidado'];
      setAlerta({
        titulo,
        mensaje: `El depósito del contrato #${contrato.numero ?? contrato.id} se registró como ${desc}.`,
        variante: 'exito',
      });
    } catch (err) {
      setErrorLiquidacion(err.response?.data?.error || 'No se pudo liquidar el depósito.');
    } finally {
      setLiquidandoDeposito(false);
    }
  };

  const abrirAdjunto = (contrato) => {
    setAdjuntoContrato(contrato);
    setArchivoAdjunto(null);
    setErrorAdjunto(null);
    setSubiendoAdjunto(false);
  };

  const cerrarAdjunto = () => {
    if (subiendoAdjunto) return;
    setAdjuntoContrato(null);
    setArchivoAdjunto(null);
    setErrorAdjunto(null);
  };

  const elegirArchivoAdjunto = (evento) => {
    const elegido = evento.target.files?.[0] || null;
    setErrorAdjunto(null);
    if (!elegido) {
      setArchivoAdjunto(null);
      return;
    }
    const extension = `.${String(elegido.name.split('.').pop() || '').toLowerCase()}`;
    if (!EXTENSIONES_ADJUNTO.includes(extension)) {
      setArchivoAdjunto(null);
      setErrorAdjunto('Extensión no permitida. Permitidas: .pdf, .png, .jpg, .jpeg, .webp.');
      return;
    }
    if (elegido.size <= 0) {
      setArchivoAdjunto(null);
      setErrorAdjunto('El archivo está vacío.');
      return;
    }
    if (elegido.size > TAMANO_MAXIMO_ADJUNTO) {
      setArchivoAdjunto(null);
      setErrorAdjunto('El archivo supera el tamaño máximo de 10 MB.');
      return;
    }
    setArchivoAdjunto(elegido);
  };

  const guardarAdjunto = async (evento) => {
    evento.preventDefault();
    if (!adjuntoContrato || !archivoAdjunto || subiendoAdjunto) return;
    const contratoId = adjuntoContrato.id;
    try {
      setSubiendoAdjunto(true);
      setErrorAdjunto(null);
      await subirAdjuntoContrato(contratoId, archivoAdjunto);
      setAdjuntoContrato(null);
      setArchivoAdjunto(null);
      solicitarRecarga();
      setAlerta({
        titulo: 'Adjunto guardado',
        mensaje: `El documento del contrato #${contratoId} se guardó correctamente.`,
        variante: 'exito',
      });
    } catch (err) {
      console.error('Error al subir el adjunto:', err);
      setErrorAdjunto(err.response?.data?.error || 'No se pudo subir el archivo. Intentá de nuevo.');
    } finally {
      setSubiendoAdjunto(false);
    }
  };

  const verAdjunto = async (contrato) => {
    if (viendoAdjuntoId) return;
    try {
      setViendoAdjuntoId(contrato.id);
      const { blob, tipo } = await obtenerAdjuntoContrato(contrato.id);
      const mimeBase = String(tipo || '').split(';')[0].trim().toLowerCase();
      const MIMES_VISUALIZABLES = new Set([
        'application/pdf',
        'image/jpeg',
        'image/png',
        'image/webp',
      ]);
      if (MIMES_VISUALIZABLES.has(mimeBase)) {
        const url = URL.createObjectURL(new Blob([blob], { type: mimeBase }));
        window.open(url, '_blank', 'noopener,noreferrer');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        // Cualquier otro MIME se descarga en vez de abrirse como documento activo.
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = `contrato-${contrato.numero ?? contrato.id}-adjunto`;
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      console.error('Error al abrir el adjunto:', err);
      setAlerta({
        titulo: 'No se pudo abrir el adjunto',
        mensaje: 'No se pudo abrir el documento. Intentá de nuevo.',
      });
    } finally {
      setViendoAdjuntoId(null);
    }
  };

  const lineaHistorial = (contrato) => {
    if (pestanaContratos !== 'historial') return null;
    const clase = 'mt-1 text-xs text-slate-400';
    if (contrato.estado === 'rescindido') {
      return (
        <>
          <p className={clase}>Rescindido: {formatearFecha(contrato.fecha_rescision ?? contrato.fecha_fin)}</p>
          <p className={clase}>Motivo: {String(contrato.motivo_rescision ?? '').trim() || '—'}</p>
        </>
      );
    }
    return <p className={clase}>Fin: {formatearFecha(contrato.fecha_fin)}</p>;
  };

  const tipoPropiedad = (contrato) => propiedadPorId[contrato.propiedad_id]?.tipo ?? null;

  const contratosEnPestana = useMemo(
    () => contratos.filter((contrato) => (
      pestanaContratos === 'historial' ? !esContratoVigente(contrato) : esContratoVigente(contrato)
    )),
    [contratos, pestanaContratos],
  );

  const { conteoVigentes, conteoHistorial } = useMemo(() => {
    let vigentes = 0;
    for (const contrato of contratos) {
      if (esContratoVigente(contrato)) vigentes += 1;
    }
    return { conteoVigentes: vigentes, conteoHistorial: contratos.length - vigentes };
  }, [contratos]);

  const contratosFiltrados = useMemo(() => {
    const texto = busquedaContratoDiferida.trim().toLowerCase().replace(/^#/, '');
    if (!texto) return contratosEnPestana;
    return contratosEnPestana.filter((contrato) => {
      const inquilino = inquilinoPorId[contrato.inquilino_id];
      const propiedad = propiedadPorId[contrato.propiedad_id];
      const campos = [
        inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '',
        inquilino?.dni,
        propiedad?.direccion,
        propiedad ? formatearDireccionCompleta(propiedad) : '',
        String(contrato.id),
      ];
      return campos.some((campo) => String(campo ?? '').toLowerCase().includes(texto));
    });
  }, [contratosEnPestana, inquilinoPorId, propiedadPorId, busquedaContratoDiferida]);

  const paginacionContratos = usePaginacion(contratosFiltrados, { porPagina: 10 });
  const filtrosContratosActivos = busquedaContrato.trim() !== '' || pestanaContratos !== 'vigentes';

  const limpiarFiltrosContratos = () => {
    setBusquedaContrato('');
    setPestanaContratos('vigentes');
    paginacionContratos.resetear();
  };

  const clasePestanaContrato = (activa, variante) => {
    const base = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 motion-safe:active:scale-[0.98]';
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

  const accionesContrato = (contrato) => {
    const deshabilitado = accionandoId === contrato.id;
    const etiquetaAdjunto = contrato.archivo_adjunto ? 'Reemplazar documento' : 'Adjuntar contrato';
    if (contrato.estado !== 'activo') {
      const etiqueta = contrato.estado === 'finalizado' ? 'Completado' : 'Rescindido';
      const puedeLiquidar =
        contrato.deposito_monto !== null &&
        contrato.deposito_monto !== undefined &&
        !ESTADOS_DEPOSITO_TERMINALES.has(contrato.deposito_estado);
      return (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">{etiqueta}</span>
          <ActionMenu
            etiquetaAria={`Abrir menú de acciones del contrato ${contrato.id}`}
            acciones={[
              {
                label: 'Ver contrato digitalizado',
                icon: <FileText size={16} />,
                onClick: () => verAdjunto(contrato),
                hidden: !contrato.archivo_adjunto,
                disabled: viendoAdjuntoId === contrato.id,
              },
              {
                label: etiquetaAdjunto,
                icon: <Paperclip size={16} />,
                onClick: () => abrirAdjunto(contrato),
                disabled: deshabilitado,
              },
              {
                label: 'Liquidar depósito',
                icon: <Scale size={16} />,
                onClick: () => abrirLiquidacionDeposito(contrato),
                hidden: !puedeLiquidar,
              },
              {
                label: 'Eliminar contrato sin pagos',
                icon: <Trash size={16} />,
                onClick: () => setContratoAEliminar(contrato),
                variant: 'danger',
                hidden: !isAdmin,
                disabled: deshabilitado,
              },
            ]}
          />
        </div>
      );
    }
    return (
      <ActionMenu
        etiquetaAria={`Abrir menú de acciones del contrato ${contrato.id}`}
        acciones={[
          {
            label: 'Renovar',
            icon: <RefreshCw size={16} />,
            onClick: () => abrirRenovacion(contrato),
            disabled: deshabilitado,
          },
          {
            label: 'Ajuste IPC',
            icon: <TrendingUp size={16} />,
            onClick: () => setAjusteContratoManual(contrato),
            disabled: deshabilitado,
          },
          {
            label: 'Ver contrato digitalizado',
            icon: <FileText size={16} />,
            onClick: () => verAdjunto(contrato),
            hidden: !contrato.archivo_adjunto,
            disabled: viendoAdjuntoId === contrato.id,
          },
          {
            label: etiquetaAdjunto,
            icon: <Paperclip size={16} />,
            onClick: () => abrirAdjunto(contrato),
            disabled: deshabilitado,
          },
          {
            label: 'Rescindir',
            icon: <CircleX size={16} />,
            onClick: () => abrirRescision(contrato),
            variant: 'danger',
            disabled: deshabilitado,
          },
        ]}
      />
    );
  };

  const notificarVencimientos = async () => {
    setProcesandoVencimientos(true);
    setAvisoVencimientos(null);
    try {
      const metricas = await procesarVencimientosContratos();
      const encontrados = Number(metricas?.encontrados) || 0;
      const enviados = Number(metricas?.enviados) || 0;
      const erroresM = Number(metricas?.errores) || 0;
      const ids = Array.isArray(metricas?.notificados)
        ? metricas.notificados.filter((id) => Number.isFinite(Number(id)))
        : [];
      if (encontrados === 0) {
        setAvisoVencimientos({ tipo: 'info', mensaje: 'No hay contratos pendientes de notificación en los próximos 30 días.' });
      } else {
        const detalleIds = enviados > 0 && ids.length > 0 ? ` (contratos ${ids.map((id) => `#${id}`).join(', ')})` : '';
        setAvisoVencimientos({
          tipo: erroresM > 0 ? 'advertencia' : 'exito',
          mensaje: `Se notificó a ${enviados} de ${encontrados} inquilino(s) con contratos próximos a vencer${erroresM > 0 ? ` (${erroresM} con error)` : ''}${detalleIds}.`,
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
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Contratos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={notificarVencimientos}
            disabled={procesandoVencimientos}
            title="Enviar avisos de vencimiento a contratos próximos a finalizar"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-wait disabled:opacity-50 motion-safe:active:scale-[0.98]"
          >
            <Bell size={16} aria-hidden="true" />
            {procesandoVencimientos ? 'Verificando...' : 'Notificar Vencimientos'}
          </button>
          <button
            type="button"
            onClick={() => (mostrarFormulario ? solicitarCerrarCreacion() : setMostrarFormulario(true))}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 motion-safe:active:scale-[0.98]"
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
        <FormularioContrato
          formulario={formulario}
          errores={errores}
          errorFormulario={errorFormulario}
          guardando={guardando}
          propiedadesDisponibles={propiedadesDisponibles}
          inquilinosActivos={inquilinosActivos}
          montoSugerido={montoSugerido}
          depositoSugerido={depositoSugerido}
          equivalenciaMora={equivalenciaMensualMora(formulario.porcentaje_mora_diaria)}
          onCambiarCampo={actualizarCampo}
          onEnviar={manejarEnvio}
        />
      )}

      <div className="mt-5">
        {cargando && (
          <div role="status" aria-busy="true" className="space-y-3">
            <span className="sr-only">Cargando contratos…</span>
            <div className="h-10 w-full animate-pulse rounded-xl bg-slate-800/60 md:w-80" />
            <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-4 border-b border-slate-800/70 px-4 py-3.5 last:border-b-0">
                  <div className="h-4 w-16 animate-pulse rounded bg-slate-800" />
                  <div className="h-4 flex-1 animate-pulse rounded bg-slate-800/80" />
                  <div className="hidden h-4 w-40 animate-pulse rounded bg-slate-800/70 sm:block" />
                  <div className="h-4 w-24 animate-pulse rounded bg-slate-800/70" />
                </div>
              ))}
            </div>
          </div>
        )}

        {!cargando && error && (
          <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{error}</p>
        )}

        {!cargando && !error && contratos.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-8 text-center shadow-lg backdrop-blur-md">
            <span className="rounded-full border border-slate-700/60 bg-slate-800/40 p-3 text-slate-400">
              <FileText size={22} aria-hidden="true" />
            </span>
            <p className="text-base font-semibold text-slate-100">Todavía no hay contratos</p>
            <p className="max-w-sm text-sm text-slate-400">
              Creá el primer contrato para vincular una propiedad con su inquilino y empezar a registrar cobros.
            </p>
            <button
              type="button"
              onClick={() => setMostrarFormulario(true)}
              className="mt-2 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all duration-150 hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 motion-safe:active:scale-[0.98]"
            >
              <CirclePlus size={18} aria-hidden="true" /> Nuevo Contrato
            </button>
          </div>
        )}

        {!cargando && !error && contratos.length > 0 && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <div role="tablist" aria-label="Filtrar contratos por vigencia" className="inline-flex gap-1 rounded-xl border border-slate-800 bg-slate-950/60 p-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaContratos === 'vigentes'}
                  onClick={() => { setPestanaContratos('vigentes'); paginacionContratos.resetear(); }}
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
                  onClick={() => { setPestanaContratos('historial'); paginacionContratos.resetear(); }}
                  className={clasePestanaContrato(pestanaContratos === 'historial', 'historial')}
                >
                  <RotateCcwClock size={16} />
                  Historial
                  <span className={claseContadorPestana(pestanaContratos === 'historial', 'historial')}>{conteoHistorial}</span>
                </button>
              </div>
              <div className="relative min-w-52 flex-1">
                <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="text"
                  value={busquedaContrato}
                  onChange={(e) => { setBusquedaContrato(e.target.value); paginacionContratos.resetear(); }}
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
              <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-8 text-center">
                <span className="rounded-full border border-slate-700/60 bg-slate-800/40 p-3 text-slate-400">
                  <RotateCcwClock size={20} aria-hidden="true" />
                </span>
                <p className="text-sm font-medium text-slate-200">
                  {pestanaContratos === 'historial' ? 'Sin contratos en el historial' : 'Sin contratos vigentes'}
                </p>
                <p className="max-w-sm text-xs text-slate-400">
                  {pestanaContratos === 'historial'
                    ? 'Acá aparecen los contratos vencidos, finalizados o rescindidos.'
                    : 'Los contratos activos con vigencia en curso se listan en esta pestaña.'}
                </p>
              </div>
            ) : (
              <>
                <p className="mb-3 text-sm text-slate-400">
                  Mostrando {contratosFiltrados.length} de {contratosEnPestana.length} contratos
                  {pestanaContratos === 'historial' ? ' en historial' : ' vigentes'}
                </p>

                {contratosFiltrados.length === 0 ? (
                  <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-8 text-center">
                    <span className="rounded-full border border-slate-700/60 bg-slate-800/40 p-3 text-slate-400">
                      <Search size={20} aria-hidden="true" />
                    </span>
                    <p className="text-sm font-medium text-slate-200">Sin resultados</p>
                    <p className="max-w-sm text-xs text-slate-400">
                      {busquedaContratoDiferida.trim()
                        ? `Ningún contrato coincide con «${busquedaContratoDiferida.trim()}» en esta pestaña.`
                        : 'No hay contratos que coincidan con los filtros aplicados.'}
                    </p>
                    <button
                      type="button"
                      onClick={limpiarFiltrosContratos}
                      className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 motion-safe:active:scale-[0.98]"
                    >
                      <X size={14} aria-hidden="true" /> Limpiar filtros
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      role="region"
                      aria-label="Listado de contratos"
                      tabIndex={0}
                      className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
                    >
                      <table className="w-full divide-y divide-slate-800/40 text-sm">
                        <thead className="bg-slate-950/40">
                          <tr className="divide-x divide-slate-700/40">
                            <th scope="col" className="w-24 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400"># Contrato</th>
                            <th scope="col" className="min-w-[220px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Inmueble</th>
                            <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Inquilino</th>
                            <th scope="col" className="w-52 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Vigencia</th>
                            <th scope="col" className="w-36 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Canon mensual</th>
                            <th scope="col" className="w-40 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Depósito</th>
                            <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Estado</th>
                            <th scope="col" className="w-52 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginacionContratos.itemsPagina.map((contrato) => (
                            <tr key={contrato.id} className="border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30">
                              <td className="whitespace-nowrap px-4 py-3 font-bold text-slate-100">#{contrato.numero ?? contrato.id}</td>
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
                              <td className="whitespace-nowrap px-4 py-3 pr-6 text-right font-bold tabular-nums text-slate-100">
                                <p className="m-0">{formatCurrency(contrato.monto_mensual)}</p>
                                {lineaExpensasContrato(contrato)}
                                <p className="text-xs font-normal text-slate-400">
                                  Día {contrato.dia_pago ?? 10} · Mora {contrato.porcentaje_mora_diaria ?? 0}%/día
                                </p>
                                {lineaProximoAjuste(contrato)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-center">
                                {contrato.deposito_monto !== null && contrato.deposito_monto !== undefined && (
                                  <p className="font-bold tabular-nums text-slate-100">{formatCurrency(contrato.deposito_monto)}</p>
                                )}
                                <span className="mt-1 inline-block">{insigniaDeposito(contrato)}</span>
                                {contrato.deposito_estado === 'LIQUIDADO_PARCIAL' && (
                                  <p className="mt-1 text-[11px] text-slate-400">
                                    Dev. {formatCurrency(contrato.deposito_monto_devuelto ?? 0)} · Ret. {formatCurrency(contrato.deposito_monto_retenido ?? 0)}
                                  </p>
                                )}
                                {requiereLiquidacionDeposito(contrato) && (
                                  <span className="mt-1 block">
                                    <BadgeEstado tono="ambar" texto="Depósito pendiente" pulsante />
                                    <span className="mt-1 block">
                                      <button
                                        type="button"
                                        onClick={() => abrirLiquidacionDeposito(contrato)}
                                        title="Liquidar el depósito en garantía"
                                        aria-label={`Liquidar depósito del contrato ${contrato.numero ?? contrato.id}`}
                                        className="inline-flex items-center gap-1 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-xs font-medium text-amber-300 transition-all hover:bg-amber-900/40"
                                      >
                                        <Scale size={14} /> Liquidar
                                      </button>
                                    </span>
                                  </span>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-center">
                                {insigniaContrato(contrato)}
                                {lineaHistorial(contrato)}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 pr-6">
                                <div className="flex justify-end">{accionesContrato(contrato)}</div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="space-y-2 md:hidden">
                      {paginacionContratos.itemsPagina.map((contrato) => (
                        <div key={contrato.id} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-100">Contrato #{contrato.numero ?? contrato.id}</p>
                              <p className="text-sm font-semibold text-slate-200">{direccionPropiedad(contrato)}</p>
                              <p className="text-xs text-slate-400">
                                {nombreInquilino(contrato)} · DNI {dniInquilino(contrato)}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              {insigniaContrato(contrato)}
                              {lineaHistorial(contrato)}
                            </div>
                          </div>
                          <div className="mt-2 flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-slate-400">
                                {formatearFecha(contrato.fecha_inicio)} al {formatearFecha(contrato.fecha_fin)}
                              </p>
                              <p className="font-bold tabular-nums text-slate-100">{formatCurrency(contrato.monto_mensual)}</p>
                              {lineaExpensasContrato(contrato)}
                              <p className="text-xs text-slate-400">
                                Día {contrato.dia_pago ?? 10} · Mora {contrato.porcentaje_mora_diaria ?? 0}%/día
                              </p>
                              {lineaProximoAjuste(contrato)}
                              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                                Depósito {contrato.deposito_monto !== null && contrato.deposito_monto !== undefined ? formatCurrency(contrato.deposito_monto) : '—'}
                                {insigniaDeposito(contrato)}
                                {requiereLiquidacionDeposito(contrato) && (
                                  <>
                                    <BadgeEstado tono="ambar" texto="Depósito pendiente" pulsante />
                                    <button
                                      type="button"
                                      onClick={() => abrirLiquidacionDeposito(contrato)}
                                      aria-label={`Liquidar depósito del contrato ${contrato.id}`}
                                      className="inline-flex items-center gap-1 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 motion-safe:active:scale-[0.97]"
                                    >
                                      <Scale size={14} aria-hidden="true" /> Liquidar
                                    </button>
                                  </>
                                )}
                              </p>
                            </div>
                            {accionesContrato(contrato)}
                          </div>
                        </div>
                      ))}
                    </div>

                    <Paginacion
                      pagina={paginacionContratos.pagina}
                      totalPaginas={paginacionContratos.totalPaginas}
                      onCambiar={paginacionContratos.irA}
                      onAnterior={paginacionContratos.anterior}
                      onSiguiente={paginacionContratos.siguiente}
                      etiqueta="contratos"
                    />
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>

      <ModalRenovarContrato
        contrato={contratoARenovar}
        direccion={contratoARenovar ? direccionPropiedad(contratoARenovar) : ''}
        inquilino={contratoARenovar ? nombreInquilino(contratoARenovar) : ''}
        formRenovacion={formRenovacion}
        erroresRenovacion={erroresRenovacion}
        errorRenovacion={errorRenovacion}
        guardandoRenovacion={guardandoRenovacion}
        equivalenciaMora={equivalenciaMensualMora(formRenovacion.porcentaje_mora_diaria)}
        puedeTransferirDeposito={Boolean(
          contratoARenovar?.deposito_monto &&
          !ESTADOS_DEPOSITO_TERMINALES.has(contratoARenovar?.deposito_estado),
        )}
        onCambiarCampo={actualizarCampoRenovacion}
        onEnviar={manejarRenovacion}
        onCerrar={cerrarRenovacion}
      />

      <ModalRescindirContrato
        contrato={rescisionPendiente}
        formRescision={formRescision}
        errorRescision={errorRescision}
        guardandoRescision={guardandoRescision}
        onCambiarCampo={actualizarCampoRescision}
        onConfirmar={confirmarRescision}
        onCerrar={cerrarRescision}
      />

      <ModalAdjuntoContrato
        contrato={adjuntoContrato}
        nombreInquilino={adjuntoContrato ? nombreInquilino(adjuntoContrato) : ''}
        direccionPropiedad={adjuntoContrato ? direccionPropiedad(adjuntoContrato) : ''}
        archivoAdjunto={archivoAdjunto}
        subiendoAdjunto={subiendoAdjunto}
        errorAdjunto={errorAdjunto}
        onElegirArchivo={elegirArchivoAdjunto}
        onGuardar={guardarAdjunto}
        onCerrar={cerrarAdjunto}
      />

      <ModalLiquidarDeposito
        contrato={liquidacionDeposito?.contrato}
        nombreInquilino={liquidacionDeposito?.contrato ? nombreInquilino(liquidacionDeposito.contrato) : ''}
        direccionPropiedad={liquidacionDeposito?.contrato ? direccionPropiedad(liquidacionDeposito.contrato) : ''}
        liquidando={liquidandoDeposito}
        errorLiquidacion={errorLiquidacion}
        onConfirmar={confirmarLiquidacionDeposito}
        onCerrar={cerrarLiquidacionDeposito}
      />

      <ModalAjusteIpc
        contrato={ajusteContrato}
        nombreInquilino={ajusteContrato ? nombreInquilino(ajusteContrato) : ''}
        direccionPropiedad={ajusteContrato ? direccionPropiedad(ajusteContrato) : ''}
        onAplicado={(contratoId, nuevoCanon) => {
          cerrarModalAjuste();
          solicitarRecarga();
          setAlerta({
            titulo: 'Ajuste trimestral aplicado',
            mensaje: `El canon del contrato #${contratoId} se actualizó a ${formatCurrency(nuevoCanon)}. Las expensas no sufrieron modificaciones.`,
            variante: 'exito',
          });
        }}
        onCerrar={cerrarModalAjuste}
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
        variante={alerta?.variante}
        onClose={() => setAlerta(null)}
      />
    </div>
  );
}
