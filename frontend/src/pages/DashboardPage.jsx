import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, DollarSign, FileText, Home, PlusCircle, Users } from 'lucide-react';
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

  const ultimosPagos = useMemo(
    () =>
      [...pagos]
        .sort((a, b) => String(b.fecha_pago ?? '').localeCompare(String(a.fecha_pago ?? '')) || (b.id ?? 0) - (a.id ?? 0))
        .slice(0, 5),
    [pagos]
  );

  const propiedadesDisponibles = useMemo(
    () => propiedades.filter((p) => p.estado === 'disponible').slice(0, 5),
    [propiedades]
  );

  const nombreLocatario = (pago) => {
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    return inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Contrato #${pago.contrato_id}`;
  };

  if (cargando) {
    return (
      <div className="p-5">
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
      <div className="p-5">
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-700">
          {error}
        </p>
      </div>
    );
  }

  const tarjetas = [
    { titulo: `Ingresos ${mesActual}`, valor: formatoMoneda(ingresosMes), icono: DollarSign, detalle: 'Cobros del mes' },
    { titulo: 'Ocupación', valor: `${alquiladas}/${totalPropiedades}`, icono: Home, detalle: `${disponibles} disponibles` },
    { titulo: 'Contratos vigentes', valor: String(contratosActivos), icono: FileText, detalle: 'En estado activo' },
    { titulo: 'Inquilinos', valor: String(inquilinos.length), icono: Users, detalle: 'Registrados' },
  ];

  return (
    <div className="space-y-6 p-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Panel de control</h1>
        <p className="text-sm text-gray-500">Resumen financiero y operativo del mes {mesActual}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tarjetas.map(({ titulo, valor, icono: Icono, detalle }) => (
          <div key={titulo} className="rounded-xl bg-white p-5 shadow">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-gray-500">{titulo}</p>
              <Icono size={20} className="text-gray-400" />
            </div>
            <p className="mt-2 text-3xl font-bold text-gray-900">{valor}</p>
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold text-gray-900">Últimos pagos registrados</h2>
          {ultimosPagos.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">Aún no hay pagos registrados.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {ultimosPagos.map((pago) => (
                <li key={pago.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium text-gray-900">{nombreLocatario(pago)}</p>
                    <p className="text-xs text-gray-500">
                      {pago.fecha_pago} · Período {pago.periodo}
                    </p>
                  </div>
                  <span className="font-bold text-gray-900">{formatoMoneda(pago.monto)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl bg-white p-5 shadow">
          <h2 className="text-lg font-semibold text-gray-900">Propiedades disponibles</h2>
          {propiedadesDisponibles.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">No hay unidades disponibles para alquilar.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {propiedadesDisponibles.map((propiedad) => (
                <li key={propiedad.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium text-gray-900">{propiedad.direccion}</p>
                    <p className="text-xs text-gray-500">{propiedad.tipo ?? 'Sin tipo'}</p>
                  </div>
                  <span className="font-bold text-gray-900">{formatoMoneda(propiedad.precio_base)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
