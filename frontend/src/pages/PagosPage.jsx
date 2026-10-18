import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CalendarDays, Calculator, History, Search, X } from 'lucide-react';
import { getContratos, getDeposito, getEstadoSaldo } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { createPago, deletePago, getCobrosPendientes, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import ModalComprobante from '../components/ModalComprobante.jsx';
import ModalEditarPago from '../components/ModalEditarPago.jsx';
import ModalRecordatorioPago from '../components/ModalRecordatorioPago.jsx';
import TablaCobrosPendientes from '../components/TablaCobrosPendientes.jsx';
import TablaPagos from '../components/TablaPagos.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import {
  PATRON_PERIODO,
  calcularEstadoPagos,
  claseCampoPago,
  conceptoLegible,
  esDeposito,
  esPeriodoSaldado,
  etiquetaContrato,
  expensasDeContrato,
  fechaHoy,
  filtrarMontoPositivo,
  filtrarPagosPorTexto,
  formatearFecha,
  periodoLegible,
  periodoMesCorriente,
  validarPago,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

const valoresIniciales = {
  contrato_id: '',
  concepto: 'ALQUILER',
  monto: '',
  fecha_pago: fechaHoy(),
  medio_pago: '',
  periodo: '',
};

// Clasificación por mora con los campos reales del backend: en mora si
// hay días de retraso o recargo estimado; en caso contrario, al día.
// Función a nivel módulo (hoisting): disponible antes de cualquier hook
// del componente y sin riesgo de TDZ. Tolera filas incompletas.
function estaEnMoraCobro(item) {
  if (!item) return false;
  return ((Number(item?.dias_retraso) || 0) > 0 || (Number(item?.interes_mora_estimado) || 0) > 0);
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
  // Pulso de scroll: se incrementa en cada "Cobrar" para llevar el
  // formulario a la vista incluso si ya estaba abierto (sin transición
  // false→true el efecto por mostrarFormulario solo no se redispara).
  const [pulsoScrollCobro, setPulsoScrollCobro] = useState(0);
  // El formulario vive al tope de la vista y el scroll real ocurre en el
  // <main> del Layout (window no scrollea): esta ref lo lleva a la vista.
  const referenciaFormulario = useRef(null);
  // Debounce de la recotización por fecha: evita una petición por cada
  // pulsación en el input date al recalcular mora/días al instante.
  const temporizadorSaldo = useRef(null);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [errores, setErrores] = useState({});
  // Opt-in del recargo por mora: el monto precarga siempre el capital base;
  // el interés lo calcula y suma el backend solo si el operador lo tilda.
  const [incluirMora, setIncluirMora] = useState(false);
  const [estadoSaldo, setEstadoSaldo] = useState(null);
  const [cargandoSaldo, setCargandoSaldo] = useState(false);
  // Garantía seleccionada: saldo del depósito del contrato elegido cuando
  // el concepto es DEPOSITO (sin RF05: no hay período ni mora).
  const [estadoDeposito, setEstadoDeposito] = useState(null);
  const [cargandoDeposito, setCargandoDeposito] = useState(false);
  const [busquedaPago, setBusquedaPago] = useState('');
  const [filtroEstadoPago, setFiltroEstadoPago] = useState('todos');
  // Textos diferidos: los filtros en memoria no se recalculan por pulsación.
  const busquedaPagoDiferida = useDebounce(busquedaPago, 250);
  // Vista operativa del mes en curso (filtrado en el servidor).
  const [periodoActual] = useState(periodoMesCorriente);
  // Bandeja de cobranzas: pendientes (proactivos) vs cobrados (recibos emitidos).
  const [vista, setVista] = useState('pendientes');
  const [pendientes, setPendientes] = useState([]);
  const [cargandoPendientes, setCargandoPendientes] = useState(true);
  const [errorPendientes, setErrorPendientes] = useState(null);
  const [busquedaPendiente, setBusquedaPendiente] = useState('');
  const [filtroEstadoCobro, setFiltroEstadoCobro] = useState('todos');
  const busquedaPendienteDiferida = useDebounce(busquedaPendiente, 250);
  // Recordatorio seleccionado: abre el modal con correo + enlace MP.
  const [recordatorio, setRecordatorio] = useState(null);
  // Aviso perezoso: el retorno de OAuth (MpCallbackPage) navega aquí con
  // el resultado en el estado de navegación (sin efecto con setState).
  const [avisoCobro, setAvisoCobro] = useState(() => ubicacion.state?.avisoCobro ?? null);

  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [pagoAEliminar, setPagoAEliminar] = useState(null);
  const [descartePendiente, setDescartePendiente] = useState(false);
  const [comprobante, setComprobante] = useState(null);

  const cargarDatos = async () => {
    try {
      setCargando(true);
      setCargandoPendientes(true);
      setError(null);
      setErrorPendientes(null);
      const [datosPagos, datosContratos, datosInquilinos, datosPropiedades, datosCobros] = await Promise.all([
        getPagos({ periodo: periodoActual }),
        getContratos(),
        getInquilinos(),
        getPropiedades(),
        getCobrosPendientes({ periodo: periodoActual }),
      ]);
      setPagos(Array.isArray(datosPagos) ? datosPagos : []);
      setContratos(Array.isArray(datosContratos) ? datosContratos : []);
      setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
      setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
      const listaPendientes = Array.isArray(datosCobros?.pendientes) ? datosCobros.pendientes : [];
      setPendientes(listaPendientes);
    } catch (err) {
      console.error('Error al traer pagos:', err);
      setError('No se pudieron cargar los pagos. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
      setErrorPendientes('No se pudieron cargar los cobros pendientes del mes.');
    } finally {
      setCargando(false);
      setCargandoPendientes(false);
    }
  };

  useEffect(() => {
    cargarDatos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // RF05: al elegir contrato + período válido, traer canon/abonado/saldo
  // y sugerir el capital restante como monto (sin pisar lo que el usuario editó).
  // `fecha` (YYYY-MM-DD) recotiza mora/días a ese día; viaja en la clave para
  // que cada respuesta solo se aplique si el formulario sigue pidiendo la
  // misma combinación (anti-carreras). Sin refs: cada respuesta se etiqueta
  // con su clave y las tardías se descartan.
  // `useCallback` con deps vacías: solo usa setters de estado y helpers de
  // módulo. Necesario para que las filas memoizadas de TablaCobrosPendientes
  // no se re-rendericen por identidad de callback.
  const consultarSaldo = useCallback((contratoId, periodo, fecha) => {
    const per = String(periodo ?? '').trim();
    const dia = String(fecha ?? '').trim();
    if (!contratoId || !PATRON_PERIODO.test(per)) {
      setEstadoSaldo(null);
      setCargandoSaldo(false);
      return;
    }
    const clave = `${contratoId}|${per}|${dia}`;
    setCargandoSaldo(true);
    getEstadoSaldo(contratoId, per, dia || undefined)
      .then((datos) => {
        setEstadoSaldo({ ...datos, _clave: clave, _fecha: dia || fechaHoy() });
        const capital = datos.saldo_capital_pendiente ?? datos.saldo_restante;
        if (Number(capital) > 0) {
          setFormulario((previo) => {
            if (`${previo.contrato_id}|${String(previo.periodo ?? '').trim()}|${String(previo.fecha_pago ?? '').trim()}` !== clave) return previo;
            const actual = String(previo.monto ?? '');
            const sugerido = String(capital);
            if (actual === sugerido) return previo;
            const canon = datos.monto_original ?? datos.canon_pactado;
            if (actual !== '' && Number(actual) !== Number(canon)) return previo;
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
  }, []);

  const claveSaldoFormulario = `${formulario.contrato_id}|${String(formulario.periodo ?? '').trim()}|${String(formulario.fecha_pago ?? '').trim()}`;
  const saldoVisible = estadoSaldo && estadoSaldo._clave === claveSaldoFormulario ? estadoSaldo : null;
  // El backend solo acepta pagos en contratos activos. Se declara antes
  // de cualquier uso en el cuerpo (evita TDZ en el primer render).
  const contratosActivos = (contratos ?? []).filter((c) => c?.estado === 'activo');
  // Concepto del formulario: la garantía omite período y mora.
  const esDepositoFormulario = formulario.concepto === 'DEPOSITO';

  // Al cobrar garantía, el desplegable solo ofrece contratos activos con
  // depósito pendiente (el backend igual lo valida por seguridad).
  const contratosConDepositoPendiente = contratosActivos.filter(
    (c) => c?.deposito_monto !== null && c?.deposito_monto !== undefined
      && ((c?.deposito_estado) ?? 'PENDIENTE') === 'PENDIENTE'
  );

  // Saldo de la garantía del contrato elegido: precarga el monto con el
  // saldo pendiente de depósito (sin pisar lo que el usuario editó).
  const consultarDeposito = useCallback((contratoId) => {
    if (!contratoId) {
      setEstadoDeposito(null);
      setCargandoDeposito(false);
      return;
    }
    setCargandoDeposito(true);
    getDeposito(contratoId)
      .then((datos) => {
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
      .catch(() => {
        setEstadoDeposito(null);
      })
      .finally(() => {
        setCargandoDeposito(false);
      });
  }, []);
  // Desglose de liquidación sobre saldo insoluto (claves nuevas con
  // fallback a las históricas por si el backend no las trae). Incluye
  // canon vs expensas (proporcionales si es el mes de alta) para que el
  // operador cobre el total correcto (canon + expensas + mora).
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

  // Mapas de relaciones memoizados: son props de filas `memo` (TablaPagos /
  // TablaCobrosPendientes) y deben conservar identidad entre renders.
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
  // Expensas del contrato elegido (para anticipar el total antes de la
  // cotización RF05). El monto precargado ya incluye expensas porque el
  // backend liquida canon + expensas (+ mora si se tilda).
  const contratoSeleccionado = formulario.contrato_id ? contratoPorId[formulario.contrato_id] : null;
  const expensasContratoSeleccionado = !esDepositoFormulario && contratoSeleccionado
    ? expensasDeContrato(contratoSeleccionado, propiedadPorId)
    : 0;

  const estadoPagoPorId = useMemo(
    () => calcularEstadoPagos(pagos, contratos, propiedades),
    [pagos, contratos, propiedades]
  );

  const pagosFiltrados = useMemo(() => {
    const porTexto = filtrarPagosPorTexto(pagos, busquedaPagoDiferida, mapas, false);
    if (filtroEstadoPago === 'todos') return porTexto;
    return porTexto.filter((pago) => {
      const saldado = esPeriodoSaldado(estadoPagoPorId, pago.id);
      return filtroEstadoPago === 'total' ? saldado : !saldado;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagos, contratos, inquilinos, propiedades, busquedaPagoDiferida, filtroEstadoPago, estadoPagoPorId]);

  const paginacionPagos = usePaginacion(pagosFiltrados, { porPagina: 10 });

  const filtrosPagosActivos =
    busquedaPago.trim() !== '' || filtroEstadoPago !== 'todos';

  const limpiarFiltrosPagos = () => {
    setBusquedaPago('');
    setFiltroEstadoPago('todos');
    paginacionPagos.resetear();
  };

  // Búsqueda local sobre la bandeja de pendientes (nombre, teléfono, dirección
  // o concepto) encadenada con el filtro por estado de mora. Todo en memoria.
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

  const filtrosCobroActivos =
    busquedaPendiente.trim() !== '' || filtroEstadoCobro !== 'todos';

  const limpiarFiltrosCobros = () => {
    setBusquedaPendiente('');
    setFiltroEstadoCobro('todos');
    paginacionPendientes.resetear();
  };

  const actualizarCampo = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'monto') valor = filtrarMontoPositivo(valor);
    // Cambiar contrato/período/concepto invalida el opt-in de mora: se recotiza base.
    if (campo === 'contrato_id' || campo === 'periodo' || campo === 'concepto') setIncluirMora(false);
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
    // Concepto del formulario tras el cambio (el estado aún no se actualizó).
    const conceptoVigente = campo === 'concepto' ? valor : formulario.concepto;
    const esDepositoVigente = conceptoVigente === 'DEPOSITO';
    setFormulario((previo) => {
      // Al elegir contrato, precargar el monto con el monto mensual si aún no se editó.
      if (campo === 'contrato_id' && (previo.monto === '' || previo.monto == null)) {
        if (esDepositoVigente) return { ...previo, [campo]: valor };
        const contrato = contratoPorId[valor];
        const montoSugerido = contrato?.monto_mensual ?? '';
        return { ...previo, [campo]: valor, monto: montoSugerido === '' ? '' : String(montoSugerido) };
      }
      // Al pasar a garantía se limpia el período mensual (no aplica).
      if (campo === 'concepto' && valor === 'DEPOSITO') {
        return { ...previo, [campo]: valor, periodo: '' };
      }
      return { ...previo, [campo]: valor };
    });
    if (campo === 'concepto') {
      // Cambiar de concepto invalida ambas cotizaciones.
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
      // La garantía no usa RF05: solo se recarga su saldo al cambiar contrato.
      if (campo === 'contrato_id') consultarDeposito(valor);
      return;
    }
    if (campo === 'contrato_id' || campo === 'periodo') {
      consultarSaldo(
        campo === 'contrato_id' ? valor : formulario.contrato_id,
        campo === 'periodo' ? valor : formulario.periodo,
        formulario.fecha_pago
      );
    }
    if (campo === 'fecha_pago') {
      // La mora y los días se recotizan a la fecha elegida (?fecha=) con
      // debounce para no disparar una petición por pulsación del date.
      // La garantía no devenga mora: no se recotiza.
      if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
      if (esDepositoVigente) return;
      const contratoVigente = formulario.contrato_id;
      const periodoVigente = formulario.periodo;
      temporizadorSaldo.current = setTimeout(() => {
        consultarSaldo(contratoVigente, periodoVigente, valor);
      }, 400);
    }
  };

  const cerrarFormulario = () => {
    if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
    setMostrarFormulario(false);
    setFormulario({ ...valoresIniciales, fecha_pago: fechaHoy() });
    setErrorFormulario(null);
    setErrores({});
    setIncluirMora(false);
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

  // Acción "Cobrar": precarga contrato/concepto/saldo de la fila y abre
  // el registro. El canon usa el cálculo exacto RF05 (canon, saldo, mora
  // estimada); la garantía precarga su saldo sin período ni mora y emite
  // el recibo de depósito en garantía.
  // El scroll se resuelve en un efecto post-commit (no window.scrollTo):
  // el contenedor con scroll es el <main> del Layout.
  const iniciarCobro = useCallback((item) => {
    if (!item || item.contrato_id === null || item.contrato_id === undefined) return;
    const esDepositoFila = esDeposito(item);
    const fechaCobro = fechaHoy();
    const periodoCobro = esDepositoFila
      ? ''
      : (String(item.periodo ?? periodoActual).trim() || periodoActual);
    setFormulario({
      contrato_id: String(item.contrato_id),
      concepto: esDepositoFila ? 'DEPOSITO' : 'ALQUILER',
      monto: String(item.saldo_pendiente ?? ''),
      fecha_pago: fechaCobro,
      medio_pago: '',
      periodo: periodoCobro,
    });
    setErrores({});
    setErrorFormulario(null);
    setIncluirMora(false);
    setEstadoSaldo(null);
    setEstadoDeposito(null);
    if (esDepositoFila) consultarDeposito(item.contrato_id);
    else consultarSaldo(item.contrato_id, periodoCobro, fechaCobro);
    setMostrarFormulario(true);
    setPulsoScrollCobro((n) => n + 1);
  }, [consultarDeposito, consultarSaldo, periodoActual]);

  // Lleva el formulario a la vista en cada "Cobrar", esté o no abierto.
  // scrollIntoView atraviesa todos los ancestros con scroll (<main>).
  useEffect(() => {
    if (mostrarFormulario) {
      referenciaFormulario.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [mostrarFormulario, pulsoScrollCobro]);

  // Limpia el debounce de recotización al desmontar la vista.
  useEffect(() => () => {
    if (temporizadorSaldo.current) clearTimeout(temporizadorSaldo.current);
  }, []);

  // Acción "Recordar": abre el modal con las dos vías (correo con link
  // online si hay vinculación, o enlace directo para copiar). El envío
  // real vive en el modal; aquí solo se refleja el aviso en la bandeja.
  // Los setters se declaran como deps: el React Compiler los infiere y exige
  // que la lista manual coincida (si no, descarta la memoización del archivo).
  const abrirRecordatorio = useCallback((item) => {
    if (!item?.contrato_id) return;
    setAvisoCobro(null);
    setRecordatorio(item);
  }, [setAvisoCobro, setRecordatorio]);

  const alCorreoEnviado = (mensaje) => {
    setAvisoCobro({ tipo: 'exito', mensaje });
  };

  // Opt-in del recargo por mora: solo conmuta el flag `incluir_mora` que
  // viaja al backend. El input de monto es siempre capital (base ≤ saldo):
  // el backend calcula la mora sobre el saldo pendiente y la suma al total.
  // No se muta el monto aquí: sumarle el recargo duplicaría la mora o
  // excedería el saldo y el servidor lo rechazaría (400).
  const alternarInclusionMora = (evento) => {
    setIncluirMora(evento.target.checked);
  };

  // Atajo "Sugerir total": precarga el capital completo y activa la mora
  // para que el backend liquide exactamente el total exigible
  // (capital + mora). El total no puede ir directo al input porque el
  // backend exige base ≤ saldo (400 si se envía capital + mora juntos).
  const sugerirTotal = () => {
    if (!saldoVisible || !desglose) return;
    if (!(Number(desglose.capital) > 0)) return;
    setIncluirMora(true);
    setFormulario((previo) => ({ ...previo, monto: String(desglose.capital) }));
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);

    const fallos = validarPago(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

    try {
      setGuardando(true);
      // La garantía viaja con concepto DEPOSITO (sin período ni mora):
      // el backend la imputa al depósito y emite su recibo específico.
      const esDepositoCobro = formulario.concepto === 'DEPOSITO';
      const nuevoPago = await createPago({
        contrato_id: Number(formulario.contrato_id),
        concepto: formulario.concepto,
        monto: formulario.monto,
        fecha_pago: formulario.fecha_pago,
        medio_pago: formulario.medio_pago,
        ...(esDepositoCobro ? {} : { periodo: String(formulario.periodo ?? '').trim(), incluir_mora: incluirMora }),
      });
      const contratoCobrado = contratoPorId[formulario.contrato_id];
      const inquilinoCobrado = contratoCobrado ? inquilinoPorId[contratoCobrado.inquilino_id] : null;
      const propiedadCobrada = contratoCobrado ? propiedadPorId[contratoCobrado.propiedad_id] : null;
      cerrarFormulario();
      await cargarDatos();
      // La fila sale de pendientes (o descuenta el parcial) y se emite el recibo PDF.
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

  const confirmarEliminar = async () => {
    if (!pagoAEliminar) return;
    try {
      setEliminandoId(pagoAEliminar.id);
      await deletePago(pagoAEliminar.id);
      setPagoAEliminar(null);
      await cargarDatos();
    } catch (err) {
      console.error('Error al eliminar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setPagoAEliminar(null);
      setAlerta({
        titulo: 'No se puede eliminar el pago',
        mensaje: mensajeBackend || 'No se pudo eliminar el pago. Intentá de nuevo.',
      });
    } finally {
      setEliminandoId(null);
    }
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8" style={{ fontFamily: 'sans-serif' }}>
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
            <History size={16} />
            Ver historial de pagos
          </button>
        </div>
      </div>

      {mostrarFormulario && (
        <form
          ref={referenciaFormulario}
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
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
              {(esDepositoFormulario ? contratosConDepositoPendiente : contratosActivos).map((contrato) => (
                <option key={contrato.id} value={contrato.id}>
                  {etiquetaContrato(contrato, inquilinoPorId, propiedadPorId)}
                </option>
              ))}
            </select>
            {errores.contrato_id && <p className="text-xs text-red-500 mt-1">{errores.contrato_id}</p>}
          </label>
          <label>
            Concepto
            <select
              value={formulario.concepto}
              onChange={actualizarCampo('concepto')}
              aria-label="Concepto del cobro"
              className={claseCampoPago(false)}
            >
              <option value="ALQUILER">{conceptoLegible('ALQUILER')} (período MM/AAAA)</option>
              <option value="DEPOSITO">{conceptoLegible('DEPOSITO')}</option>
            </select>
          </label>
          {esDepositoFormulario && (
            <p role="status" className="m-0 rounded-xl border border-violet-800/60 bg-violet-950/30 px-3 py-2.5 text-sm text-violet-200">
              Concepto: Depósito en garantía
              {formulario.contrato_id !== '' && ` — Contrato #${formulario.contrato_id}`} · sin período mensual ni mora. Emite recibo de garantía en PDF.
            </p>
          )}
          {esDepositoFormulario && cargandoDeposito && (
            <p className="m-0 text-sm text-slate-400">Consultando saldo del depósito...</p>
          )}
          {esDepositoFormulario && !cargandoDeposito && estadoDeposito && (
            <section
              aria-live="polite"
              aria-label="Saldo del depósito en garantía"
              className="rounded-xl border border-slate-800/60 bg-slate-800/50 p-4 text-sm text-slate-200"
            >
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Depósito en garantía · Contrato #{estadoDeposito.contrato_id}
              </h3>
              <dl className="m-0 mt-2 space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">Pactado</dt>
                  <dd className="m-0 font-medium tabular-nums">{formatCurrency(estadoDeposito.deposito_monto ?? 0)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">Cobrado a la fecha</dt>
                  <dd className="m-0 tabular-nums">
                    {Number(estadoDeposito.total_cobrado) > 0 ? (
                      <span className="font-medium text-emerald-400">
                        −{formatCurrency(estadoDeposito.total_cobrado)}{' '}
                        <span className="text-xs font-normal text-slate-400">(Acreditado)</span>
                      </span>
                    ) : (
                      <span className="text-slate-500">Sin cobros previos</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
                  <dt className="font-semibold">Saldo pendiente</dt>
                  <dd className="m-0 font-semibold tabular-nums text-violet-300">{formatCurrency(estadoDeposito.saldo_pendiente ?? 0)}</dd>
                </div>
              </dl>
            </section>
          )}
          <label>
            Monto a imputar (capital)
            <input
              type="text"
              inputMode="decimal"
              value={formulario.monto}
              onChange={actualizarCampo('monto')}
              placeholder="Ej: 150000.00"
              aria-invalid={!!errores.monto}
              className={claseCampoPago(!!errores.monto)}
            />
            <p className="mt-1 text-xs text-slate-500">
              {esDepositoFormulario
                ? 'Monto de la garantía (editable para cobros parciales). Sin mora ni vencimiento.'
                : 'Capital del período (editable para pagos parciales). La mora se suma con el recargo de abajo.'}
            </p>
            {!esDepositoFormulario && expensasContratoSeleccionado > 0 && (
              <p className="mt-1 text-xs text-slate-400">
                Incluye {formatCurrency(expensasContratoSeleccionado)} de expensas a cargo del inquilino.
                El total precargado ya suma canon + expensas
                {desglose?.esProporcional ? ' proporcionales' : ''}.
              </p>
            )}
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
          {!esDepositoFormulario && (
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
          )}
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
          {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(saldoVisible.dias_retraso) > 0 && Number(desglose.mora) > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-800/60 bg-amber-950/30 px-3 py-2.5">
              <input
                type="checkbox"
                checked={incluirMora}
                onChange={alternarInclusionMora}
                className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
              />
              <span className="text-sm font-medium text-slate-200">
                Incluir recargo por mora
                <span className="block text-xs font-normal text-slate-400">
                  +{formatCurrency(desglose.mora)} ({saldoVisible.dias_retraso} {Number(saldoVisible.dias_retraso) === 1 ? 'día' : 'días'} · {saldoVisible.porcentaje_mora_diaria ?? 0}% diario).
                  Sin tildar, solo se cobra el capital y la mora queda bonificada.
                </span>
              </span>
            </label>
          )}
          {cargandoSaldo && (
            <p className="m-0 text-sm text-slate-400">Consultando saldo del período...</p>
          )}
          {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(desglose.capital) > 0 && (
            <section
              aria-live="polite"
              aria-label={`Liquidación del período ${periodoLegible(saldoVisible.periodo)}`}
              className="rounded-xl border border-slate-800/60 bg-slate-800/50 p-4 text-sm text-slate-200"
            >
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Liquidación · {periodoLegible(saldoVisible.periodo)}
              </h3>
              <dl className="m-0 mt-2 space-y-1.5">
                {expensasDesglose ? (
                  <>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-slate-400">
                        {desglose.esProporcional ? 'Canon proporcional' : 'Canon mensual'}
                        {desglose.esProporcional && desglose.diasOcupados && desglose.diasMes && (
                          <span className="block text-xs font-normal text-slate-500">
                            {desglose.diasOcupados}/{desglose.diasMes} días ocupados
                          </span>
                        )}
                      </dt>
                      <dd className="m-0 font-medium tabular-nums">{formatCurrency(expensasDesglose.canon)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-slate-400">
                        {desglose.esProporcional ? 'Expensas proporcionales' : 'Expensas'}
                      </dt>
                      <dd className="m-0 font-medium tabular-nums">{formatCurrency(expensasDesglose.expensas)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-slate-400">Total pactado</dt>
                      <dd className="m-0 font-medium tabular-nums">{formatCurrency(desglose.canon)}</dd>
                    </div>
                  </>
                ) : (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt className="text-slate-400">Canon pactado</dt>
                    <dd className="m-0 font-medium tabular-nums">{formatCurrency(desglose.canon)}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">Pagado a la fecha</dt>
                  <dd className="m-0 tabular-nums">
                    {Number(desglose.pagado) > 0 ? (
                      <span className="font-medium text-emerald-400">
                        −{formatCurrency(desglose.pagado)}{' '}
                        <span className="text-xs font-normal text-slate-400">(Acreditado)</span>
                      </span>
                    ) : (
                      <span className="text-slate-500">Sin pagos previos</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
                  <dt className="font-semibold">Saldo de capital
                    <span className="block text-xs font-normal text-slate-400">Base de cálculo de la mora</span>
                  </dt>
                  <dd className="m-0 font-semibold tabular-nums">{formatCurrency(desglose.capital)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">Mora por retraso</dt>
                  <dd className="m-0 tabular-nums">
                    {Number(saldoVisible.dias_retraso) > 0 && Number(desglose.mora) > 0 ? (
                      <span className="font-medium text-amber-300">
                        +{formatCurrency(desglose.mora)}{' '}
                        <span className="text-xs font-normal text-slate-400">
                          ({saldoVisible.dias_retraso} {Number(saldoVisible.dias_retraso) === 1 ? 'día' : 'días'} · {saldoVisible.porcentaje_mora_diaria ?? 0}% diario)
                        </span>
                      </span>
                    ) : saldoVisible.exento_mora_retroactiva ? (
                      <span className="font-medium text-emerald-400">
                        Sin mora{' '}
                        <span className="text-xs font-normal text-slate-400">
                          (contrato cargado este mes: corre desde el {formatearFecha(saldoVisible.mora_desde)})
                        </span>
                      </span>
                    ) : (
                      <span className="font-medium text-emerald-400">Sin mora</span>
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
                  <dt className="font-bold">Total exigible</dt>
                  <dd className="m-0 text-lg font-bold tabular-nums text-emerald-400">
                    {formatCurrency(desglose.total)}
                  </dd>
                </div>
              </dl>
              <p className="m-0 mt-2 text-xs text-slate-400">
                Vencimiento: {formatearFecha(saldoVisible.fecha_vencimiento)} · Liquidado al {formatearFecha(saldoVisible._fecha)}
              </p>
              <button
                type="button"
                onClick={sugerirTotal}
                title="Precarga el capital completo e incluye la mora"
                className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-slate-800/80"
              >
                <Calculator size={14} />
                Sugerir total
              </button>
            </section>
          )}
          {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(desglose.capital) <= 0 && (
            <p role="alert" className="m-0 text-sm text-rose-400">
              El período {saldoVisible.periodo} ya se encuentra totalmente saldado.
            </p>
          )}
          {errorFormulario && (
            <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={solicitarCerrarCreacion}
              className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="flex-1 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              {guardando ? 'Guardando...' : 'Guardar pago'}
            </button>
          </div>
        </form>
      )}

      <div className="mt-5">
        {/* Conmutador operativo: pendientes proactivos vs recibos ya cobrados. */}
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
              <SkeletonTabla
                filas={6}
                columnas={7}
                etiqueta="Cargando cobros pendientes…"
              />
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
          onGuardado={() => { setPagoEnEdicion(null); cargarDatos(); }}
        />
      )}

      <ConfirmModal
        isOpen={!!pagoAEliminar}
        title="Eliminar pago"
        message={pagoAEliminar ? `¿Eliminar el registro de pago #${pagoAEliminar.id} (${periodoLegible(pagoAEliminar.periodo)} · ${formatCurrency(pagoAEliminar.monto)})? Esta acción no se puede deshacer y alterará el saldo del período.` : ''}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={pagoAEliminar ? eliminandoId === pagoAEliminar.id : false}
        onConfirm={confirmarEliminar}
        onClose={() => { if (!eliminandoId) setPagoAEliminar(null); }}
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
