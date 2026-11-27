import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, SquarePen, ReceiptText, Search, Trash, X } from 'lucide-react';
import {
  archivarPropietario,
  createPropietario,
  deletePropietario,
  getPropietarios,
  reactivarPropietario,
  updatePropietario,
} from '../api/propietarioService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import PropietarioModal from '../components/PropietarioModal.jsx';
import RendicionMensualModal from '../components/RendicionMensualModal.jsx';
import ActionMenu from '../components/ui/ActionMenu.jsx';
import BadgeEstado from '../components/ui/BadgeEstado.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import { valoresInicialesPropietario } from '../utils/propietarios.js';

export default function PropietariosPage() {
  const { isAdmin } = useAuth();
  const [propietarios, setPropietarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [mostrarArchivados, setMostrarArchivados] = useState(false);
  const [recargaTick, setRecargaTick] = useState(0);

  const [modalAbierto, setModalAbierto] = useState(false);
  const [formulario, setFormulario] = useState(valoresInicialesPropietario);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  const [enEdicion, setEnEdicion] = useState(null);
  const [aEliminar, setAEliminar] = useState(null);
  const [aArchivar, setAArchivar] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [rendicionDe, setRendicionDe] = useState(null);

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    getPropietarios(
      mostrarArchivados ? { incluir_inactivos: true } : {},
      { signal: controlador.signal },
    )
      .then((datos) => {
        setPropietarios(Array.isArray(datos) ? datos : []);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer propietarios:', err);
        setError('No se pudieron cargar los propietarios. Verificá tu conexión e intentá nuevamente.');
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [mostrarArchivados, recargaTick]);

  const busquedaDiferida = useDebounce(busqueda, 250);

  const filtrados = useMemo(() => {
    const termino = busquedaDiferida.trim().toLowerCase();
    if (!termino) return propietarios;
    return propietarios.filter((p) =>
      [p.nombre_completo, p.dni_cuit, p.email, p.telefono, p.cbu_alias]
        .some((campo) => String(campo ?? '').toLowerCase().includes(termino)),
    );
  }, [propietarios, busquedaDiferida]);

  const paginacion = usePaginacion(filtrados, { porPagina: 10 });

  const abrirCrear = () => {
    setEnEdicion(null);
    setFormulario({ ...valoresInicialesPropietario });
    setErrorFormulario(null);
    setModalAbierto(true);
  };

  const abrirEdicion = (propietario) => {
    setEnEdicion(propietario);
    setFormulario({
      nombre_completo: propietario.nombre_completo ?? '',
      dni_cuit: propietario.dni_cuit ?? '',
      email: propietario.email ?? '',
      telefono: propietario.telefono ?? '',
      cbu_alias: propietario.cbu_alias ?? '',
      notas: propietario.notas ?? '',
    });
    setErrorFormulario(null);
    setModalAbierto(true);
  };

  const normalizarEnvio = (datos) => ({
    nombre_completo: String(datos.nombre_completo ?? '').trim(),
    dni_cuit: String(datos.dni_cuit ?? '').trim() || null,
    email: String(datos.email ?? '').trim() || null,
    telefono: String(datos.telefono ?? '').trim() || null,
    cbu_alias: String(datos.cbu_alias ?? '').trim() || null,
    notas: String(datos.notas ?? '').trim() || null,
  });

  const guardar = async () => {
    try {
      setGuardando(true);
      setErrorFormulario(null);
      if (enEdicion) {
        await updatePropietario(enEdicion.id, normalizarEnvio(formulario));
      } else {
        await createPropietario(normalizarEnvio(formulario));
      }
      setModalAbierto(false);
      setEnEdicion(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al guardar propietario:', err);
      setErrorFormulario(err.response?.data?.error || 'No se pudo guardar el propietario.');
    } finally {
      setGuardando(false);
    }
  };

  const confirmarEliminar = async () => {
    if (!aEliminar) return;
    try {
      setEliminandoId(aEliminar.id);
      await deletePropietario(aEliminar.id);
      setAEliminar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al eliminar propietario:', err);
      const mensaje = err.response?.data?.error || 'No se pudo eliminar el propietario.';
      setAEliminar(null);
      setAlerta({ titulo: 'No se puede eliminar el propietario', mensaje });
    } finally {
      setEliminandoId(null);
    }
  };

  const confirmarArchivarOReactivar = async () => {
    if (!aArchivar) return;
    const estaArchivado = aArchivar.activo === false;
    try {
      setEliminandoId(aArchivar.id);
      if (estaArchivado) {
        await reactivarPropietario(aArchivar.id);
      } else {
        await archivarPropietario(aArchivar.id);
      }
      setAArchivar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al cambiar estado de archivo del propietario:', err);
      const mensaje = err.response?.data?.error || 'No se pudo completar la operación.';
      setAArchivar(null);
      setAlerta({
        titulo: estaArchivado ? 'No se puede reactivar' : 'No se puede archivar',
        mensaje,
      });
    } finally {
      setEliminandoId(null);
    }
  };

  const accionesPropietario = (p) => {
    const archivado = p.activo === false;
    return (
      <ActionMenu
        etiquetaAria={`Abrir menú de acciones de ${p.nombre_completo}`}
        acciones={[
          {
            label: 'Rendición mensual',
            icon: <ReceiptText size={16} />,
            onClick: () => setRendicionDe(p),
          },
          {
            label: 'Editar datos',
            icon: <SquarePen size={16} />,
            onClick: () => abrirEdicion(p),
            hidden: archivado,
          },
          {
            label: archivado ? 'Reactivar' : 'Archivar',
            icon: archivado ? <ArchiveRestore size={16} /> : <Archive size={16} />,
            onClick: () => setAArchivar(p),
            hidden: !isAdmin,
            disabled: eliminandoId === p.id,
          },
          {
            label: 'Eliminar',
            icon: <Trash size={16} />,
            onClick: () => setAEliminar(p),
            variant: 'danger',
            hidden: !isAdmin || archivado,
            disabled: eliminandoId === p.id,
          },
        ]}
      />
    );
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Propietarios</h1>
        <button
          type="button"
          onClick={abrirCrear}
          className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
        >
          Nuevo Propietario
        </button>
      </div>

      <div className="mt-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="relative min-w-52 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); paginacion.resetear(); }}
              placeholder="Buscar por nombre, documento, email o teléfono..."
              aria-label="Buscar propietarios"
              className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800/80">
            <input
              type="checkbox"
              checked={mostrarArchivados}
              onChange={(e) => {
                setMostrarArchivados(e.target.checked);
                setCargando(true);
                paginacion.resetear();
              }}
              className="h-4 w-4 accent-emerald-600"
            />
            Mostrar archivados
          </label>
          {busqueda.trim() !== '' && (
            <button
              type="button"
              onClick={() => { setBusqueda(''); paginacion.resetear(); }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
            >
              <X size={16} /> Limpiar
            </button>
          )}
        </div>

        {!cargando && !error && propietarios.length > 0 && (
          <p className="mb-3 text-sm text-slate-400">
            Mostrando {filtrados.length} de {propietarios.length} propietarios
          </p>
        )}
        {cargando && (
          <SkeletonTabla
            filas={5}
            columnas={5}
            etiqueta="Cargando propietarios…"
          />
        )}
        {!cargando && error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
        {!cargando && !error && propietarios.length === 0 && <p>No hay propietarios registrados.</p>}

        {!cargando && !error && filtrados.length > 0 && (
          <>
            <div
              role="region"
              aria-label="Listado de propietarios"
              tabIndex={0}
              className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
            >
              <table className="w-full divide-y divide-slate-800/40 text-sm">
                <thead className="bg-slate-950/40">
                  <tr className="divide-x divide-slate-700/40">
                    <th scope="col" className="min-w-[220px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Propietario</th>
                    <th scope="col" className="w-36 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">DNI/CUIT</th>
                    <th scope="col" className="w-44 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Contacto</th>
                    <th scope="col" className="w-28 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Propiedades</th>
                    <th scope="col" className="w-52 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {paginacion.itemsPagina.map((p) => (
                    <tr key={p.id} className={`border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30 ${p.activo === false ? 'opacity-65' : ''}`}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-slate-100">{p.nombre_completo}</p>
                          {p.activo === false && <BadgeEstado tono="gris" texto="Archivado" />}
                        </div>
                        <p className="text-xs text-slate-400">ID #{p.id}{p.email ? ` · ${p.email}` : ''}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-300">{p.dni_cuit ?? '—'}</td>
                      <td className="px-4 py-3 text-slate-300">{p.telefono ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-center text-slate-300">{p.cantidad_propiedades ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 pr-6">
                        <div className="flex items-center justify-end">
                          {accionesPropietario(p)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 md:hidden">
              {paginacion.itemsPagina.map((p) => (
                <article key={p.id} className={`rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg ${p.activo === false ? 'opacity-65' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-slate-100">{p.nombre_completo}</p>
                        {p.activo === false && <BadgeEstado tono="gris" texto="Archivado" />}
                      </div>
                      <p className="text-xs text-slate-400">
                        ID #{p.id}{p.dni_cuit ? ` · ${p.dni_cuit}` : ''}
                      </p>
                      <p className="text-xs text-slate-400">
                        {[p.telefono, p.email].filter(Boolean).join(' · ') || 'Sin contacto'}
                      </p>
                      <p className="mt-1 text-xs text-slate-300">
                        Propiedades asignadas: <strong>{p.cantidad_propiedades ?? 0}</strong>
                      </p>
                    </div>
                    <div className="shrink-0">
                      {accionesPropietario(p)}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}

        {!cargando && !error && (
          <Paginacion
            pagina={paginacion.pagina}
            totalPaginas={paginacion.totalPaginas}
            onCambiar={paginacion.irA}
            onAnterior={paginacion.anterior}
            onSiguiente={paginacion.siguiente}
            etiqueta="propietarios"
          />
        )}
      </div>

      <PropietarioModal
        abierto={modalAbierto}
        titulo={enEdicion ? `Editar propietario #${enEdicion.id}` : 'Nuevo propietario'}
        valores={formulario}
        guardando={guardando}
        error={errorFormulario}
        onCambiar={setFormulario}
        onGuardar={guardar}
        onCerrar={() => { if (!guardando) { setModalAbierto(false); setEnEdicion(null); } }}
      />

      <RendicionMensualModal
        abierto={!!rendicionDe}
        propietario={rendicionDe}
        onCerrar={() => setRendicionDe(null)}
      />

      <ConfirmModal
        isOpen={!!aArchivar}
        title={aArchivar?.activo === false ? 'Reactivar propietario' : 'Archivar propietario'}
        message={
          aArchivar
            ? aArchivar.activo === false
              ? `¿Reactivar al propietario "${aArchivar.nombre_completo}" para poder asignarle nuevos inmuebles?`
              : `¿Archivar lógicamente a "${aArchivar.nombre_completo}"? Conservará su historial y no aparecerá en selectores activos.`
            : ''
        }
        confirmText={aArchivar?.activo === false ? 'Reactivar' : 'Archivar'}
        cancelText="Cancelar"
        variant={aArchivar?.activo === false ? 'primary' : 'warning'}
        loading={aArchivar ? eliminandoId === aArchivar.id : false}
        onConfirm={confirmarArchivarOReactivar}
        onClose={() => { if (!eliminandoId) setAArchivar(null); }}
      />

      <ConfirmModal
        isOpen={!!aEliminar}
        title="Eliminar propietario"
        message={aEliminar ? `¿Eliminar al propietario "${aEliminar.nombre_completo}"? Solo es posible si no tiene propiedades asignadas.` : ''}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={aEliminar ? eliminandoId === aEliminar.id : false}
        onConfirm={confirmarEliminar}
        onClose={() => { if (!eliminandoId) setAEliminar(null); }}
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
