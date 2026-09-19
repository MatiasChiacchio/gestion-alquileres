import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, History, Search } from 'lucide-react';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { deletePago, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import ModalComprobante from '../components/ModalComprobante.jsx';
import ModalEditarPago from '../components/ModalEditarPago.jsx';
import TablaPagos from '../components/TablaPagos.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import {
  calcularEstadoPagos,
  esPeriodoSaldado,
  filtrarPagosPorTexto,
  periodoLegible,
} from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';

export default function PagosHistorialPage() {
  const { isAdmin } = useAuth();
  const [pagos, setPagos] = useState([]);
  const [contratos, setContratos] = useState([]);
  const [inquilinos, setInquilinos] = useState([]);
  const [propiedades, setPropiedades] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);

  const [mes, setMes] = useState('');
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const [busqueda, setBusqueda] = useState('');

  const [comprobante, setComprobante] = useState(null);
  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [pagoAEliminar, setPagoAEliminar] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);

  // El período se filtra en el servidor; estado y búsqueda son reactivos locales.
  const cargarHistorial = async (mesFiltro) => {
    try {
      setCargando(true);
      setError(null);
      const [datosPagos, datosContratos, datosInquilinos, datosPropiedades] = await Promise.all([
        getPagos(mesFiltro ? { periodo: mesFiltro } : {}),
        getContratos(),
        getInquilinos(),
        getPropiedades(),
      ]);
      setPagos(Array.isArray(datosPagos) ? datosPagos : []);
      setContratos(Array.isArray(datosContratos) ? datosContratos : []);
      setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
      setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
    } catch (err) {
      console.error('Error al traer historial de pagos:', err);
      setError('No se pudo cargar el historial. Verificá que el backend esté corriendo en http://127.0.0.1:5000.');
      setPagos([]);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarHistorial(mes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes]);

  const contratoPorId = Object.fromEntries(contratos.map((c) => [c.id, c]));
  const inquilinoPorId = Object.fromEntries(inquilinos.map((i) => [i.id, i]));
  const propiedadPorId = Object.fromEntries(propiedades.map((p) => [p.id, p]));
  const mapas = { contratoPorId, inquilinoPorId, propiedadPorId };

  const estadoPagoPorId = useMemo(
    () => calcularEstadoPagos(pagos, contratos),
    [pagos, contratos]
  );

  const pagosFiltrados = useMemo(() => {
    const porTexto = filtrarPagosPorTexto(pagos, busqueda, mapas, true);
    if (filtroEstado === 'todos') return porTexto;
    return porTexto.filter((pago) => {
      const saldado = esPeriodoSaldado(estadoPagoPorId, pago.id);
      return filtroEstado === 'total' ? saldado : !saldado;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagos, busqueda, filtroEstado, estadoPagoPorId, contratos, inquilinos, propiedades]);

  const totalSeleccion = useMemo(
    () => pagosFiltrados.reduce((acum, pago) => acum + (Number(pago.monto) || 0), 0),
    [pagosFiltrados]
  );

  const confirmarEliminar = async () => {
    if (!pagoAEliminar) return;
    try {
      setEliminandoId(pagoAEliminar.id);
      await deletePago(pagoAEliminar.id);
      setPagoAEliminar(null);
      await cargarHistorial(mes);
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
          <h1 className="inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            <History size={22} /> Historial de pagos
          </h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">
            Auditoría de pagos: filtrá por período o estado, con comprobante PDF, edición y baja.
          </p>
        </div>
        <Link
          to="/pagos"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-slate-300 shadow-sm transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/40"
        >
          <ArrowLeft size={16} /> Volver a Cobros del Mes
        </Link>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-700 dark:text-slate-300">
          Período
          <input
            type="month"
            value={mes}
            onChange={(e) => setMes(e.target.value)}
            aria-label="Filtrar historial por mes"
            className="mt-1 block rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
          />
        </label>
        <button
          type="button"
          onClick={() => setMes('')}
          aria-pressed={mes === ''}
          title="Ver todos los meses sin restricción de período"
          className={`rounded-lg border px-3 py-2 text-sm font-medium shadow-sm transition-colors ${mes === '' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-gray-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/40'}`}
        >
          Todos los meses
        </button>
        <label className="text-sm text-slate-700 dark:text-slate-300">
          Estado
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            aria-label="Filtrar historial por estado financiero"
            className="mt-1 block rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
          >
            <option value="todos">Todos los estados</option>
            <option value="total">Cancelación total</option>
            <option value="cuenta">Pago a cuenta (con deuda)</option>
          </select>
        </label>
        <div className="relative min-w-52 flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
          <input
            type="text"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar en el historial..."
            aria-label="Buscar en el historial"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900 py-2 pl-10 pr-4 text-sm shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:focus:ring-emerald-500/40"
          />
        </div>
      </div>

      <div className="mt-4">
        {cargando && <p>Cargando historial...</p>}
        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-400">{error}</p>
        )}
        {!cargando && !error && (
          <>
            <p className="mb-3 text-sm text-gray-500 dark:text-slate-400">
              {mes === '' ? 'Todos los meses' : periodoLegible(mes)}
              {' · '}{pagosFiltrados.length} pago(s)
              {' · '}Total: <strong className="tabular-nums">{formatCurrency(totalSeleccion)}</strong>
            </p>
            {pagosFiltrados.length === 0 ? (
              <p className="text-sm text-slate-500">Sin pagos para los filtros seleccionados.</p>
            ) : (
              <TablaPagos
                lista={pagosFiltrados}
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
          </>
        )}
      </div>

      {comprobante && (
        <ModalComprobante
          pago={comprobante.pago}
          inquilino={comprobante.inquilino}
          propiedad={comprobante.propiedad}
          onClose={() => setComprobante(null)}
        />
      )}

      {pagoEnEdicion && (
        <ModalEditarPago
          pago={pagoEnEdicion}
          onClose={() => setPagoEnEdicion(null)}
          onGuardado={() => { setPagoEnEdicion(null); cargarHistorial(mes); }}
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

      <ModalAlerta
        isOpen={!!alerta}
        titulo={alerta?.titulo}
        mensaje={alerta?.mensaje}
        onClose={() => setAlerta(null)}
      />
    </div>
  );
}
