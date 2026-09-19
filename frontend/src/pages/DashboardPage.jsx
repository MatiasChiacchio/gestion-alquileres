import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Banknote, Bell, DollarSign, FileText, Home, PlusCircle } from 'lucide-react';
import { getAlertas } from '../api/alertaService';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getCobrosPendientes, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import { periodoLegible } from '../utils/pagos.js';
import { useAuth } from '../context/AuthContext.jsx';

const mesActualLocal = () => {
  const ahora = new Date();
  return `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;
};

const formatoMoneda = (valor) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(
    Number(valor) || 0
  );

// "2026-08-01" -> "01/08/2026" (corte a 10 chars, sin conversiones de zona horaria).
const formatearFecha = (fechaISO) => {
  if (!fechaISO) return '—';
  const [anio, mes, dia] = String(fechaISO).slice(0, 10).split('-');
  if (!anio || !mes || !dia) return String(fechaISO);
  return `${dia}/${mes}/${anio}`;
};

export default function DashboardPage() {
  const navigate = useNavigate();
  const { isOperador } = useAuth();
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [pagos, setPagos] = useState([]);
  const [cobrosPendientes, setCobrosPendientes] = useState([]);
  const [alertas, setAlertas] = useState({ contratos: [], pagos: [], resumen: { rojas: 0 } });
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
            resumen: datosAlertas?.resumen ?? { rojas: 0 },
          });
        } catch (errAlertas) {
          console.error('Error al traer alertas:', errAlertas);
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
    if (severidad === 'roja') return `${base} border border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/60 dark:text-rose-400`;
    return `${base} border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400`;
  };

  const descripcionAlertaContrato = (alerta) =>
    alerta.dias_restantes < 0
      ? `El contrato finalizó hace ${Math.abs(alerta.dias_restantes)} días`
      : alerta.dias_restantes === 0
        ? 'El contrato finaliza hoy'
        : `El contrato finaliza en ${alerta.dias_restantes} días`;

  const descripcionAlertaPago = (alerta) =>
    alerta.dias_atraso > 0
      ? `Cobro del alquiler vencido hace ${alerta.dias_atraso} días · recargo est. ${formatoMoneda(alerta.interes_estimado)}`
      : 'Próximo a vencer';

  // Centro de alertas: solo excepciones críticas.
  // - Mora efectiva del mes (saldo pendiente con días de atraso). Los cobros
  //   solo "próximos a vencer" se excluyen: ya tienen su agenda abajo.
  // - Fin de vigencia del contrato (requiere gestión de renovación).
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
  const totalAlertas = alertasMora.length + alertasVencimiento.length;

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
            <div key={i} className="animate-pulse rounded-xl bg-white dark:bg-slate-900 p-5 shadow">
              <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-3 h-8 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
          ))}
        </div>
        <p className="mt-4 text-slate-500 dark:text-slate-400">Cargando panel...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
        <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </p>
      </div>
    );
  }

  const tarjetas = [
    {
      titulo: `Recaudado ${mesActual}`,
      valor: formatoMoneda(ingresosMes),
      icono: DollarSign,
      fondoIcono: 'bg-emerald-100 dark:bg-emerald-500/15',
      textoIcono: 'text-emerald-700 dark:text-emerald-400',
      detalle: `${cobrosMes.length} cobros del mes`,
      // Métrica macroeconómica: solo visible para ADMIN.
      soloAdmin: true,
    },
    {
      titulo: 'Ocupación',
      valor: `${porcentajeOcupacion}%`,
      icono: Home,
      fondoIcono: 'bg-sky-100 dark:bg-sky-500/15',
      textoIcono: 'text-emerald-700 dark:text-emerald-400',
      detalle: `${alquiladas} ocupadas · ${disponibles} disponibles`,
    },
    {
      titulo: 'Contratos activos',
      valor: String(contratosActivos),
      icono: FileText,
      fondoIcono: 'bg-amber-100 dark:bg-amber-500/15',
      textoIcono: 'text-amber-700 dark:text-amber-400',
      detalle: `${vencimientosProximos.length} por finalizar (30 días)`,
    },
    {
      titulo: 'A cuenta del mes',
      valor: String(estadoFinanciero.parcialesMes),
      icono: Banknote,
      fondoIcono: 'bg-violet-100 dark:bg-violet-500/15',
      textoIcono: 'text-violet-700 dark:text-violet-400',
      detalle:
        estadoFinanciero.parcialesMes === 0
          ? 'Sin saldos parciales'
          : `Pendiente ${formatoMoneda(estadoFinanciero.pendienteMes)}`,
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
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Panel de Control</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Resumen general de gestión y métricas del período actual ({mesActual})</p>
      </div>

      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 ${tarjetasVisibles.length > 2 ? 'lg:grid-cols-4' : 'lg:grid-cols-2'}`}>
        {tarjetasVisibles.map(({ titulo, valor, icono: Icono, fondoIcono, textoIcono, detalle }) => (
          <div key={titulo} className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span className={`rounded-lg p-2 ${fondoIcono}`}>
                <Icono size={20} className={textoIcono} />
              </span>
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{titulo}</p>
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100">{valor}</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{detalle}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => navigate('/pagos')}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white shadow-sm transition-all hover:bg-emerald-500"
        >
          <Banknote size={18} /> Registrar cobro
        </button>
        <button
          type="button"
          onClick={() => navigate('/contratos')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <PlusCircle size={18} /> Nuevo contrato
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm lg:col-span-2">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100">
              <Bell size={18} /> Centro de alertas
              {totalAlertas > 0 && (
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {totalAlertas}
                </span>
              )}
            </h2>
          </div>
          {totalAlertas === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-500 dark:text-slate-400">Sin alertas críticas pendientes.</p>
          ) : (
            <ul className="space-y-2 px-5 pb-5 pt-3">
              {alertasVencimiento.map((alerta) => (
                <li key={`c-${alerta.contrato_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800/60 px-3 py-2 text-sm">
                  <span className="text-slate-800 dark:text-slate-200">
                    Contrato #{alerta.contrato_id} · {direccionContrato({ propiedad_id: alerta.propiedad_id })} · {nombreInquilinoContrato({ inquilino_id: alerta.inquilino_id })} — {descripcionAlertaContrato(alerta)} (fin de vigencia {formatearFecha(alerta.fecha_fin)})
                  </span>
                  <span className={claseInsigniaSeveridad(alerta.severidad)}>
                    <AlertTriangle size={14} /> {alerta.severidad === 'roja' ? 'Finalizado' : 'Por finalizar'}
                  </span>
                </li>
              ))}
              {alertasMora.map((alerta) => (
                <li key={`p-${alerta.contrato_id}-${alerta.periodo}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800/60 px-3 py-2 text-sm">
                  <span className="text-slate-800 dark:text-slate-200">
                    Contrato #{alerta.contrato_id} · {direccionContrato({ propiedad_id: alerta.propiedad_id })} · {nombreInquilinoContrato({ inquilino_id: alerta.inquilino_id })} — {descripcionAlertaPago(alerta)} (saldo {formatoMoneda(alerta.saldo_pendiente)}, total est. {formatoMoneda(alerta.total_estimado)})
                  </span>
                  <span className={claseInsigniaSeveridad(alerta.severidad)}>
                    <AlertTriangle size={14} /> {alerta.severidad === 'roja' ? 'En mora' : 'Próximo'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Últimos cobros registrados</h2>
            <button
              type="button"
              onClick={() => navigate('/pagos')}
              className="whitespace-nowrap text-sm font-medium text-emerald-400 hover:underline"
            >
              Ver todos
            </button>
          </div>
          {ultimosPagos.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-500 dark:text-slate-400">Aún no hay pagos registrados.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-slate-200 dark:divide-slate-800/60 text-sm">
                <thead className=" bg-slate-100/80 dark:bg-slate-950/50">
                  <tr>
                    <th scope="col" className="w-20 px-5 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400"># Recibo</th>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Monto</th>
                    <th scope="col" className="w-28 px-3 py-2 text-center text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Estado</th>
                    <th scope="col" className="w-28 px-5 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                  {ultimosPagos.map((pago) => (
                    <tr key={pago.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="whitespace-nowrap px-5 py-2 font-bold text-slate-900 dark:text-slate-100">#{pago.id}</td>
                      <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{nombreLocatario(pago)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatoMoneda(pago.monto)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-center">
                        {estadoFinanciero.saldadoPorId[pago.id] ? (
                          <span className="inline-block rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400">
                            Total
                          </span>
                        ) : (
                          <span className="inline-block rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-400">
                            A cuenta
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-right text-slate-500 dark:text-slate-400">
                        {formatearFecha(pago.fecha_pago)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 shadow-sm">
          <div className="px-5 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Próximos vencimientos de alquileres</h2>
              <button
                type="button"
                onClick={() => navigate('/pagos')}
                className="whitespace-nowrap text-sm font-medium text-emerald-400 hover:underline"
              >
                Ver todos
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cobros de {periodoLegible(mesActual)} · fecha límite del pago mensual del alquiler
            </p>
          </div>
          {proximosCobros.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-slate-500 dark:text-slate-400">Sin cobros de alquiler próximos a vencer en el mes.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-slate-200 dark:divide-slate-800/60 text-sm">
                <thead className=" bg-slate-100/80 dark:bg-slate-950/50">
                  <tr>
                    <th scope="col" className="px-5 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Inmueble</th>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Vence el alquiler</th>
                    <th scope="col" className="w-32 px-5 py-2 text-center text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                  {proximosCobros.map((cobro) => (
                    <tr key={cobro.contrato_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="px-5 py-2 font-semibold text-slate-900 dark:text-slate-100">{cobro.propiedad_direccion}</td>
                      <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{cobro.inquilino_nombre}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {formatearFecha(cobro.fecha_vencimiento)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-center">
                        <span className="inline-block whitespace-nowrap rounded-full border border-sky-300 bg-sky-100 px-2.5 py-1 text-xs font-medium text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/60 dark:text-sky-400">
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
