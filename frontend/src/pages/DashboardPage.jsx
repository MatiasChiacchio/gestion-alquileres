import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, DollarSign, FileText, Home, PlusCircle } from 'lucide-react';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';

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

const claseInsigniaContrato = (estado) => {
  const base = 'inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold';
  if (estado === 'activo') return `${base} bg-green-100 text-green-800`;
  if (estado === 'finalizado') return `${base} bg-gray-100 text-gray-700`;
  return `${base} bg-red-100 text-red-800`;
};

export default function DashboardPage() {
  const navigate = useNavigate();
  const [propiedades, setPropiedades] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [pagos, setPagos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const mesActual = useMemo(() => mesActualLocal(), []);

  useEffect(() => {
    const cargar = async () => {
      try {
        setCargando(true);
        setError(null);
        const [datosPropiedades, datosInquilinos, datosContratos, datosPagos] = await Promise.all([
          getPropiedades(),
          getInquilinos(),
          getContratos(),
          getPagos(),
        ]);
        setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setContratos(Array.isArray(datosContratos) ? datosContratos : []);
        setPagos(Array.isArray(datosPagos) ? datosPagos : []);
      } catch (err) {
        console.error('Error al cargar el dashboard:', err);
        setError('No se pudo cargar el panel. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
      } finally {
        setCargando(false);
      }
    };
    cargar();
  }, []);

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

  // Estado financiero por pago (Total vs A cuenta) y agregados del mes, calculados localmente.
  const estadoFinanciero = useMemo(() => {
    const acumulado = {};
    cobrosMes.forEach((pago) => {
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      acumulado[clave] = (acumulado[clave] || 0) + (Number(pago.monto) || 0);
    });
    const saldadoPorId = {};
    let parciales = 0;
    let pendiente = 0;
    const yaContados = new Set();
    cobrosMes.forEach((pago) => {
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      const canon = Number(contratoPorId[pago.contrato_id]?.monto_mensual) || 0;
      const total = acumulado[clave] || 0;
      const saldado = canon > 0 && total >= canon;
      saldadoPorId[pago.id] = saldado;
      if (!saldado && canon > 0 && !yaContados.has(clave)) {
        yaContados.add(clave);
        parciales += 1;
        pendiente += canon - total;
      }
    });
    return { saldadoPorId, parcialesMes: parciales, pendienteMes: pendiente };
  }, [cobrosMes, contratoPorId]);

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

  const direccionContrato = (contrato) => propiedadPorId[contrato.propiedad_id]?.direccion ?? `ID ${contrato.propiedad_id}`;

  if (cargando) {
    return (
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-xl bg-white p-5 shadow">
              <div className="h-4 w-1/2 rounded bg-gray-200" />
              <div className="mt-3 h-8 w-3/4 rounded bg-gray-200" />
            </div>
          ))}
        </div>
        <p className="mt-4 text-gray-500">Cargando panel...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-700">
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
      fondoIcono: 'bg-green-100',
      textoIcono: 'text-green-700',
      detalle: `${cobrosMes.length} cobros del mes`,
    },
    {
      titulo: 'Ocupación',
      valor: `${porcentajeOcupacion}%`,
      icono: Home,
      fondoIcono: 'bg-blue-100',
      textoIcono: 'text-blue-700',
      detalle: `${alquiladas} ocupadas · ${disponibles} disponibles`,
    },
    {
      titulo: 'Contratos activos',
      valor: String(contratosActivos),
      icono: FileText,
      fondoIcono: 'bg-amber-100',
      textoIcono: 'text-amber-700',
      detalle: `${vencimientosProximos.length} por vencer (30 días)`,
    },
    {
      titulo: 'A cuenta del mes',
      valor: String(estadoFinanciero.parcialesMes),
      icono: Banknote,
      fondoIcono: 'bg-violet-100',
      textoIcono: 'text-violet-700',
      detalle:
        estadoFinanciero.parcialesMes === 0
          ? 'Sin saldos parciales'
          : `Pendiente ${formatoMoneda(estadoFinanciero.pendienteMes)}`,
    },
  ];

  return (
    <div className="w-full max-w-none space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Panel de Control</h1>
        <p className="text-sm text-gray-500">Resumen general de gestión y métricas del período actual ({mesActual})</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
        {tarjetas.map(({ titulo, valor, icono: Icono, fondoIcono, textoIcono, detalle }) => (
          <div key={titulo} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span className={`rounded-lg p-2 ${fondoIcono}`}>
                <Icono size={20} className={textoIcono} />
              </span>
              <p className="text-sm font-medium text-gray-500">{titulo}</p>
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-gray-900">{valor}</p>
            <p className="mt-1 text-xs text-gray-500">{detalle}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => navigate('/pagos')}
          className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 font-semibold text-white shadow hover:bg-green-700"
        >
          <Banknote size={18} /> Registrar cobro
        </button>
        <button
          type="button"
          onClick={() => navigate('/contratos')}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white shadow hover:bg-blue-700"
        >
          <PlusCircle size={18} /> Nuevo contrato
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="text-lg font-semibold text-gray-900">Últimos cobros registrados</h2>
            <button
              type="button"
              onClick={() => navigate('/pagos')}
              className="whitespace-nowrap text-sm font-medium text-blue-700 hover:underline"
            >
              Ver todos
            </button>
          </div>
          {ultimosPagos.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-gray-500">Aún no hay pagos registrados.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-gray-100 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th scope="col" className="w-20 px-5 py-2 text-left font-semibold text-gray-600"># Recibo</th>
                    <th scope="col" className="px-3 py-2 text-left font-semibold text-gray-600">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right font-semibold text-gray-600">Monto</th>
                    <th scope="col" className="w-28 px-3 py-2 text-center font-semibold text-gray-600">Estado</th>
                    <th scope="col" className="w-28 px-5 py-2 text-right font-semibold text-gray-600">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {ultimosPagos.map((pago) => (
                    <tr key={pago.id} className="hover:bg-gray-50">
                      <td className="whitespace-nowrap px-5 py-2 font-bold text-gray-900">#{pago.id}</td>
                      <td className="px-3 py-2 text-gray-800">{nombreLocatario(pago)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-bold tabular-nums text-gray-900">
                        {formatoMoneda(pago.monto)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-center">
                        {estadoFinanciero.saldadoPorId[pago.id] ? (
                          <span className="inline-block rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">
                            Total
                          </span>
                        ) : (
                          <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                            A cuenta
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-right text-gray-500">
                        {formatearFecha(pago.fecha_pago)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-2 px-5 pt-4">
            <h2 className="text-lg font-semibold text-gray-900">Próximos vencimientos</h2>
            <button
              type="button"
              onClick={() => navigate('/contratos')}
              className="whitespace-nowrap text-sm font-medium text-blue-700 hover:underline"
            >
              Ver todos
            </button>
          </div>
          {vencimientosProximos.length === 0 ? (
            <p className="px-5 pb-5 pt-3 text-sm text-gray-500">Sin contratos por vencer en los próximos 30 días.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full divide-y divide-gray-100 text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th scope="col" className="px-5 py-2 text-left font-semibold text-gray-600">Inmueble</th>
                    <th scope="col" className="px-3 py-2 text-left font-semibold text-gray-600">Inquilino</th>
                    <th scope="col" className="w-28 px-3 py-2 text-right font-semibold text-gray-600">Vence</th>
                    <th scope="col" className="w-32 px-5 py-2 text-center font-semibold text-gray-600">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {vencimientosProximos.slice(0, 5).map((contrato) => (
                    <tr key={contrato.id} className="hover:bg-gray-50">
                      <td className="px-5 py-2 font-semibold text-gray-900">{direccionContrato(contrato)}</td>
                      <td className="px-3 py-2 text-gray-800">{nombreInquilinoContrato(contrato)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-700">
                        {formatearFecha(contrato.fecha_fin)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2 text-center">
                        <span className={claseInsigniaContrato(contrato.estado)}>{contrato.estado}</span>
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
