import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Banknote, Bell, DollarSign, FileText, Home, PiggyBank, PlusCircle, Scale, TrendingUp, X } from 'lucide-react';
import { getAlertas } from '../api/alertaService';
import { getContratos, getDepositosPendientes } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getCobrosPendientes, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import { formatearDireccionCobro, periodoLegible } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import ContadorAnimado from '../components/ui/ContadorAnimado.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const mesActualLocal = () => {
  const ahora = new Date();
  return `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;
};

// "2026-08-01" -> "01/08/2026" (corte a 10 chars, sin conversiones de zona horaria).
const formatearFecha = (fechaISO) => {
  if (!fechaISO) return '—';
  const [anio, mes, dia] = String(fechaISO).slice(0, 10).split('-');
  if (!anio || !mes || !dia) return String(fechaISO);
  return `${dia}/${mes}/${anio}`;
};

// Botón sutil de descarte: oculta la alerta solo durante la sesión actual
// (no se persiste en localStorage ni en backend).
const BotonDescartarAlerta = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title="Ocultar por ahora"
    aria-label="Ocultar por ahora"
    className="rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-800/70 hover:text-slate-200"
  >
    <X size={14} />
  </button>
);

// Claves unívocas por origen de alerta (coinciden con la prop `key` de cada
// fila) para poder ocultarlas de forma individual sin afectar a las demás.
const claveMora = (alerta) => `p-${alerta.contrato_id}-${alerta.periodo}`;
const claveVencimiento = (alerta) => `c-${alerta.contrato_id}`;
const claveDepositoGarantia = (alerta) => `d-${alerta.contrato_id}`;
const claveAjusteIpc = (alerta) => `ipc-${alerta.contrato_id}`;
// Ítem agregado de depósitos en custodia pendientes de liquidación.
const CLAVE_CUSTODIA = 'custodia';

export default function DashboardPage() {
  const navigate = useNavigate();
  const { isOperador } = useAuth();
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [pagos, setPagos] = useState([]);
  const [cobrosPendientes, setCobrosPendientes] = useState([]);
  const [alertas, setAlertas] = useState({ contratos: [], pagos: [], depositos_pendientes: [], ajustes_ipc: [], resumen: { rojas: 0 } });
  // Depósitos en custodia de contratos no activos pendientes de
  // liquidación (endpoint dedicado, best effort como las alertas).
  const [depositos, setDepositos] = useState({ pendientes: [], cantidad: 0, total_en_custodia: 0 });
  // Alertas ocultadas manualmente durante esta sesión. Es estado local sin
  // persistencia: al recargar la vista vuelven a mostrarse completas.
  const [alertasDescartadas, setAlertasDescartadas] = useState(new Set());
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const mesActual = useMemo(() => mesActualLocal(), []);

  useEffect(() => {
    const cargar = async () => {
      try {
        setCargando(true);
        setError(null);
        const [datosPropiedades, datosInquilinos, datosContratos, datosPagos, datosCobros] = await Promise.all([
          getPropiedades(),
          getInquilinos(),
          getContratos(),
          getPagos(),
          getCobrosPendientes({ periodo: mesActual }),
        ]);
        setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setContratos(Array.isArray(datosContratos) ? datosContratos : []);
        setPagos(Array.isArray(datosPagos) ? datosPagos : []);
        setCobrosPendientes(Array.isArray(datosCobros?.pendientes) ? datosCobros.pendientes : []);
        try {
          const datosAlertas = await getAlertas();
          setAlertas({
            contratos: Array.isArray(datosAlertas?.contratos) ? datosAlertas.contratos : [],
            pagos: Array.isArray(datosAlertas?.pagos) ? datosAlertas.pagos : [],
            depositos_pendientes: Array.isArray(datosAlertas?.depositos_pendientes) ? datosAlertas.depositos_pendientes : [],
            ajustes_ipc: Array.isArray(datosAlertas?.ajustes_ipc) ? datosAlertas.ajustes_ipc : [],
            resumen: datosAlertas?.resumen ?? { rojas: 0 },
          });
        } catch (errAlertas) {
          console.error('Error al traer alertas:', errAlertas);
        }
        try {
          const datosDepositos = await getDepositosPendientes();
          setDepositos({
            pendientes: Array.isArray(datosDepositos?.pendientes) ? datosDepositos.pendientes : [],
            cantidad: Number(datosDepositos?.cantidad) || 0,
            total_en_custodia: Number(datosDepositos?.total_en_custodia) || 0,
          });
        } catch (errDepositos) {
          console.error('Error al traer depósitos pendientes:', errDepositos);
        }
      } catch (err) {
        console.error('Error al cargar el dashboard:', err);
        setError('No se pudo cargar el panel. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
      } finally {
        setCargando(false);
      }
    };
    cargar();
  }, [mesActual]);

  const ingresosMes = useMemo(
    () =>
      pagos
        .filter((pago) => pago.periodo === mesActual)
        .reduce((acumulado, pago) => acumulado + (Number(pago.monto) || 0), 0),
    [pagos, mesActual]
  );

  const totalPropiedades = propiedades.length;
  const alquiladas = useMemo(() => propiedades.filter((p) => p.estado === 'alquilada').length, [propiedades]);
  const disponibles = useMemo(() => propiedades.filter((p) => p.estado === 'disponible').length, [propiedades]);
  const contratosActivos = useMemo(() => contratos.filter((c) => c.estado === 'activo').length, [contratos]);

  const contratoPorId = useMemo(() => Object.fromEntries(contratos.map((c) => [c.id, c])), [contratos]);
  const inquilinoPorId = useMemo(() => Object.fromEntries(inquilinos.map((i) => [i.id, i])), [inquilinos]);
  const propiedadPorId = useMemo(() => Object.fromEntries(propiedades.map((p) => [p.id, p])), [propiedades]);

  const cobrosMes = useMemo(() => pagos.filter((pago) => pago.periodo === mesActual), [pagos, mesActual]);

  const porcentajeOcupacion = totalPropiedades === 0 ? 0 : Math.round((alquiladas / totalPropiedades) * 100);

  const vencimientosProximos = useMemo(() => {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const limite = new Date(hoy);
    limite.setDate(limite.getDate() + 30);
    const aISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hoyStr = aISO(hoy);
    const limiteStr = aISO(limite);
    return contratos
      .filter((c) => c.estado === 'activo' && c.fecha_fin >= hoyStr && c.fecha_fin <= limiteStr)
      .sort((a, b) => String(a.fecha_fin ?? '').localeCompare(String(b.fecha_fin ?? '')));
  }, [contratos]);

  // Estado financiero por pago (Total vs A cuenta) acumulado sobre TODOS los
  // pagos; parciales/pendiente agregados solo del mes actual.
  const estadoFinanciero = useMemo(() => {
    const acumulado = {};
    pagos.forEach((pago) => {
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      acumulado[clave] = (acumulado[clave] || 0) + (Number(pago.monto) || 0);
    });
    const saldadoPorId = {};
    pagos.forEach((pago) => {
      const canon = Number(contratoPorId[pago.contrato_id]?.monto_mensual) || 0;
      const total = acumulado[`${pago.contrato_id}|${pago.periodo}`] || 0;
      saldadoPorId[pago.id] = canon > 0 && total >= canon;
    });
    let parciales = 0;
    let pendiente = 0;
    const yaContados = new Set();
    pagos.forEach((pago) => {
      if (pago.periodo !== mesActual) return;
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      if (yaContados.has(clave)) return;
      yaContados.add(clave);
      const canon = Number(contratoPorId[pago.contrato_id]?.monto_mensual) || 0;
      const total = acumulado[clave] || 0;
      if (canon > 0 && total < canon) {
        parciales += 1;
        pendiente += canon - total;
      }
    });
    return { saldadoPorId, parcialesMes: parciales, pendienteMes: pendiente };
  }, [pagos, contratoPorId, mesActual]);

  const ultimosPagos = useMemo(
    () =>
      [...pagos]
        .sort((a, b) => String(b.fecha_pago ?? '').localeCompare(String(a.fecha_pago ?? '')) || (b.id ?? 0) - (a.id ?? 0))
        .slice(0, 5),
    [pagos]
  );

  const nombreLocatario = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Contrato #${pago.contrato_id}`;
  };

  const nombreInquilinoContrato = (contrato) => {
    const inquilino = inquilinoPorId[contrato.inquilino_id];
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `ID ${contrato.inquilino_id}`;
  };

  const claseInsigniaSeveridad = (severidad) => {
    const base = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
    if (severidad === 'roja') return `${base} border border-rose-800/60 bg-rose-950/60 text-rose-400`;
    return `${base} border border-amber-800/60 bg-amber-950/60 text-amber-400`;
  };

  const descripcionAlertaContrato = (alerta) =>
    alerta.dias_restantes < 0
      ? `El contrato finalizó hace ${Math.abs(alerta.dias_restantes)} días`
      : alerta.dias_restantes === 0
        ? 'El contrato finaliza hoy'
        : `El contrato finaliza en ${alerta.dias_restantes} días`;

  const descripcionAlertaPago = (alerta) =>
    alerta.dias_atraso > 0
      ? `Cobro del alquiler vencido hace ${alerta.dias_atraso} días · recargo est. ${formatCurrency(alerta.interes_estimado)}`
      : 'Próximo a vencer';

  const descripcionAlertaDeposito = (alerta) =>
    Number(alerta.total_cobrado) > 0
      ? `Depósito cobrado en parte, restan ${formatCurrency(alerta.saldo_pendiente)}`
      : 'Depósito en garantía aún no cobrado';

  const descripcionAlertaAjuste = (alerta) => {
    const canon = formatCurrency(alerta.monto_actual ?? 0);
    const proximo = formatearFecha(alerta.fecha_proximo_ajuste);
    const ciclos = Number(alerta.periodos_pendientes) || 0;
    const arrastre = ciclos > 1 ? ` (${ciclos} ciclos sin aplicar)` : '';
    if (Array.isArray(alerta.meses_faltantes) && alerta.meses_faltantes.length > 0) {
      return `En espera de índices oficiales · canon actual ${canon} · ajuste pendiente desde ${proximo}${arrastre}`;
    }
    return `Trimestre cumplido · canon actual ${canon} · listo para aplicar desde ${proximo}${arrastre}`;
  };

  // Centro de alertas: solo excepciones críticas.
  // - Mora efectiva del mes (saldo pendiente con días de atraso). Los cobros
  //   solo "próximos a vencer" se excluyen: ya tienen su agenda abajo.
  // - Fin de vigencia del contrato (requiere gestión de renovación).
  // - Depósitos en garantía de contratos activos con saldo por cobrar
  //   (un ítem por contrato, con acceso directo a la cobranza).
  // - Depósitos en custodia sin liquidar (un ítem agregado, sin ruido
  //   si no hay pendientes).
  // Cada fila puede ocultarse durante la sesión (descartarAlerta): el badge y
  // el render usan solo las listas *Visibles (el descarte no se persiste).
  const alertasMora = useMemo(
    () => (alertas.pagos ?? []).filter((alerta) => Number(alerta.dias_atraso) > 0),
    [alertas]
  );
  const alertasVencimiento = useMemo(() => {
    const vistos = new Set();
    return (alertas.contratos ?? []).filter((alerta) => {
      if (vistos.has(alerta.contrato_id)) return false;
      vistos.add(alerta.contrato_id);
      return true;
    });
  }, [alertas]);
  const depositosPendientesCobro = useMemo(() => alertas.depositos_pendientes ?? [], [alertas]);
  const alertasAjusteIpc = useMemo(() => alertas.ajustes_ipc ?? [], [alertas]);

  const alertasMoraVisibles = useMemo(
    () => alertasMora.filter((alerta) => !alertasDescartadas.has(claveMora(alerta))),
    [alertasMora, alertasDescartadas]
  );
  const alertasVencimientoVisibles = useMemo(
    () => alertasVencimiento.filter((alerta) => !alertasDescartadas.has(claveVencimiento(alerta))),
    [alertasVencimiento, alertasDescartadas]
  );
  const depositosPendientesCobroVisibles = useMemo(
    () => depositosPendientesCobro.filter((alerta) => !alertasDescartadas.has(claveDepositoGarantia(alerta))),
    [depositosPendientesCobro, alertasDescartadas]
  );
  const alertasAjusteIpcVisibles = useMemo(
    () => alertasAjusteIpc.filter((alerta) => !alertasDescartadas.has(claveAjusteIpc(alerta))),
    [alertasAjusteIpc, alertasDescartadas]
  );
  const custodiaVisible = depositos.cantidad > 0 && !alertasDescartadas.has(CLAVE_CUSTODIA);

  // El badge descuenta lo descartado: refleja solo lo efectivamente visible.
  const totalAlertas =
    alertasMoraVisibles.length +
    alertasVencimientoVisibles.length +
    depositosPendientesCobroVisibles.length +
    alertasAjusteIpcVisibles.length +
    (custodiaVisible ? 1 : 0);

  const descartarAlerta = (clave) => {
    setAlertasDescartadas((previas) => {
      if (previas.has(clave)) return previas;
      const siguientes = new Set(previas);
      siguientes.add(clave);
      return siguientes;
    });
  };

  // Texto agregado del ítem de depósitos (singular/plural + total en
  // custodia solo para ADMIN; el operador ve la tarea sin el agregado).
  const textoAlertaDepositos = depositos.cantidad === 1
    ? '1 depósito en garantía pendiente de liquidación'
    : `${depositos.cantidad} depósitos en garantía pendientes de liquidación`;

  // Agenda operativa de cobros habituales: pendientes del mes aún no
  // vencidos, ordenados por fecha de vencimiento (top 5). Los cobros en
  // mora viven en el Centro de alertas, no aquí.
  const proximosCobros = useMemo(() => {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    return cobrosPendientes
      .filter((cobro) => Number(cobro.dias_retraso) === 0 && cobro.fecha_vencimiento)
      .map((cobro) => {
        const [anio, mes, dia] = String(cobro.fecha_vencimiento).split('-').map(Number);
        const venc = new Date(anio || 0, (mes || 1) - 1, dia || 1);
        venc.setHours(0, 0, 0, 0);
        return { ...cobro, diasRestantes: Math.max(0, Math.round((venc - hoy) / 86400000)) };
      })
      .sort((a, b) => a.diasRestantes - b.diasRestantes)
      .slice(0, 5);
  }, [cobrosPendientes]);

  const etiquetaDiasRestantes = (dias) => {
    if (dias <= 0) return 'Vence hoy';
    return dias === 1 ? 'Vence en 1 día' : `Vence en ${dias} días`;
  };

  const direccionContrato = (contrato) => propiedadPorId[contrato.propiedad_id]?.direccion ?? `ID ${contrato.propiedad_id}`;

  if (cargando) {
    return (
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
        <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${isOperador ? 'lg:grid-cols-2' : 'lg:grid-cols-4'}`}>
          {(isOperador ? [0, 1] : [0, 1, 2, 3]).map((i) => (
            <div key={i} className="animate-pulse rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6">
              <div className="h-4 w-1/2 rounded bg-slate-800" />
              <div className="mt-3 h-8 w-3/4 rounded bg-slate-800" />
            </div>
          ))}
        </div>
        <p className="mt-4 text-slate-400">Cargando panel...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </p>
      </div>
    );
  }

  const tarjetas = [
    {
      titulo: `Recaudado ${mesActual}`,
      valorNumerico: ingresosMes,
      formatear: (n) => formatCurrency(Math.round(n)),
      icono: DollarSign,
      fondoIcono: 'bg-emerald-500/10',
      textoIcono: 'text-emerald-400',
      detalle: `${cobrosMes.length} cobros del mes`,
      // Métrica macroeconómica: solo visible para ADMIN.
      soloAdmin: true,
    },
    {
      titulo: 'Ocupación',
      valorNumerico: porcentajeOcupacion,
      formatear: (n) => `${Math.round(n)}%`,
      icono: Home,
      fondoIcono: 'bg-sky-500/10',
      textoIcono: 'text-sky-400',
      detalle: `${alquiladas} ocupadas · ${disponibles} disponibles`,
    },
    {
      titulo: 'Contratos activos',
      valorNumerico: contratosActivos,
      formatear: (n) => String(Math.round(n)),
      icono: FileText,
      fondoIcono: 'bg-amber-500/10',
      textoIcono: 'text-amber-400',
      detalle: `${vencimientosProximos.length} por finalizar (30 días)`,
    },
    {
      titulo: 'A cuenta del mes',
      valorNumerico: estadoFinanciero.parcialesMes,
      formatear: (n) => String(Math.round(n)),
      icono: Banknote,
      fondoIcono: 'bg-violet-500/10',
      textoIcono: 'text-violet-400',
      detalle:
        estadoFinanciero.parcialesMes === 0
          ? 'Sin saldos parciales'
          : `Pendiente ${formatCurrency(estadoFinanciero.pendienteMes)}`,
      // Agregado monetario global: solo visible para ADMIN.
      soloAdmin: true,
    },
  ];

  // El operador es puramente operativo: ve gestión (ocupación, contratos,
  // alertas, últimos cobros) pero no métricas de recaudación.
  const tarjetasVisibles = isOperador ? tarjetas.filter((t) => !t.soloAdmin) : tarjetas;

  return (
    <div className="w-full max-w-none space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Panel de Control</h1>
        <p className="text-sm text-slate-400">Resumen general de gestión y métricas del período actual ({mesActual})</p>
      </div>

      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 ${tarjetasVisibles.length > 2 ? 'lg:grid-cols-4' : 'lg:grid-cols-2'}`}>
        {tarjetasVisibles.map(({ titulo, valorNumerico, formatear, icono: Icono, fondoIcono, textoIcono, detalle }) => (
          <div key={titulo} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 shadow-lg backdrop-blur-md transition-all hover:border-slate-700/80">
            <div className="flex items-center gap-3">
              <span className={`rounded-xl p-2.5 ${fondoIcono}`}>
                <Icono size={20} className={textoIcono} />
              </span>
              <p className="text-sm font-medium text-slate-400">{titulo}</p>
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums tracking-tight text-slate-100">
              <ContadorAnimado valor={valorNumerico} formatear={formatear} />
            </p>
            <p className="mt-1 text-xs text-slate-500">{detalle}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => navigate('/pagos')}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all hover:bg-emerald-500"
        >
          <Banknote size={18} /> Registrar cobro
        </button>
        <button
          type="button"
          onClick={() => navigate('/contratos')}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2 font-semibold text-slate-200 transition-all hover:bg-slate-800/60 hover:text-white"
        >
          <PlusCircle size={18} /> Nuevo contrato
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md lg:col-span-2">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-100">
              <Bell size={18} /> Centro de alertas
              {totalAlertas > 0 && (
                <span className="rounded-full border border-slate-700/60 bg-slate-800/60 px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-300">
                  {totalAlertas}
                </span>
              )}
            </h2>
          </div>
          {totalAlertas === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-400">Sin alertas críticas pendientes.</p>
          ) : (
            <ul className="max-h-80 space-y-2 overflow-y-auto pb-5 pl-5 pr-2 pt-3">
              {alertasVencimientoVisibles.map((alerta) => (
                <li key={claveVencimiento(alerta)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 text-slate-200">
                    Contrato #{alerta.contrato_id} · {direccionContrato({ propiedad_id: alerta.propiedad_id })} · {nombreInquilinoContrato({ inquilino_id: alerta.inquilino_id })} — {descripcionAlertaContrato(alerta)} (fin de vigencia {formatearFecha(alerta.fecha_fin)})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className={claseInsigniaSeveridad(alerta.severidad)}>
                      <AlertTriangle size={14} /> {alerta.severidad === 'roja' ? 'Finalizado' : 'Por finalizar'}
                    </span>
                    <BotonDescartarAlerta onClick={() => descartarAlerta(claveVencimiento(alerta))} />
                  </span>
                </li>
              ))}
              {alertasMoraVisibles.map((alerta) => (
                <li key={claveMora(alerta)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 text-slate-200">
                    Contrato #{alerta.contrato_id} · {direccionContrato({ propiedad_id: alerta.propiedad_id })} · {nombreInquilinoContrato({ inquilino_id: alerta.inquilino_id })} — {descripcionAlertaPago(alerta)} (saldo {formatCurrency(alerta.saldo_pendiente)}, total est. {formatCurrency(alerta.total_estimado)})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className={claseInsigniaSeveridad(alerta.severidad)}>
                      <AlertTriangle size={14} /> {alerta.severidad === 'roja' ? 'En mora' : 'Próximo'}
                    </span>
                    <BotonDescartarAlerta onClick={() => descartarAlerta(claveMora(alerta))} />
                  </span>
                </li>
              ))}
              {depositosPendientesCobroVisibles.map((alerta) => (
                <li key={claveDepositoGarantia(alerta)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 text-slate-200">
                    Contrato #{alerta.contrato_id} · {alerta.propiedad_direccion} · {alerta.inquilino_nombre} — {descripcionAlertaDeposito(alerta)} (pactado {formatCurrency(alerta.monto_deposito)})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className={claseInsigniaSeveridad(alerta.severidad)}>
                      <PiggyBank size={14} /> Por cobrar
                    </span>
                    <BotonDescartarAlerta onClick={() => descartarAlerta(claveDepositoGarantia(alerta))} />
                  </span>
                </li>
              ))}
              {alertasAjusteIpcVisibles.map((alerta) => (
                <li key={claveAjusteIpc(alerta)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 text-slate-200">
                    <span className="font-semibold">Ajuste IPC pendiente · Contrato #{alerta.contrato_id}</span>
                    {' · '}
                    {direccionContrato({ propiedad_id: alerta.propiedad_id })} · {nombreInquilinoContrato({ inquilino_id: alerta.inquilino_id })} — {descripcionAlertaAjuste(alerta)}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span
                      className="inline-flex items-center text-amber-300"
                      title={alerta.listo_para_aplicar ? 'Ajuste listo para aplicar' : 'En espera de índices oficiales'}
                      aria-hidden="true"
                    >
                      {alerta.listo_para_aplicar ? <TrendingUp size={16} /> : <AlertTriangle size={16} />}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/contratos', { state: { contratoIdParaAjuste: alerta.contrato_id } })}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-xs font-medium text-amber-300 transition-all hover:bg-amber-900/40"
                    >
                      <TrendingUp size={14} /> Ajustar
                    </button>
                    <BotonDescartarAlerta onClick={() => descartarAlerta(claveAjusteIpc(alerta))} />
                  </span>
                </li>
              ))}
              {custodiaVisible && (
                <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1 text-slate-200">
                    ⚠️ {textoAlertaDepositos}
                    {!isOperador && (
                      <> (en custodia <span className="font-semibold tabular-nums text-amber-300">{formatCurrency(depositos.total_en_custodia)}</span>)</>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className={claseInsigniaSeveridad('amarilla')}>
                      <AlertTriangle size={14} /> Por liquidar
                    </span>
                    <button
                      type="button"
                      onClick={() => navigate('/contratos', { state: { pestana: 'historial' } })}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-xs font-medium text-amber-300 transition-all hover:bg-amber-900/40"
                    >
                      <Scale size={14} /> Liquidar
                    </button>
                    <BotonDescartarAlerta onClick={() => descartarAlerta(CLAVE_CUSTODIA)} />
                  </span>
                </li>
              )}
            </ul>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">Últimos cobros registrados</h2>
            <button
              type="button"
              onClick={() => navigate('/pagos')}
              className="whitespace-nowrap text-sm font-medium text-emerald-400 transition-colors hover:text-emerald-300 hover:underline"
            >
              Ver todos
            </button>
          </div>
          {ultimosPagos.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-400">Aún no hay pagos registrados.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-slate-800/60 text-sm">
                <thead className=" bg-slate-950/60">
                  <tr>
                    <th scope="col" className="w-20 px-5 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-400"># Recibo</th>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Monto</th>
                    <th scope="col" className="w-28 px-3 py-2 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Estado</th>
                    <th scope="col" className="w-28 px-5 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ultimosPagos.map((pago) => (
                    <tr key={pago.id} className="transition-colors hover:bg-slate-800/40">
                      <td className="whitespace-nowrap px-5 py-2 font-bold text-slate-100">#{pago.id}</td>
                      <td className="px-3 py-2 text-slate-200">{nombreLocatario(pago)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-slate-100">
                        {formatCurrency(pago.monto)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-center">
                        {estadoFinanciero.saldadoPorId[pago.id] ? (
                          <span className="inline-block rounded-full border border-emerald-800/60 bg-emerald-950/60 px-2.5 py-1 text-xs font-medium text-emerald-400">
                            Total
                          </span>
                        ) : (
                          <span className="inline-block rounded-full border border-amber-800/60 bg-amber-950/60 px-2.5 py-1 text-xs font-medium text-amber-400">
                            A cuenta
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-right text-slate-400">
                        {formatearFecha(pago.fecha_pago)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md">
          <div className="px-5 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-100">Próximos vencimientos de alquileres</h2>
              <button
                type="button"
                onClick={() => navigate('/pagos')}
                className="whitespace-nowrap text-sm font-medium text-emerald-400 transition-colors hover:text-emerald-300 hover:underline"
              >
                Ver todos
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Cobros de {periodoLegible(mesActual)} · fecha límite del pago mensual del alquiler
            </p>
          </div>
          {proximosCobros.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-400">Sin cobros de alquiler próximos a vencer en el mes.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-slate-800/60 text-sm">
                <thead className=" bg-slate-950/60">
                  <tr>
                    <th scope="col" className="px-5 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Inmueble</th>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-400">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-400">Vence el alquiler</th>
                    <th scope="col" className="w-32 px-5 py-2 text-center text-xs font-medium uppercase tracking-wider text-slate-400">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {proximosCobros.map((cobro) => (
                    <tr key={cobro.contrato_id} className="transition-colors hover:bg-slate-800/40">
                      <td className="px-5 py-2 font-semibold text-slate-100">{formatearDireccionCobro(cobro)}</td>
                      <td className="px-3 py-2 text-slate-200">{cobro.inquilino_nombre}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-300">
                        {formatearFecha(cobro.fecha_vencimiento)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-center">
                        <span className="inline-block whitespace-nowrap rounded-full border border-sky-800/60 bg-sky-950/60 px-2.5 py-1 text-xs font-medium text-sky-400">
                          {etiquetaDiasRestantes(cobro.diasRestantes)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
