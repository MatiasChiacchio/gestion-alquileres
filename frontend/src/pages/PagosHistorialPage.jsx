import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, RotateCcwClock, Search } from 'lucide-react';
import { getContratos } from '../api/contratoService';
import { getInquilinos } from '../api/inquilinoService';
import { anularPago, getPagos } from '../api/pagoService';
import { getPropiedades } from '../api/propiedadService';
import ModalAlerta from '../components/ModalAlerta.jsx';
import ModalComprobante from '../components/ModalComprobante.jsx';
import ModalEditarPago from '../components/ModalEditarPago.jsx';
import TablaPagos from '../components/TablaPagos.jsx';
import ModalAnularPago from '../components/pagos/ModalAnularPago.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import {
  calcularEstadoPagos,
  esDeposito,
  esPagoAnulado,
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
  const [incluirAnulados, setIncluirAnulados] = useState(false);
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const [busqueda, setBusqueda] = useState('');
  const busquedaDiferida = useDebounce(busqueda, 250);

  const [comprobante, setComprobante] = useState(null);
  const [pagoEnEdicion, setPagoEnEdicion] = useState(null);
  const [pagoAEliminar, setPagoAEliminar] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [recargaTick, setRecargaTick] = useState(0);

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    const filtros = {};
    if (mes) filtros.periodo = mes;
    if (incluirAnulados) filtros.incluir_anulados = true;
    Promise.all([
      getPagos(filtros, { signal: controlador.signal }),
      getContratos({}, { signal: controlador.signal }),
      getInquilinos({ incluir_inactivos: true }, { signal: controlador.signal }),
      getPropiedades({ incluir_inactivos: true }, { signal: controlador.signal }),
    ])
      .then(([datosPagos, datosContratos, datosInquilinos, datosPropiedades]) => {
        setPagos(Array.isArray(datosPagos) ? datosPagos : []);
        setContratos(Array.isArray(datosContratos) ? datosContratos : []);
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setPropiedades(Array.isArray(datosPropiedades) ? datosPropiedades : []);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer historial de pagos:', err);
        setError('No se pudo cargar el historial de pagos. Verificá tu conexión e intentá nuevamente.');
        setPagos([]);
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [mes, incluirAnulados, recargaTick]);

  const alCambiarMes = (nuevoMes) => {
    setMes(nuevoMes);
    setCargando(true);
    paginacion.resetear();
  };

  const alCambiarIncluirAnulados = (checked) => {
    setIncluirAnulados(checked);
    setCargando(true);
    paginacion.resetear();
  };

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
    [pagos, contratos, propiedades],
  );

  const pagosFiltrados = useMemo(() => {
    const porTexto = filtrarPagosPorTexto(pagos, busquedaDiferida, mapas, true);
    if (filtroEstado === 'todos') return porTexto;
    return porTexto.filter((pago) => {
      if (!pago || esDeposito(pago) || esPagoAnulado(pago)) return false;
      const saldado = esPeriodoSaldado(estadoPagoPorId, pago?.id);
      return filtroEstado === 'total' ? saldado : !saldado;
    });
  }, [pagos, busquedaDiferida, mapas, filtroEstado, estadoPagoPorId]);

  const paginacion = usePaginacion(pagosFiltrados, { porPagina: 10 });

  const totalSeleccion = useMemo(
    () =>
      pagosFiltrados
        .filter((pago) => !esPagoAnulado(pago))
        .reduce((acum, pago) => acum + (Number(pago?.monto) || 0), 0),
    [pagosFiltrados],
  );

  const confirmarAnulacion = async (motivo) => {
    if (!pagoAEliminar) return;
    try {
      setEliminandoId(pagoAEliminar.id);
      await anularPago(pagoAEliminar.id, motivo);
      setPagoAEliminar(null);
      solicitarRecarga();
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
          <h1 className="inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-100">
            <RotateCcwClock size={22} /> Historial de pagos
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Auditoría de pagos: filtrá por período, anulaciones o estado, con comprobante PDF y edición controlada.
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
            onChange={(e) => alCambiarMes(e.target.value)}
            aria-label="Filtrar historial por mes"
            className="mt-1 block rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all [color-scheme:dark] focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          />
        </label>
        <button
          type="button"
          onClick={() => alCambiarMes('')}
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
            onChange={(e) => { setFiltroEstado(e.target.value); paginacion.resetear(); }}
            aria-label="Filtrar historial por estado financiero"
            className="mt-1 block rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all [color-scheme:dark] focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          >
            <option value="todos">Todos los estados</option>
            <option value="total">Cancelación total</option>
            <option value="cuenta">Pago a cuenta (con deuda)</option>
          </select>
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800/80">
          <input
            type="checkbox"
            checked={incluirAnulados}
            onChange={(e) => alCambiarIncluirAnulados(e.target.checked)}
            className="h-4 w-4 accent-emerald-600"
          />
          Mostrar anulados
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
              {' · '}Total vigente: <strong className="tabular-nums">{formatCurrency(totalSeleccion)}</strong>
            </p>
            {pagosFiltrados.length === 0 ? (
              <p className="text-sm text-slate-400">Sin pagos para los filtros seleccionados.</p>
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
          onGuardado={() => { setPagoEnEdicion(null); solicitarRecarga(); }}
        />
      )}

      <ModalAnularPago
        pago={pagoAEliminar}
        anulando={pagoAEliminar ? eliminandoId === pagoAEliminar.id : false}
        onConfirmar={confirmarAnulacion}
        onCerrar={() => { if (!eliminandoId) setPagoAEliminar(null); }}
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
