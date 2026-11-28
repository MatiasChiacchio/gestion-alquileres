import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  TriangleExclamationPoint,
  Banknote,
  Bell,
  CircleCheck,
  DollarSign,
  FileText,
  House,
  PiggyBank,
  CirclePlus,
  RotateCcw,
  Scale,
  TrendingUp,
  X,
} from 'lucide-react';
import { getResumenDashboard } from '../api/dashboardService';
import ContadorAnimado from '../components/ui/ContadorAnimado.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatCurrency } from '../utils/formatters.js';
import { esDeposito, formatearDireccionCobro, formatearFecha, periodoLegible, periodoMesCorriente } from '../utils/pagos.js';

const CLASE_BOTON_PRIMARIO =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all duration-150 hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:active:scale-[0.98]';
const CLASE_BOTON_SECUNDARIO =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2 font-semibold text-slate-200 transition-all duration-150 hover:bg-slate-800/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:active:scale-[0.98]';
const CLASE_BOTON_FANTASMA =
  'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 motion-safe:active:scale-[0.97]';
const CLASE_BOTON_ALERTA =
  'inline-flex items-center gap-1 rounded-lg border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-900/40 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 motion-safe:active:scale-[0.97]';

const CLASE_TARJETA_PANEL = 'overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md';
const CLASE_FILA_ALERTA = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-slate-800/60 bg-slate-950/50 px-4 py-2.5 text-sm';
const CLASE_TEXTO_ALERTA = 'min-w-0 flex-1 text-slate-200';
const CLASE_GRUPO_ALERTA = 'inline-flex shrink-0 items-center gap-1.5';
const CLASE_BADGE_BASE = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium';
const claseInsigniaSeveridad = (severidad) =>
  severidad === 'roja'
    ? `${CLASE_BADGE_BASE} border border-rose-800/60 bg-rose-950/60 text-rose-400`
    : `${CLASE_BADGE_BASE} border border-amber-800/60 bg-amber-950/60 text-amber-400`;
const CLASE_INSIGNIA_AJUSTE_LISTO = `${CLASE_BADGE_BASE} border border-emerald-800/60 bg-emerald-950/60 text-emerald-300`;
const CLASE_INSIGNIA_AJUSTE_ESPERA = `${CLASE_BADGE_BASE} border border-amber-800/60 bg-amber-950/60 text-amber-300`;

const BotonDescartarAlerta = ({ onClick }) => (
  <button
    type="button"
    onClick={onClick}
    title="Ocultar por ahora"
    aria-label="Ocultar por ahora"
    className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 motion-safe:active:scale-90"
  >
    <X size={14} aria-hidden="true" />
  </button>
);

const claveMora = (alerta) => `p-${alerta?.contrato_id}-${alerta?.periodo}`;
const claveVencimiento = (alerta) => `c-${alerta?.contrato_id}`;
const claveDepositoGarantia = (alerta) => `d-${alerta?.contrato_id}`;
const claveAjusteIpc = (alerta) => `ipc-${alerta?.contrato_id}`;
const CLAVE_CUSTODIA = 'custodia';

const direccionAlerta = (alerta) =>
  alerta?.propiedad_direccion ?? `Propiedad ${alerta?.propiedad_id ?? '—'}`;

const nombreInquilinoAlerta = (alerta) =>
  alerta?.inquilino_nombre ?? `Inquilino ${alerta?.inquilino_id ?? '—'}`;

const descripcionAlertaContrato = (alerta) => {
  const dias = Number(alerta?.dias_restantes) || 0;
  if (dias < 0) return `El contrato finalizó hace ${Math.abs(dias)} días`;
  if (dias === 0) return 'El contrato finaliza hoy';
  return `El contrato finaliza en ${dias} días`;
};

const descripcionAlertaPago = (alerta) =>
  Number(alerta?.dias_atraso) > 0
    ? `Cobro del alquiler (${alerta?.periodo ?? ''}) vencido hace ${alerta.dias_atraso} días · recargo est. ${formatCurrency(alerta.interes_estimado ?? 0)}`
    : 'Próximo a vencer';

const descripcionAlertaDeposito = (alerta) =>
  Number(alerta?.total_cobrado) > 0
    ? `Depósito cobrado en parte, restan ${formatCurrency(alerta.saldo_pendiente ?? 0)}`
    : 'Depósito en garantía aún no cobrado';

const descripcionAlertaAjuste = (alerta) => {
  const canon = formatCurrency(alerta?.monto_actual ?? 0);
  const proximo = formatearFecha(alerta?.fecha_proximo_ajuste);
  const ciclos = Number(alerta?.periodos_pendientes) || 0;
  const arrastre = ciclos > 1 ? ` (${ciclos} ciclos sin aplicar)` : '';
  if (Array.isArray(alerta?.meses_faltantes) && alerta.meses_faltantes.length > 0) {
    return `En espera de índices oficiales · canon actual ${canon} · ajuste pendiente desde ${proximo}${arrastre}`;
  }
  return `Trimestre cumplido · canon actual ${canon} · listo para aplicar desde ${proximo}${arrastre}`;
};

const etiquetaDiasRestantes = (dias) => {
  if (dias <= 0) return 'Vence hoy';
  return dias === 1 ? 'Vence en 1 día' : `Vence en ${dias} días`;
};

const BotonAccionAlerta = ({ icono: Icono, children, onClick }) => (
  <button type="button" onClick={onClick} className={CLASE_BOTON_ALERTA}>
    <Icono size={14} aria-hidden="true" /> {children}
  </button>
);

const PanelVacio = ({ descartadas, onRestaurar }) => (
  <div className="flex flex-col items-center gap-1.5 px-5 pb-6 pt-5 text-center">
    <span className="mb-0.5 rounded-full border border-emerald-800/50 bg-emerald-950/40 p-2.5 text-emerald-400">
      <CircleCheck size={20} aria-hidden="true" />
    </span>
    <p className="text-sm font-medium text-slate-200">
      {descartadas > 0 ? 'No queda nada a la vista' : 'Sin alertas críticas pendientes'}
    </p>
    <p className="max-w-md text-xs text-slate-400">
      {descartadas > 0
        ? `Ocultaste ${descartadas} ${descartadas === 1 ? 'alerta' : 'alertas'} en esta sesión; al recargar la página vuelven a mostrarse.`
        : 'Todo en orden: sin contratos vencidos, mora del mes, depósitos en garantía ni ajustes IPC pendientes.'}
    </p>
    {descartadas > 0 && (
      <button type="button" onClick={onRestaurar} className={`${CLASE_BOTON_SECUNDARIO} mt-1.5 px-3 py-1.5 text-xs`}>
        <RotateCcw size={14} aria-hidden="true" /> Mostrar ocultas
      </button>
    )}
  </div>
);

const CentroAlertas = memo(function CentroAlertas({
  alertasVencimiento,
  alertasMora,
  depositosPendientes,
  alertasAjusteIpc,
  descartadas,
  custodiaVisible,
  custodiaTexto,
  custodiaTotal,
  mostrarCustodiaTotal,
  onDescartar,
  onRestaurar,
  onAjustarIpc,
  onLiquidarDepositos,
}) {
  const total =
    alertasVencimiento.length +
    alertasMora.length +
    depositosPendientes.length +
    alertasAjusteIpc.length +
    (custodiaVisible ? 1 : 0);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section className={`${CLASE_TARJETA_PANEL} lg:col-span-2`} aria-label="Centro de alertas">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4">
          <h2 className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-100">
            <Bell size={18} aria-hidden="true" /> Centro de alertas
            {total > 0 && (
              <span
                role="status"
                aria-atomic="true"
                aria-label={`${total} ${total === 1 ? 'alerta activa' : 'alertas activas'}`}
                className="rounded-full border border-slate-700/60 bg-slate-800/60 px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-300"
              >
                {total}
              </span>
            )}
          </h2>
          {descartadas > 0 && (
            <button type="button" onClick={onRestaurar} className={CLASE_BOTON_FANTASMA}>
              <RotateCcw size={13} aria-hidden="true" /> Mostrar ocultas ({descartadas})
            </button>
          )}
        </div>

        {total === 0 ? (
          <PanelVacio descartadas={descartadas} onRestaurar={onRestaurar} />
        ) : (
          <ul className="max-h-80 space-y-2 overflow-y-auto overscroll-contain pb-5 pl-5 pr-2 pt-3">
            {alertasVencimiento.map((alerta) => (
              <li key={claveVencimiento(alerta)} className={CLASE_FILA_ALERTA}>
                <span className={CLASE_TEXTO_ALERTA}>
                  Contrato #{alerta?.contrato_id} · {direccionAlerta(alerta)} · {nombreInquilinoAlerta(alerta)} — {descripcionAlertaContrato(alerta)} (fin de vigencia {formatearFecha(alerta?.fecha_fin)})
                </span>
                <span className={CLASE_GRUPO_ALERTA}>
                  <span className={claseInsigniaSeveridad(alerta?.severidad)}>
                    <TriangleExclamationPoint size={14} aria-hidden="true" /> {alerta?.severidad === 'roja' ? 'Finalizado' : 'Por finalizar'}
                  </span>
                  <BotonDescartarAlerta onClick={() => onDescartar(claveVencimiento(alerta))} />
                </span>
              </li>
            ))}
            {alertasMora.map((alerta) => (
              <li key={claveMora(alerta)} className={CLASE_FILA_ALERTA}>
                <span className={CLASE_TEXTO_ALERTA}>
                  Contrato #{alerta?.contrato_id} · {direccionAlerta(alerta)} · {nombreInquilinoAlerta(alerta)} — {descripcionAlertaPago(alerta)} (saldo {formatCurrency(alerta?.saldo_pendiente ?? 0)}, total est. {formatCurrency(alerta?.total_estimado ?? 0)})
                </span>
                <span className={CLASE_GRUPO_ALERTA}>
                  <span className={claseInsigniaSeveridad(alerta?.severidad)}>
                    <TriangleExclamationPoint size={14} aria-hidden="true" /> {alerta?.severidad === 'roja' ? 'En mora' : 'Próximo'}
                  </span>
                  <BotonDescartarAlerta onClick={() => onDescartar(claveMora(alerta))} />
                </span>
              </li>
            ))}
            {depositosPendientes.map((alerta) => (
              <li key={claveDepositoGarantia(alerta)} className={CLASE_FILA_ALERTA}>
                <span className={CLASE_TEXTO_ALERTA}>
                  Contrato #{alerta?.contrato_id} · {direccionAlerta(alerta)} · {nombreInquilinoAlerta(alerta)} — {descripcionAlertaDeposito(alerta)} (pactado {formatCurrency(alerta?.monto_deposito ?? 0)})
                </span>
                <span className={CLASE_GRUPO_ALERTA}>
                  <span className={claseInsigniaSeveridad(alerta?.severidad)}>
                    <PiggyBank size={14} aria-hidden="true" /> Por cobrar
                  </span>
                  <BotonDescartarAlerta onClick={() => onDescartar(claveDepositoGarantia(alerta))} />
                </span>
              </li>
            ))}
            {alertasAjusteIpc.map((alerta) => (
              <li key={claveAjusteIpc(alerta)} className={CLASE_FILA_ALERTA}>
                <span className={CLASE_TEXTO_ALERTA}>
                  <span className="font-semibold">Ajuste IPC pendiente · Contrato #{alerta?.contrato_id}</span>
                  {' · '}
                  {direccionAlerta(alerta)} · {nombreInquilinoAlerta(alerta)} — {descripcionAlertaAjuste(alerta)}
                </span>
                <span className={CLASE_GRUPO_ALERTA}>
                  <span className={alerta?.listo_para_aplicar ? CLASE_INSIGNIA_AJUSTE_LISTO : CLASE_INSIGNIA_AJUSTE_ESPERA}>
                    {alerta?.listo_para_aplicar ? 'Listo para aplicar' : 'En espera de índices'}
                  </span>
                  <BotonAccionAlerta icono={TrendingUp} onClick={() => onAjustarIpc(alerta?.contrato_id)}>
                    Ajustar
                  </BotonAccionAlerta>
                  <BotonDescartarAlerta onClick={() => onDescartar(claveAjusteIpc(alerta))} />
                </span>
              </li>
            ))}
            {custodiaVisible && (
              <li className={CLASE_FILA_ALERTA}>
                <span className={`${CLASE_TEXTO_ALERTA} inline-flex items-center gap-1.5`}>
                  <TriangleExclamationPoint size={14} className="shrink-0 text-amber-400" aria-hidden="true" />
                  <span>
                    {custodiaTexto}
                    {mostrarCustodiaTotal && (
                      <> (en custodia <span className="font-semibold tabular-nums text-amber-300">{formatCurrency(custodiaTotal)}</span>)</>
                    )}
                  </span>
                </span>
                <span className={CLASE_GRUPO_ALERTA}>
                  <span className={claseInsigniaSeveridad('amarilla')}>
                    <TriangleExclamationPoint size={14} aria-hidden="true" /> Por liquidar
                  </span>
                  <BotonAccionAlerta icono={Scale} onClick={onLiquidarDepositos}>
                    Liquidar
                  </BotonAccionAlerta>
                  <BotonDescartarAlerta onClick={() => onDescartar(CLAVE_CUSTODIA)} />
                </span>
              </li>
            )}
          </ul>
        )}
      </section>
    </div>
  );
});

export default function DashboardPage() {
  const navigate = useNavigate();
  const { isOperador } = useAuth();
  const [resumen, setResumen] = useState(null);
  const [alertasDescartadas, setAlertasDescartadas] = useState(new Set());
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const mesFallback = periodoMesCorriente();

  useEffect(() => {
    const controlador = new AbortController();
    let activo = true;
    getResumenDashboard({ signal: controlador.signal })
      .then((datos) => {
        if (activo) {
          setResumen(datos);
          setError(null);
        }
      })
      .catch((err) => {
        if (!activo || err?.code === 'ERR_CANCELED') return;
        console.error('Error al cargar el dashboard:', err);
        setError('No se pudo cargar el panel de control. Verificá tu conexión e intentá nuevamente.');
      })
      .finally(() => {
        if (activo) setCargando(false);
      });
    return () => {
      activo = false;
      controlador.abort();
    };
  }, []);

  const mesActual = resumen?.periodo ?? mesFallback;
  const propsResumen = resumen?.propiedades ?? { total: 0, disponibles: 0, alquiladas: 0, mantenimiento: 0 };
  const totalProps = Number(propsResumen.total) || 0;
  const alquiladas = Number(propsResumen.alquiladas) || 0;
  const disponibles = Number(propsResumen.disponibles) || 0;
  const porcentajeOcupacion = totalProps === 0 ? 0 : Math.round((alquiladas / totalProps) * 100);
  const contratosActivos = Number(resumen?.contratos?.activos) || 0;
  const contratosPorVencer = Number(resumen?.contratos?.por_vencer_30d) || 0;
  const finanzas = !isOperador ? (resumen?.finanzas ?? null) : null;

  const alertas = resumen?.alertas;
  const depositos = resumen?.depositos_pendientes ?? { pendientes: [], cantidad: 0, total_en_custodia: 0 };

  const alertasMora = useMemo(
    () => (alertas?.pagos ?? []).filter((alerta) => Number(alerta.dias_atraso) > 0),
    [alertas],
  );
  const alertasVencimiento = useMemo(() => {
    const vistos = new Set();
    return (alertas?.contratos ?? []).filter((alerta) => {
      if (vistos.has(alerta.contrato_id)) return false;
      vistos.add(alerta.contrato_id);
      return true;
    });
  }, [alertas]);
  const depositosPendientesCobro = useMemo(() => alertas?.depositos_pendientes ?? [], [alertas]);
  const alertasAjusteIpc = useMemo(() => alertas?.ajustes_ipc ?? [], [alertas]);

  const alertasMoraVisibles = useMemo(
    () => alertasMora.filter((alerta) => !alertasDescartadas.has(claveMora(alerta))),
    [alertasMora, alertasDescartadas],
  );
  const alertasVencimientoVisibles = useMemo(
    () => alertasVencimiento.filter((alerta) => !alertasDescartadas.has(claveVencimiento(alerta))),
    [alertasVencimiento, alertasDescartadas],
  );
  const depositosPendientesCobroVisibles = useMemo(
    () => depositosPendientesCobro.filter((alerta) => !alertasDescartadas.has(claveDepositoGarantia(alerta))),
    [depositosPendientesCobro, alertasDescartadas],
  );
  const alertasAjusteIpcVisibles = useMemo(
    () => alertasAjusteIpc.filter((alerta) => !alertasDescartadas.has(claveAjusteIpc(alerta))),
    [alertasAjusteIpc, alertasDescartadas],
  );
  const custodiaVisible = Number(depositos.cantidad) > 0 && !alertasDescartadas.has(CLAVE_CUSTODIA);
  const totalDescartadas = alertasDescartadas.size;

  const descartarAlerta = useCallback((clave) => {
    if (!clave) return;
    setAlertasDescartadas((previas) => {
      if (previas.has(clave)) return previas;
      const siguientes = new Set(previas);
      siguientes.add(clave);
      return siguientes;
    });
  }, []);

  const restaurarAlertas = useCallback(() => setAlertasDescartadas(new Set()), []);

  const irAAjusteIpc = useCallback(
    (contratoId) => navigate('/contratos', { state: { contratoIdParaAjuste: contratoId } }),
    [navigate],
  );

  const irALiquidarDepositos = useCallback(
    () => navigate('/contratos', { state: { pestana: 'historial' } }),
    [navigate],
  );

  const textoAlertaDepositos = Number(depositos.cantidad) === 1
    ? '1 depósito en garantía pendiente de liquidación'
    : `${depositos.cantidad} depósitos en garantía pendientes de liquidación`;

  const ultimosPagos = useMemo(() => resumen?.ultimos_pagos ?? [], [resumen]);
  const proximosCobros = useMemo(() => {
    const ahora = new Date();
    ahora.setHours(0, 0, 0, 0);
    return (resumen?.proximos_cobros ?? []).map((cobro) => {
      const [anio, mes, dia] = String(cobro.fecha_vencimiento ?? '').split('-').map(Number);
      const venc = new Date(anio || 0, (mes || 1) - 1, dia || 1);
      venc.setHours(0, 0, 0, 0);
      return { ...cobro, diasRestantes: Math.max(0, Math.round((venc - ahora) / 86400000)) };
    });
  }, [resumen]);

  if (cargando) {
    return (
      <div
        className="w-full max-w-none space-y-6 px-4 py-6 sm:px-6 lg:px-8"
        role="status"
        aria-busy="true"
        aria-live="polite"
      >
        <span className="sr-only">Cargando panel de control…</span>
        <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 ${isOperador ? 'lg:grid-cols-2' : 'lg:grid-cols-4'}`}>
          {(isOperador ? [0, 1] : [0, 1, 2, 3]).map((i) => (
            <div key={i} className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 animate-pulse rounded-xl bg-slate-800" />
                <div className="h-4 w-1/2 animate-pulse rounded bg-slate-800" />
              </div>
              <div className="mt-4 h-8 w-3/4 animate-pulse rounded bg-slate-800" />
              <div className="mt-2 h-3 w-1/3 animate-pulse rounded bg-slate-800/70" />
            </div>
          ))}
        </div>
        <div className={`${CLASE_TARJETA_PANEL} p-5`}>
          <div className="h-5 w-56 animate-pulse rounded bg-slate-800" />
          <div className="mt-4 space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-xl bg-slate-800/60" />
            ))}
          </div>
        </div>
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
    ...(finanzas
      ? [{
          titulo: `Recaudado ${mesActual}`,
          valorNumerico: Number(finanzas.recaudado_mes_alquiler) || 0,
          formatear: (n) => formatCurrency(Math.round(n)),
          icono: DollarSign,
          fondoIcono: 'bg-emerald-500/10',
          textoIcono: 'text-emerald-400',
          detalle: `${finanzas.cantidad_cobros_mes ?? 0} cobros del mes${(Number(finanzas.depositos_mes) || 0) > 0 ? ` (+${formatCurrency(finanzas.depositos_mes)} garantía)` : ''}`,
        }]
      : []),
    {
      titulo: 'Ocupación',
      valorNumerico: porcentajeOcupacion,
      formatear: (n) => `${Math.round(n)}%`,
      icono: House,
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
      detalle: `${contratosPorVencer} por finalizar (30 días)`,
    },
    ...(finanzas
      ? [{
          titulo: 'A cuenta del mes',
          valorNumerico: Number(finanzas.contratos_parciales_mes) || 0,
          formatear: (n) => String(Math.round(n)),
          icono: Banknote,
          fondoIcono: 'bg-violet-500/10',
          textoIcono: 'text-violet-400',
          detalle:
            (Number(finanzas.contratos_parciales_mes) || 0) === 0
              ? 'Sin saldos parciales'
              : `Pendiente ${formatCurrency(finanzas.saldo_parciales_mes ?? 0)}`,
        }]
      : []),
  ];

  return (
    <div className="w-full max-w-none space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Panel de Control</h1>
        <p className="text-sm text-slate-400">Resumen general de gestión y métricas del período actual ({mesActual})</p>
      </div>

      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 ${tarjetas.length > 2 ? 'lg:grid-cols-4' : 'lg:grid-cols-2'}`}>
        {tarjetas.map(({ titulo, valorNumerico, formatear, icono: Icono, fondoIcono, textoIcono, detalle }) => (
          <div key={titulo} className={`${CLASE_TARJETA_PANEL} p-6 transition-colors hover:border-slate-700/80`}>
            <div className="flex items-center gap-3">
              <span className={`rounded-xl p-2.5 ${fondoIcono}`}>
                <Icono size={20} className={textoIcono} aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-slate-400">{titulo}</p>
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums tracking-tight text-slate-100">
              <ContadorAnimado valor={valorNumerico} formatear={formatear} />
            </p>
            <p className="mt-1 text-xs text-slate-400">{detalle}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => navigate('/pagos')} className={CLASE_BOTON_PRIMARIO}>
          <Banknote size={18} aria-hidden="true" /> Registrar cobro
        </button>
        <button type="button" onClick={() => navigate('/contratos')} className={CLASE_BOTON_SECUNDARIO}>
          <CirclePlus size={18} aria-hidden="true" /> Nuevo contrato
        </button>
      </div>

      <CentroAlertas
        alertasVencimiento={alertasVencimientoVisibles}
        alertasMora={alertasMoraVisibles}
        depositosPendientes={depositosPendientesCobroVisibles}
        alertasAjusteIpc={alertasAjusteIpcVisibles}
        descartadas={totalDescartadas}
        custodiaVisible={custodiaVisible}
        custodiaTexto={textoAlertaDepositos}
        custodiaTotal={Number(depositos.total_en_custodia) || 0}
        mostrarCustodiaTotal={Boolean(finanzas)}
        onDescartar={descartarAlerta}
        onRestaurar={restaurarAlertas}
        onAjustarIpc={irAAjusteIpc}
        onLiquidarDepositos={irALiquidarDepositos}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className={CLASE_TARJETA_PANEL}>
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="text-lg font-semibold tracking-tight text-slate-100">Últimos cobros registrados</h2>
            <button
              type="button"
              onClick={() => navigate('/pagos')}
              className="rounded-lg px-2 py-1 text-sm font-medium text-emerald-400 transition-colors hover:bg-emerald-500/10 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 motion-safe:active:scale-[0.98]"
            >
              Ver todos
            </button>
          </div>
          {ultimosPagos.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-5 pb-6 pt-4 text-center">
              <span className="rounded-full border border-slate-700/60 bg-slate-800/40 p-2.5 text-slate-400">
                <Banknote size={18} aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-slate-300">Aún no hay cobros registrados</p>
              <p className="text-xs text-slate-400">Los cobros del mes aparecerán en esta lista.</p>
            </div>
          ) : (
            <div
              role="region"
              aria-label="Últimos cobros registrados"
              tabIndex={0}
              className="mt-3 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
            >
              <table className="w-full divide-y divide-slate-800/60 text-sm">
                <thead className="bg-slate-950/60">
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
                      <td className="whitespace-nowrap px-5 py-2 font-bold text-slate-100">#{pago.numero ?? pago.id}</td>
                      <td className="px-3 py-2 text-slate-200">
                        {pago.inquilino_nombre ?? `Contrato #${pago.contrato_numero ?? pago.contrato_id}`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-slate-100">
                        {formatCurrency(pago.monto)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-center">
                        {esDeposito(pago) ? (
                          <span className="inline-block rounded-full border border-violet-800/60 bg-violet-950/60 px-2.5 py-1 text-xs font-medium text-violet-300">
                            Garantía
                          </span>
                        ) : pago.periodo_saldado ? (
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

        <section className={CLASE_TARJETA_PANEL}>
          <div className="px-5 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-100">Próximos vencimientos de alquileres</h2>
              <button
                type="button"
                onClick={() => navigate('/pagos')}
                className="rounded-lg px-2 py-1 text-sm font-medium text-emerald-400 transition-colors hover:bg-emerald-500/10 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 motion-safe:active:scale-[0.98]"
              >
                Ver todos
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Cobros de {periodoLegible(mesActual)} · fecha límite del pago mensual del alquiler
            </p>
          </div>
          {proximosCobros.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-5 pb-6 pt-4 text-center">
              <span className="rounded-full border border-slate-700/60 bg-slate-800/40 p-2.5 text-slate-400">
                <FileText size={18} aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-slate-300">Sin alquileres próximos a vencer</p>
              <p className="text-xs text-slate-400">Todos los cobros del mes están al día.</p>
            </div>
          ) : (
            <div
              role="region"
              aria-label="Próximos vencimientos de alquileres"
              tabIndex={0}
              className="mt-3 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
            >
              <table className="w-full divide-y divide-slate-800/60 text-sm">
                <thead className="bg-slate-950/60">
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
                      <td className="px-3 py-2 text-slate-200">{cobro.inquilino_nombre || 'Sin nombre'}</td>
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
