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
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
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
  // El texto se difiere: el filtro no se recalcula en cada pulsación.
  const busquedaDiferida = useDebounce(busqueda, 250);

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

  // Mapas de relaciones memoizados: son props de filas `memo` (TablaPagos) y
  // deben conservar identidad entre renders.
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

  const estadoPagoPorId = useMemo(
    () => calcularEstadoPagos(pagos, contratos, propiedades),
    [pagos, contratos, propiedades]
  );

  const pagosFiltrados = useMemo(() => {
    const porTexto = filtrarPagosPorTexto(pagos, busquedaDiferida, mapas, true);
    if (filtroEstado === 'todos') return porTexto;
    return porTexto.filter((pago) => {
      if (!pago) return false;
      const saldado = esPeriodoSaldado(estadoPagoPorId, pago?.id);
      return filtroEstado === 'total' ? saldado : !saldado;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagos, busquedaDiferida, filtroEstado, estadoPagoPorId, contratos, inquilinos, propiedades]);

  const paginacion = usePaginacion(pagosFiltrados, { porPagina: 10 });

  const totalSeleccion = useMemo(
    () => pagosFiltrados.reduce((acum, pago) => acum + (Number(pago?.monto) || 0), 0),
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
          <h1 className="inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-100">
            <History size={22} /> Historial de pagos
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Auditoría de pagos: filtrá por período o estado, con comprobante PDF, edición y baja.
          </p>
        </div>
        <Link
          to="/pagos"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 shadow-lg transition-all hover:bg-slate-800/80"
        >
          <ArrowLeft size={16} /> Volver a Cobros del Mes
        </Link>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-300">
          Período
          <input
            type="month"
            value={mes}
            onChange={(e) => setMes(e.target.value)}
            aria-label="Filtrar historial por mes"
            className="mt-1 block rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all [color-scheme:dark] focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          />
        </label>
        <button
          type="button"
          onClick={() => setMes('')}
          aria-pressed={mes === ''}
          title="Ver todos los meses sin restricción de período"
          className={`rounded-xl border px-3 py-2 text-sm font-medium transition-all ${mes === '' ? 'border-emerald-600 bg-emerald-600 text-white shadow-lg shadow-emerald-600/20' : 'border-slate-800/80 bg-slate-900/60 text-slate-300 hover:bg-slate-800/80'}`}
        >
          Todos los meses
        </button>
        <label className="text-sm text-slate-300">
          Estado
          <select
            value={filtroEstado}
            onChange={(e) => setFiltroEstado(e.target.value)}
            aria-label="Filtrar historial por estado financiero"
            className="mt-1 block rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all [color-scheme:dark] focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          >
            <option value="todos">Todos los estados</option>
            <option value="total">Cancelación total</option>
            <option value="cuenta">Pago a cuenta (con deuda)</option>
          </select>
        </label>
        <div className="relative min-w-52 flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={busqueda}
            onChange={(e) => { setBusqueda(e.target.value); paginacion.resetear(); }}
            placeholder="Buscar en el historial..."
            aria-label="Buscar en el historial"
            className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          />
        </div>
      </div>

      <div className="mt-4">
        {cargando && (
          <SkeletonTabla filas={8} columnas={9} etiqueta="Cargando historial de pagos…" />
        )}
        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-400">{error}</p>
        )}
        {!cargando && !error && (
          <>
            <p className="mb-3 text-sm text-slate-400">
              {mes === '' ? 'Todos los meses' : periodoLegible(mes)}
              {' · '}{pagosFiltrados.length} pago(s)
              {' · '}Total: <strong className="tabular-nums">{formatCurrency(totalSeleccion)}</strong>
            </p>
            {pagosFiltrados.length === 0 ? (
              <p className="text-sm text-slate-500">Sin pagos para los filtros seleccionados.</p>
            ) : (
              <TablaPagos
                lista={paginacion.itemsPagina}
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
              pagina={paginacion.pagina}
              totalPaginas={paginacion.totalPaginas}
              onCambiar={paginacion.irA}
              onAnterior={paginacion.anterior}
              onSiguiente={paginacion.siguiente}
              etiqueta="pagos"
            />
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
