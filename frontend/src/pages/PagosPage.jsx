import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, RotateCcwClock, Search, X } from 'lucide-react';
import { getContratos, getDeposito, getEstadoSaldo } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { anularPago, createPago, getCobrosPendientes, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import ModalComprobante from '../components/ModalComprobante.jsx';
import ModalEditarPago from '../components/ModalEditarPago.jsx';
import ModalRecordatorioPago from '../components/ModalRecordatorioPago.jsx';
import TablaCobrosPendientes from '../components/TablaCobrosPendientes.jsx';
import TablaPagos from '../components/TablaPagos.jsx';
import FormularioRegistroPago from '../components/pagos/FormularioRegistroPago.jsx';
import ModalAnularPago from '../components/pagos/ModalAnularPago.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import {
  PATRON_PERIODO,
  calcularEstadoPagos,
  conceptoLegible,
  esDeposito,
  esPeriodoSaldado,
  expensasDeContrato,
  fechaHoy,
  filtrarMontoPositivo,
  filtrarPagosPorTexto,
  periodoLegible,
  periodoMesCorriente,
  validarPago,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const valoresIniciales = () => ({
  contrato_id: '',
  concepto: 'ALQUILER',
  monto: '',
  fecha_pago: fechaHoy(),
  medio_pago: '',
  periodo: '',
  monto_auto: true,
});

function estaEnMoraCobro(item) {
  if (!item) return false;
  return (Number(item?.dias_retraso) || 0) > 0 || (Number(item?.interes_mora_estimado) || 0) > 0;
}

export default function PagosPage() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const ubicacion = useLocation();
  const [pagos, setPagos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [pulsoScrollCobro, setPulsoScrollCobro] = useState(0);
  const referenciaFormulario = useRef(null);
  const temporizadorSaldo = useRef(null);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [errores, setErrores] = useState({});
  const [estadoSaldo, setEstadoSaldo] = useState(null);
  const [cargandoSaldo, setCargandoSaldo] = useState(false);
  const [estadoDeposito, setEstadoDeposito] = useState(null);
  const [cargandoDeposito, setCargandoDeposito] = useState(false);
  const [busquedaPago, setBusquedaPago] = useState('');
  const [filtroEstadoPago, setFiltroEstadoPago] = useState('todos');
  const busquedaPagoDiferida = useDebounce(busquedaPago, 250);
  const [periodoActual] = useState(periodoMesCorriente);
  const [vista, setVista] = useState('pendientes');
  const [pendientes, setPendientes] = useState([]);
  const [cargandoPendientes, setCargandoPendientes] = useState(true);
  const [errorPendientes, setErrorPendientes] = useState(null);
  const [busquedaPendiente, setBusquedaPendiente] = useState('');
  const [filtroEstadoCobro, setFiltroEstadoCobro] = useState('todos');
  const busquedaPendienteDiferida = useDebounce(busquedaPendiente, 250);
  const [recordatorio, setRecordatorio] = useState(null);
  const [avisoCobro, setAvisoCobro] = useState(() => ubicacion.state?.avisoCobro ?? null);
  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [pagoAEliminar, setPagoAEliminar] = useState(null);
  const [descartePendiente, setDescartePendiente] = useState(false);
  const [comprobante, setComprobante] = useState(null);

  const saldoAbortRef = useRef(null);
  const depositoAbortRef = useRef(null);

  const obtenerDatosMes = useCallback(
    (signal) =>
      Promise.all([
        getPagos({ periodo: periodoActual }, { signal }),
        getContratos({}, { signal }),
        getInquilinos({}, { signal }),
        getPropiedades({}, { signal }),
        getCobrosPendientes({ periodo: periodoActual }, { signal }),
      ]),
    [periodoActual],
  );

  const cargarDatos = useCallback(async ({ signal } = {}) => {
    try {
      const [datosPagos, datosContratos, datosInquilinos, datosPropiedades, datosCobros] =
        await obtenerDatosMes(signal);
      if (signal?.aborted) return;
      setPagos(Array.isArray(datosPagos) ? datosPagos : []);
      setContratos(Array.isArray(datosContratos) ? datosContratos : []);
      setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
      setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
      setPendientes(Array.isArray(datosCobros?.pendientes) ? datosCobros.pendientes : []);
      setError(null);
      setErrorPendientes(null);
    } catch (err) {
      if (err?.code === 'ERR_CANCELED' || signal?.aborted) return;
      console.error('Error al traer pagos:', err);
      setError('No se pudieron cargar los cobros del mes. Verificá tu conexión e intentá nuevamente.');
      setErrorPendientes('No se pudieron cargar los cobros pendientes del mes.');
    } finally {
      if (!signal?.aborted) {
        setCargando(false);
        setCargandoPendientes(false);
      }
    }
  }, [obtenerDatosMes]);

  useEffect(() => {
    const controlador = new AbortController();
    obtenerDatosMes(controlador.signal)
      .then(([datosPagos, datosContratos, datosInquilinos, datosPropiedades, datosCobros]) => {
        if (controlador.signal.aborted) return;
        setPagos(Array.isArray(datosPagos) ? datosPagos : []);
        setContratos(Array.isArray(datosContratos) ? datosContratos : []);
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
        setPendientes(Array.isArray(datosCobros?.pendientes) ? datosCobros.pendientes : []);
        setError(null);
        setErrorPendientes(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED' || controlador.signal.aborted) return;
        console.error('Error al traer pagos:', err);
        setError('No se pudieron cargar los cobros del mes. Verificá tu conexión e intentá nuevamente.');
        setErrorPendientes('No se pudieron cargar los cobros pendientes del mes.');
      })
      .finally(() => {
        if (!controlador.signal.aborted) {
          setCargando(false);
          setCargandoPendientes(false);
        }
      });
    return () => controlador.abort();
  }, [obtenerDatosMes]);

  useEffect(() => () => {
    saldoAbortRef.current?.abort();
    depositoAbortRef.current?.abort();
  }, []);

  const consultarSaldo = useCallback((contratoId, periodo, fecha) => {
    saldoAbortRef.current?.abort();
    const per = String(periodo ?? '').trim();
    const dia = String(fecha ?? '').trim();
    if (!contratoId || !PATRON_PERIODO.test(per)) {
      setEstadoSaldo(null);
      setCargandoSaldo(false);
      return;
    }
    const controlador = new AbortController();
    saldoAbortRef.current = controlador;
    const clave = `${contratoId}|${per}|${dia}`;
    setCargandoSaldo(true);
    getEstadoSaldo(contratoId, per, dia || undefined, { signal: controlador.signal })
      .then((datos) => {
        if (controlador.signal.aborted) return;
        setEstadoSaldo({ ...datos, _clave: clave, _fecha: dia || fechaHoy() });
        const capital = datos.saldo_capital_pendiente ?? datos.saldo_restante;
        const mora = Number(datos.mora_calculada ?? datos.interes_estimado ?? 0) || 0;
        const totalSugerido = datos.total_a_pagar ?? datos.total_estimado ?? (Number(capital) + mora);
        if (Number(capital) > 0) {
          const sugerido = String(totalSugerido);
          setFormulario((previo) => {
            if (`${previo.contrato_id}|${String(previo.periodo ?? '').trim()}|${String(previo.fecha_pago ?? '').trim()}` !== clave) return previo;
            if (!previo.monto_auto) return previo;
            return String(previo.monto ?? '') === sugerido ? previo : { ...previo, monto: sugerido };
          });
        }
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED' || controlador.signal.aborted) return;
        setEstadoSaldo(null);
      })
      .finally(() => {
        if (!controlador.signal.aborted) {
          setCargandoSaldo(false);
        }
      });
  }, []);

  const claveSaldoFormulario = `${formulario.contrato_id}|${String(formulario.periodo ?? '').trim()}|${String(formulario.fecha_pago ?? '').trim()}`;
  const saldoVisible = estadoSaldo && estadoSaldo._clave === claveSaldoFormulario ? estadoSaldo : null;
  const contratosActivos = (contratos ?? []).filter((c) => c?.estado === 'activo');
  const esDepositoFormulario = formulario.concepto === 'DEPOSITO';
  const contratosConDepositoPendiente = contratosActivos.filter(
    (c) => c?.deposito_monto !== null && c?.deposito_monto !== undefined
      && ((c?.deposito_estado) ?? 'PENDIENTE') === 'PENDIENTE',
  );

  const consultarDeposito = useCallback((contratoId) => {
    depositoAbortRef.current?.abort();
    if (!contratoId) {
      setEstadoDeposito(null);
      setCargandoDeposito(false);
      return;
    }
    const controlador = new AbortController();
    depositoAbortRef.current = controlador;
    setCargandoDeposito(true);
    getDeposito(contratoId, { signal: controlador.signal })
      .then((datos) => {
        if (controlador.signal.aborted) return;
        setEstadoDeposito(datos);
        const saldo = datos.saldo_pendiente;
        if (Number(saldo) > 0) {
          setFormulario((previo) => {
            if (String(previo.contrato_id) !== String(contratoId) || previo.concepto !== 'DEPOSITO') return previo;
            const actual = String(previo.monto ?? '');
            if (actual !== '' && Number(actual) !== Number(datos.deposito_monto)) return previo;
            const sugerido = String(saldo);
            return actual === sugerido ? previo : { ...previo, monto: sugerido };
          });
        }
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED' || controlador.signal.aborted) return;
        setEstadoDeposito(null);
      })
      .finally(() => {
        if (!controlador.signal.aborted) {
          setCargandoDeposito(false);
        }
      });
  }, []);

  const desglose = saldoVisible ? {
    canon: saldoVisible.monto_original ?? saldoVisible.canon_pactado,
    pagado: saldoVisible.total_pagado ?? saldoVisible.total_abonado,
    capital: saldoVisible.saldo_capital_pendiente ?? saldoVisible.saldo_restante,
    mora: saldoVisible.mora_calculada ?? saldoVisible.interes_estimado,
    total: saldoVisible.total_a_pagar ?? saldoVisible.total_estimado,
    montoCanon: saldoVisible.monto_canon ?? null,
    montoExpensas: saldoVisible.monto_expensas ?? null,
    canonMensual: saldoVisible.canon_mensual ?? null,
    expensasMensuales: saldoVisible.expensas_mensuales ?? null,
    esProporcional: Boolean(saldoVisible.es_proporcional),
    diasMes: saldoVisible.dias_mes ?? null,
    diasOcupados: saldoVisible.dias_ocupados ?? null,
  } : null;
  const expensasDesglose = desglose && Number(desglose.montoExpensas) > 0 ? {
    canon: Number(desglose.montoCanon) || 0,
    expensas: Number(desglose.montoExpensas) || 0,
  } : null;

  const contratoPorId = useMemo(
    () => Object.fromEntries(contratos.filter(Boolean).map((c) => [c.id, c])),
    [contratos],
  );
  const inquilinoPorId = useMemo(
    () => Object.fromEntries(inquilinos.filter(Boolean).map((i) => [i.id, i])),
    [inquilinos],
  );
  const propiedadPorId = useMemo(
    () => Object.fromEntries(propiedades.filter(Boolean).map((p) => [p.id, p])),
    [propiedades],
  );
  const mapas = useMemo(
    () => ({ contratoPorId, inquilinoPorId, propiedadPorId }),
    [contratoPorId, inquilinoPorId, propiedadPorId],
  );

  const contratoSeleccionado = formulario.contrato_id ? contratoPorId[formulario.contrato_id] : null;
  const expensasContratoSeleccionado = !esDepositoFormulario && contratoSeleccionado
    ? expensasDeContrato(contratoSeleccionado, propiedadPorId)
    : 0;

  const estadoPagoPorId = useMemo(
    () => calcularEstadoPagos(pagos, contratos, propiedades),
    [pagos, contratos, propiedades],
  );

  const pagosFiltrados = useMemo(() => {
    const porTexto = filtrarPagosPorTexto(pagos, busquedaPagoDiferida, mapas, false);
    if (filtroEstadoPago === 'todos') return porTexto;
    return porTexto.filter((pago) => {
      if (!pago || esDeposito(pago)) return false;
      const saldado = esPeriodoSaldado(estadoPagoPorId, pago.id);
      return filtroEstadoPago === 'total' ? saldado : !saldado;
    });
  }, [pagos, busquedaPagoDiferida, mapas, filtroEstadoPago, estadoPagoPorId]);

  const paginacionPagos = usePaginacion(pagosFiltrados, { porPagina: 10 });
  const filtrosPagosActivos = busquedaPago.trim() !== '' || filtroEstadoPago !== 'todos';

  const limpiarFiltrosPagos = () => {
    setBusquedaPago('');
    setFiltroEstadoPago('todos');
    paginacionPagos.resetear();
  };

  const pendientesFiltrados = useMemo(() => {
    const termino = busquedaPendienteDiferida.trim().toLowerCase();
    return (pendientes ?? []).filter((item) => {
      if (!item) return false;
      const cumpleTexto = !termino || [item?.inquilino_nombre, item?.inquilino_telefono, item?.propiedad_direccion, String(item?.contrato_id ?? ''), conceptoLegible(item?.concepto)]
        .some((campo) => String(campo ?? '').toLowerCase().includes(termino));
      if (filtroEstadoCobro === 'al_dia') return cumpleTexto && !estaEnMoraCobro(item);
      if (filtroEstadoCobro === 'en_mora') return cumpleTexto && estaEnMoraCobro(item);
      return cumpleTexto;
    });
  }, [pendientes, busquedaPendienteDiferida, filtroEstadoCobro]);

  const paginacionPendientes = usePaginacion(pendientesFiltrados, { porPagina: 10 });
  const conteoMoraCobros = useMemo(() => {
    const listaSegura = (pendientes ?? []).filter(Boolean);
    const enMora = listaSegura.filter(estaEnMoraCobro).length;
    return { enMora, alDia: listaSegura.length - enMora };
  }, [pendientes]);

  const filtrosCobroActivos = busquedaPendiente.trim() !== '' || filtroEstadoCobro !== 'todos';
  const limpiarFiltrosCobros = () => {
    setBusquedaPendiente('');
    setFiltroEstadoCobro('todos');
    paginacionPendientes.resetear();
  };

  const manejarCambioCampo = useCallback((campo, valorCrudo) => {
    const valor = campo === 'monto' ? filtrarMontoPositivo(valorCrudo) : valorCrudo;
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
    const conceptoVigente = campo === 'concepto' ? valor : formulario.concepto;
    const esDepositoVigente = conceptoVigente === 'DEPOSITO';
    setFormulario((previo) => {
      if (campo === 'monto') {
        return { ...previo, monto: valor, monto_auto: valor === '' };
      }
      if (campo === 'contrato_id' && (previo.monto === '' || previo.monto == null)) {
        if (esDepositoVigente) return { ...previo, [campo]: valor };
        const contrato = contratoPorId[valor];
        const montoSugerido = contrato?.monto_mensual ?? '';
        return {
          ...previo,
          [campo]: valor,
          monto: montoSugerido === '' ? '' : String(montoSugerido),
          monto_auto: true,
        };
      }
      if (campo === 'concepto' && valor === 'DEPOSITO') {
        return { ...previo, [campo]: valor, periodo: '' };
      }
      return { ...previo, [campo]: valor };
    });
    if (campo === 'concepto') {
      setEstadoSaldo(null);
      setCargandoSaldo(false);
      setEstadoDeposito(null);
      setCargandoDeposito(false);
      const contratoVigente = formulario.contrato_id;
      if (valor === 'DEPOSITO') {
        if (contratoVigente) consultarDeposito(contratoVigente);
      } else if (contratoVigente && String(formulario.periodo ?? '').trim() !== '') {
        consultarSaldo(contratoVigente, formulario.periodo, formulario.fecha_pago);
      }
      return;
    }
    if (esDepositoVigente) {
      if (campo === 'contrato_id') consultarDeposito(valor);
      return;
    }
    if (campo === 'contrato_id' || campo === 'periodo') {
      consultarSaldo(
        campo === 'contrato_id' ? valor : formulario.contrato_id,
        campo === 'periodo' ? valor : formulario.periodo,
        formulario.fecha_pago,
      );
    }
    if (campo === 'fecha_pago') {
      if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
      if (esDepositoVigente) return;
      const contratoVigente = formulario.contrato_id;
      const periodoVigente = formulario.periodo;
      temporizadorSaldo.current = setTimeout(() => {
        consultarSaldo(contratoVigente, periodoVigente, valor);
      }, 400);
    }
  }, [formulario.concepto, formulario.contrato_id, formulario.periodo, formulario.fecha_pago, contratoPorId, consultarDeposito, consultarSaldo]);

  const cerrarFormulario = () => {
    if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
    setMostrarFormulario(false);
    setFormulario(valoresIniciales());
    setErrorFormulario(null);
    setErrores({});
    setEstadoSaldo(null);
    setCargandoSaldo(false);
    setEstadoDeposito(null);
    setCargandoDeposito(false);
  };

  const hayCambiosCreacion =
    formulario.contrato_id !== '' ||
    formulario.concepto !== 'ALQUILER' ||
    String(formulario.monto) !== '' ||
    String(formulario.periodo ?? '').trim() !== '' ||
    formulario.medio_pago !== '';

  const solicitarCerrarCreacion = () => {
    if (!hayCambiosCreacion) cerrarFormulario();
    else setDescartePendiente(true);
  };

  const iniciarCobro = useCallback((item) => {
    if (!item || item.contrato_id === null || item.contrato_id === undefined) return;
    const esDepositoFila = esDeposito(item);
    const fechaCobro = fechaHoy();
    const periodoCobro = esDepositoFila ? '' : (String(item.periodo ?? periodoActual).trim() || periodoActual);
    setFormulario({
      contrato_id: String(item.contrato_id),
      concepto: esDepositoFila ? 'DEPOSITO' : 'ALQUILER',
      monto: String(
        esDepositoFila
          ? (item.saldo_pendiente ?? '')
          : (item.monto_total_sugerido ?? item.total_estimado ?? item.saldo_pendiente ?? ''),
      ),
      fecha_pago: fechaCobro,
      medio_pago: '',
      periodo: periodoCobro,
      monto_auto: true,
    });
    setErrores({});
    setErrorFormulario(null);
    setEstadoSaldo(null);
    setEstadoDeposito(null);
    if (esDepositoFila) consultarDeposito(item.contrato_id);
    else consultarSaldo(item.contrato_id, periodoCobro, fechaCobro);
    setMostrarFormulario(true);
    setPulsoScrollCobro((n) => n + 1);
  }, [consultarDeposito, consultarSaldo, periodoActual]);

  useEffect(() => {
    if (mostrarFormulario) {
      referenciaFormulario.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [mostrarFormulario, pulsoScrollCobro]);

  useEffect(() => () => {
    if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
  }, []);

  const abrirRecordatorio = useCallback((item) => {
    if (!item?.contrato_id) return;
    setAvisoCobro(null);
    setRecordatorio(item);
  }, []);

  const alCorreoEnviado = (mensaje) => {
    setAvisoCobro({ tipo: 'exito', mensaje });
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);
    const fallos = validarPago(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

    const esGarantia = formulario.concepto === 'DEPOSITO';
    if (!esGarantia && desglose && Number(desglose.total) > 0
      && Number(formulario.monto) > Number(desglose.total) + 0.005) {
      setErrores((previo) => ({
        ...previo,
        monto: `El total no puede superar el total exigible (${formatCurrency(desglose.total)}).`,
      }));
      return;
    }

    try {
      setGuardando(true);
      const nuevoPago = await createPago({
        contrato_id: Number(formulario.contrato_id),
        concepto: formulario.concepto,
        ...(esGarantia
          ? { monto: formulario.monto }
          : {
              monto_total: formulario.monto,
              periodo: String(formulario.periodo ?? '').trim(),
            }),
        fecha_pago: formulario.fecha_pago,
        medio_pago: formulario.medio_pago,
      });
      const contratoCobrado = contratoPorId[formulario.contrato_id];
      const inquilinoCobrado = contratoCobrado ? inquilinoPorId[contratoCobrado.inquilino_id] : null;
      const propiedadCobrada = contratoCobrado ? propiedadPorId[contratoCobrado.propiedad_id] : null;
      cerrarFormulario();
      setCargando(true);
      setCargandoPendientes(true);
      await cargarDatos();
      if (nuevoPago?.id) {
        setComprobante({
          pago: nuevoPago,
          contrato: contratoCobrado ?? null,
          inquilino: inquilinoCobrado ?? null,
          propiedad: propiedadCobrada ?? null,
        });
      }
    } catch (err) {
      console.error('Error al registrar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo registrar el pago. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const confirmarAnulacion = async (motivo) => {
    if (!pagoAEliminar) return;
    try {
      setEliminandoId(pagoAEliminar.id);
      await anularPago(pagoAEliminar.id, motivo);
      setPagoAEliminar(null);
      setCargando(true);
      setCargandoPendientes(true);
      await cargarDatos();
    } catch (err) {
      console.error('Error al anular pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setPagoAEliminar(null);
      setAlerta({
        titulo: 'No se puede anular el pago',
        mensaje: mensajeBackend || 'No se pudo anular el pago. Intentá de nuevo.',
      });
    } finally {
      setEliminandoId(null);
    }
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">Gestión de Cobranzas - {periodoLegible(periodoActual)}</h1>
          <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <CalendarDays size={14} />
            Bandeja operativa del mes corriente · {periodoLegible(periodoActual)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/pagos/historial')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
          >
            <RotateCcwClock size={16} />
            Ver historial de pagos
          </button>
        </div>
      </div>

      {mostrarFormulario && (
        <FormularioRegistroPago
          referenciaFormulario={referenciaFormulario}
          formulario={formulario}
          errores={errores}
          errorFormulario={errorFormulario}
          guardando={guardando}
          esDepositoFormulario={esDepositoFormulario}
          contratosActivos={contratosActivos}
          contratosConDepositoPendiente={contratosConDepositoPendiente}
          inquilinoPorId={inquilinoPorId}
          propiedadPorId={propiedadPorId}
          expensasContratoSeleccionado={expensasContratoSeleccionado}
          cargandoDeposito={cargandoDeposito}
          estadoDeposito={estadoDeposito}
          cargandoSaldo={cargandoSaldo}
          saldoVisible={saldoVisible}
          desglose={desglose}
          expensasDesglose={expensasDesglose}
          onCambiarCampo={manejarCambioCampo}
          onEnviar={manejarEnvio}
          onCancelar={solicitarCerrarCreacion}
        />
      )}

      <div className="mt-5">
        <div role="tablist" aria-label="Bandeja de cobranzas del mes" className="mb-4 inline-flex rounded-xl border border-slate-800 bg-slate-950/60 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={vista === 'pendientes'}
            onClick={() => setVista('pendientes')}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-all ${vista === 'pendientes' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'}`}
          >
            Pendientes de Cobro ({pendientes.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={vista === 'cobrados'}
            onClick={() => setVista('cobrados')}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-all ${vista === 'cobrados' ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'}`}
          >
            Cobrados del Mes ({pagos.length})
          </button>
        </div>

        {vista === 'pendientes' && (
          <>
            {cargandoPendientes && (
              <SkeletonTabla filas={6} columnas={7} etiqueta="Cargando cobros pendientes…" />
            )}
            {!cargandoPendientes && errorPendientes && (
              <p role="alert" className="text-sm text-rose-400">{errorPendientes}</p>
            )}
            {!cargandoPendientes && !errorPendientes && (
              <>
                {avisoCobro && (
                  <div
                    role={avisoCobro.tipo === 'error' ? 'alert' : 'status'}
                    className={`mb-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${
                      avisoCobro.tipo === 'error'
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    }`}
                  >
                    <span>{avisoCobro.mensaje}</span>
                    <button
                      type="button"
                      onClick={() => setAvisoCobro(null)}
                      aria-label="Descartar aviso"
                      className="rounded p-1 text-slate-400 transition-colors hover:bg-white/10"
                    >
                      <X size={16} />
                    </button>
                  </div>
                )}
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <div className="relative min-w-52 flex-1">
                    <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={busquedaPendiente}
                      onChange={(e) => { setBusquedaPendiente(e.target.value); paginacionPendientes.resetear(); }}
                      placeholder="Buscar por inquilino, teléfono, dirección o concepto..."
                      aria-label="Buscar cobros pendientes"
                      className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
                    />
                  </div>
                  <div role="group" aria-label="Filtrar por estado de mora" className="inline-flex rounded-xl border border-slate-800 bg-slate-950/60 p-1">
                    {[
                      { valor: 'todos', etiqueta: 'Todos' },
                      { valor: 'al_dia', etiqueta: 'Al día', punto: 'bg-emerald-500' },
                      { valor: 'en_mora', etiqueta: 'En mora', punto: 'bg-rose-500' },
                    ].map((opcion) => (
                      <button
                        key={opcion.valor}
                        type="button"
                        aria-pressed={filtroEstadoCobro === opcion.valor}
                        onClick={() => { setFiltroEstadoCobro(opcion.valor); paginacionPendientes.resetear(); }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${filtroEstadoCobro === opcion.valor ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'}`}
                      >
                        {opcion.punto && <span aria-hidden="true" className={`h-2 w-2 rounded-full ${opcion.punto}`} />}
                        {opcion.etiqueta}
                        {opcion.valor === 'al_dia' && <span className="tabular-nums opacity-80">({conteoMoraCobros.alDia})</span>}
                        {opcion.valor === 'en_mora' && <span className="tabular-nums opacity-80">({conteoMoraCobros.enMora})</span>}
                      </button>
                    ))}
                  </div>
                  {filtrosCobroActivos && (
                    <button
                      type="button"
                      onClick={limpiarFiltrosCobros}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
                    >
                      <X size={16} /> Limpiar filtros
                    </button>
                  )}
                </div>

                <p className="mb-3 text-sm text-slate-400">
                  {pendientesFiltrados.length} cobro(s) pendiente(s) en {periodoLegible(periodoActual)}
                </p>

                {pendientesFiltrados.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 text-center shadow-lg backdrop-blur-md">
                    <p className="text-sm text-slate-300">
                      {!filtrosCobroActivos
                        ? `Sin saldos pendientes en ${periodoLegible(periodoActual)}. Todos los contratos activos están al día.`
                        : filtroEstadoCobro === 'en_mora' && busquedaPendiente.trim() === ''
                          ? 'No hay cobros en mora para el período seleccionado.'
                          : filtroEstadoCobro === 'al_dia' && busquedaPendiente.trim() === ''
                            ? 'No hay cobros al día para el período seleccionado.'
                            : 'No se encontraron cobros con los filtros aplicados.'}
                    </p>
                    {filtrosCobroActivos && (
                      <button
                        type="button"
                        onClick={limpiarFiltrosCobros}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
                      >
                        Restablecer filtros
                      </button>
                    )}
                  </div>
                ) : (
                  <TablaCobrosPendientes
                    lista={paginacionPendientes.itemsPagina}
                    onCobrar={iniciarCobro}
                    onRecordatorio={abrirRecordatorio}
                  />
                )}

                <Paginacion
                  pagina={paginacionPendientes.pagina}
                  totalPaginas={paginacionPendientes.totalPaginas}
                  onCambiar={paginacionPendientes.irA}
                  onAnterior={paginacionPendientes.anterior}
                  onSiguiente={paginacionPendientes.siguiente}
                  etiqueta="cobros pendientes"
                />

                {recordatorio && (
                  <ModalRecordatorioPago
                    item={recordatorio}
                    periodo={periodoActual}
                    onClose={() => setRecordatorio(null)}
                    onCorreoEnviado={alCorreoEnviado}
                  />
                )}
              </>
            )}
          </>
        )}

        {vista === 'cobrados' && (
          <>
            {cargando && (
              <SkeletonTabla filas={6} columnas={9} etiqueta="Cargando pagos…" />
            )}
            {!cargando && error && (
              <p role="alert" className="text-sm text-rose-400">{error}</p>
            )}
            {!cargando && !error && (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <div className="relative min-w-52 flex-1">
                    <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="text"
                      value={busquedaPago}
                      onChange={(e) => { setBusquedaPago(e.target.value); paginacionPagos.resetear(); }}
                      placeholder="Buscar por inquilino, DNI, dirección o #recibo..."
                      aria-label="Buscar pagos"
                      className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
                    />
                  </div>
                  <select
                    value={filtroEstadoPago}
                    onChange={(e) => { setFiltroEstadoPago(e.target.value); paginacionPagos.resetear(); }}
                    aria-label="Filtrar por estado financiero"
                    className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
                  >
                    <option value="todos">Todos los estados</option>
                    <option value="total">Cancelación total</option>
                    <option value="cuenta">Pago a cuenta (con deuda)</option>
                  </select>
                  {filtrosPagosActivos && (
                    <button
                      type="button"
                      onClick={limpiarFiltrosPagos}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
                    >
                      <X size={16} /> Limpiar filtros
                    </button>
                  )}
                </div>

                <p className="mb-3 text-sm text-slate-400">
                  Mostrando {pagosFiltrados.length} de {pagos.length} recibos de {periodoLegible(periodoActual)}
                </p>

                {pagosFiltrados.length === 0 ? (
                  <p>{filtrosPagosActivos ? 'No se encontraron pagos con los filtros aplicados.' : `No hay recibos emitidos en ${periodoLegible(periodoActual)}.`}</p>
                ) : (
                  <TablaPagos
                    lista={paginacionPagos.itemsPagina}
                    contratoPorId={contratoPorId}
                    inquilinoPorId={inquilinoPorId}
                    propiedadPorId={propiedadPorId}
                    estadoPagoPorId={estadoPagoPorId}
                    isAdmin={isAdmin}
                    eliminandoId={eliminandoId}
                    onComprobante={setComprobante}
                    onEditar={setPagoEnEdicion}
                    onEliminar={setPagoAEliminar}
                  />
                )}

                <Paginacion
                  pagina={paginacionPagos.pagina}
                  totalPaginas={paginacionPagos.totalPaginas}
                  onCambiar={paginacionPagos.irA}
                  onAnterior={paginacionPagos.anterior}
                  onSiguiente={paginacionPagos.siguiente}
                  etiqueta="recibos"
                />
              </>
            )}
          </>
        )}
      </div>

      {comprobante && (
        <ModalComprobante
          pago={comprobante.pago}
          contrato={comprobante.contrato}
          inquilino={comprobante.inquilino}
          propiedad={comprobante.propiedad}
          onClose={() => setComprobante(null)}
        />
      )}

      {pagoEnEdicion && (
        <ModalEditarPago
          pago={pagoEnEdicion}
          onClose={() => setPagoEnEdicion(null)}
          onGuardado={() => {
            setPagoEnEdicion(null);
            setCargando(true);
            setCargandoPendientes(true);
            cargarDatos();
          }}
        />
      )}

      <ModalAnularPago
        pago={pagoAEliminar}
        anulando={pagoAEliminar ? eliminandoId === pagoAEliminar.id : false}
        onConfirmar={confirmarAnulacion}
        onCerrar={() => { if (!eliminandoId) setPagoAEliminar(null); }}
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
