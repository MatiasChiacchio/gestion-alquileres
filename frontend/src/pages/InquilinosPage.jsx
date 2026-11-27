import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, SquarePen, MessageCircle, Search, Trash, X } from 'lucide-react';
import {
  archivarInquilino,
  createInquilino,
  deleteInquilino,
  getInquilinos,
  reactivarInquilino,
  updateInquilino,
} from '../api/inquilinoService';
import { getContratos } from '../api/contratoService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import BadgeEstado from '../components/ui/BadgeEstado.jsx';
import ActionMenu from '../components/ui/ActionMenu.jsx';
import DialogoNativo from '../components/ui/DialogoNativo.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import { estaProximoAVencer } from '../utils/vencimientos.js';
import { normalizarTelefonoAR } from '../utils/pagos.js';
import ModalAlerta from '../components/ModalAlerta.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';

const valoresIniciales = { nombre: '', apellido: '', dni: '', email: '', telefono: '' };
const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PATRON_NOMBRE_INVALIDO = /[^A-Za-zÁÉÍÓÚáéíóúÑñÜü\s]/g;

const filtrarDni = (valor) => String(valor ?? '').replace(/\D/g, '').slice(0, 8);
const filtrarTelefono = (valor) => String(valor ?? '').replace(/[^0-9+\s]/g, '');
const filtrarNombre = (valor) => String(valor ?? '').replace(PATRON_NOMBRE_INVALIDO, '');
const contarDigitos = (valor) => String(valor ?? '').replace(/\D/g, '').length;

const validarInquilino = (datos) => {
  const fallos = {};
  if (!String(datos.nombre ?? '').trim()) fallos.nombre = 'El nombre es obligatorio.';
  if (!String(datos.apellido ?? '').trim()) fallos.apellido = 'El apellido es obligatorio.';
  const dni = String(datos.dni ?? '').trim();
  if (!dni) fallos.dni = 'El DNI es obligatorio.';
  else if (!/^\d{7,8}$/.test(dni)) fallos.dni = 'El DNI debe tener entre 7 y 8 dígitos.';
  const email = String(datos.email ?? '').trim();
  if (email && !PATRON_EMAIL.test(email)) fallos.email = 'El email no tiene un formato válido.';
  const telefono = String(datos.telefono ?? '').trim();
  if (telefono && contarDigitos(telefono) < 8) fallos.telefono = 'El teléfono debe tener al menos 8 dígitos.';
  return fallos;
};

const CLASE_INPUT_BASE_INQUILINO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampoInquilino = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_INQUILINO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_INQUILINO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

export default function InquilinosPage() {
  const idTituloEdicion = useId();
  const { isAdmin } = useAuth();
  const [inquilinos, setInquilinos] = useState([]);
  const [contratos, setContratos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [mostrarArchivados, setMostrarArchivados] = useState(false);
  const [recargaTick, setRecargaTick] = useState(0);

  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);
  const [errores, setErrores] = useState({});

  const [inquilinoEnEdicion, setInquilinoEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState(valoresIniciales);
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [erroresEdicion, setErroresEdicion] = useState({});
  const [eliminandoId, setEliminandoId] = useState(null);
  const [inquilinoAEliminar, setInquilinoAEliminar] = useState(null);
  const [inquilinoAArchivar, setInquilinoAArchivar] = useState(null);
  const [descartePendiente, setDescartePendiente] = useState(null);
  const [confirmarGuardadoEdicion, setConfirmarGuardadoEdicion] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const busquedaDiferida = useDebounce(busqueda, 250);

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    Promise.all([
      getInquilinos(
        mostrarArchivados ? { incluir_inactivos: true } : {},
        { signal: controlador.signal },
      ),
      getContratos({}, { signal: controlador.signal }).catch(() => null),
    ])
      .then(([datosInquilinos, datosContratos]) => {
        setInquilinos(Array.isArray(datosInquilinos) ? datosInquilinos : []);
        setContratos(Array.isArray(datosContratos) ? datosContratos : null);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer inquilinos:', err);
        setError('No se pudieron cargar los inquilinos. Verificá tu conexión e intentá nuevamente.');
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [mostrarArchivados, recargaTick]);

  const inquilinosFiltrados = useMemo(() => {
    const termino = busquedaDiferida.trim().toLowerCase();
    if (!termino) return inquilinos;
    return inquilinos.filter((inquilino) =>
      [inquilino.nombre, inquilino.apellido, inquilino.dni, inquilino.email, inquilino.telefono]
        .some((campo) => String(campo ?? '').toLowerCase().includes(termino)),
    );
  }, [inquilinos, busquedaDiferida]);

  const paginacion = usePaginacion(inquilinosFiltrados, { porPagina: 10 });

  const enlaceWhatsApp = (telefono) => {
    const norm = normalizarTelefonoAR(telefono);
    return norm ? `https://wa.me/${norm}` : null;
  };

  const situacionPorInquilino = useMemo(() => {
    if (!Array.isArray(contratos)) return {};
    const mapa = {};
    contratos.forEach((contrato) => {
      if (contrato.estado !== 'activo') return;
      const porVencer = estaProximoAVencer(contrato.fecha_fin, 30);
      const previa = mapa[contrato.inquilino_id];
      if (!previa) mapa[contrato.inquilino_id] = porVencer ? 'porVencer' : 'alquilando';
      else if (porVencer) mapa[contrato.inquilino_id] = 'porVencer';
    });
    return mapa;
  }, [contratos]);

  const insigniaSituacion = (inquilino) => {
    if (inquilino.activo === false) return <BadgeEstado tono="gris" texto="Archivado" />;
    if (!Array.isArray(contratos)) return <span className="text-xs text-slate-500">—</span>;
    const situacion = situacionPorInquilino[inquilino.id];
    if (situacion === 'alquilando') return <BadgeEstado tono="verde" texto="Alquilando" pulsante />;
    if (situacion === 'porVencer') return <BadgeEstado tono="ambar" texto="Por finalizar" pulsante />;
    return <BadgeEstado tono="gris" texto="Sin contrato" />;
  };

  const botonesAccion = (inquilino) => {
    const archivado = inquilino.activo === false;
    const deshabilitado = eliminandoId === inquilino.id;
    const nombreCompleto = `${inquilino.nombre} ${inquilino.apellido}`;
    const wa = enlaceWhatsApp(inquilino.telefono);
    return (
      <ActionMenu
        etiquetaAria={`Abrir menú de acciones de ${nombreCompleto}`}
        acciones={[
          {
            label: 'Enviar WhatsApp',
            icon: <MessageCircle size={16} />,
            onClick: () => window.open(wa, '_blank', 'noopener,noreferrer'),
            hidden: !wa || archivado,
          },
          {
            label: 'Editar datos',
            icon: <SquarePen size={16} />,
            onClick: () => abrirEdicion(inquilino),
            hidden: archivado,
          },
          {
            label: archivado ? 'Reactivar' : 'Archivar',
            icon: archivado ? <ArchiveRestore size={16} /> : <Archive size={16} />,
            onClick: () => setInquilinoAArchivar(inquilino),
            hidden: !isAdmin,
            disabled: deshabilitado,
          },
          {
            label: 'Eliminar',
            icon: <Trash size={16} />,
            onClick: () => setInquilinoAEliminar(inquilino),
            variant: 'danger',
            hidden: !isAdmin || archivado,
            disabled: deshabilitado,
          },
        ]}
      />
    );
  };

  const busquedaActiva = busqueda.trim() !== '';

  const actualizarCampo = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'dni') valor = filtrarDni(valor);
    else if (campo === 'telefono') valor = filtrarTelefono(valor);
    else if (campo === 'nombre' || campo === 'apellido') valor = filtrarNombre(valor);
    setFormulario((previo) => ({ ...previo, [campo]: valor }));
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const actualizarCampoEdicion = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'dni') valor = filtrarDni(valor);
    else if (campo === 'telefono') valor = filtrarTelefono(valor);
    else if (campo === 'nombre' || campo === 'apellido') valor = filtrarNombre(valor);
    setFormEdicion((previo) => ({ ...previo, [campo]: valor }));
    setErroresEdicion((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const cerrarFormulario = () => {
    setMostrarFormulario(false);
    setFormulario(valoresIniciales);
    setErrorFormulario(null);
    setErrores({});
  };

  const hayCambiosCreacion =
    formulario.nombre.trim() !== '' ||
    formulario.apellido.trim() !== '' ||
    formulario.dni.trim() !== '' ||
    formulario.email.trim() !== '' ||
    formulario.telefono.trim() !== '';

  const hayCambiosEdicion = inquilinoEnEdicion
    ? formEdicion.nombre !== (inquilinoEnEdicion.nombre ?? '') ||
      formEdicion.apellido !== (inquilinoEnEdicion.apellido ?? '') ||
      formEdicion.dni !== (inquilinoEnEdicion.dni ?? '') ||
      formEdicion.email !== (inquilinoEnEdicion.email ?? '') ||
      formEdicion.telefono !== (inquilinoEnEdicion.telefono ?? '')
    : false;

  const solicitarCerrarCreacion = () => {
    if (!hayCambiosCreacion) cerrarFormulario();
    else setDescartePendiente('crear');
  };

  const solicitarCerrarEdicion = () => {
    if (guardandoEdicion) return;
    if (!hayCambiosEdicion) cerrarEdicion();
    else setDescartePendiente('editar');
  };

  const confirmarDescarte = () => {
    if (descartePendiente === 'crear') cerrarFormulario();
    if (descartePendiente === 'editar') cerrarEdicion();
    setDescartePendiente(null);
  };

  const manejarEnvio = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);
    const fallos = validarInquilino(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

    try {
      setGuardando(true);
      await createInquilino({
        nombre: formulario.nombre.trim(),
        apellido: formulario.apellido.trim(),
        dni: formulario.dni.trim(),
        email: formulario.email.trim() || null,
        telefono: formulario.telefono.trim() || null,
      });
      cerrarFormulario();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al crear inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar el inquilino. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const abrirEdicion = (inquilino) => {
    setInquilinoEnEdicion(inquilino);
    setFormEdicion({
      nombre: inquilino.nombre ?? '',
      apellido: inquilino.apellido ?? '',
      dni: inquilino.dni ?? '',
      email: inquilino.email ?? '',
      telefono: inquilino.telefono ?? '',
    });
    setErrorEdicion(null);
    setErroresEdicion({});
  };

  const cerrarEdicion = () => {
    setInquilinoEnEdicion(null);
    setErrorEdicion(null);
    setErroresEdicion({});
    setGuardandoEdicion(false);
    setConfirmarGuardadoEdicion(false);
  };

  const manejarEnvioEdicion = (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);
    const fallos = validarInquilino(formEdicion);
    setErroresEdicion(fallos);
    if (Object.keys(fallos).length > 0) return;
    setConfirmarGuardadoEdicion(true);
  };

  const ejecutarActualizacionEdicion = async () => {
    if (!inquilinoEnEdicion) return;
    setErrorEdicion(null);
    try {
      setGuardandoEdicion(true);
      await updateInquilino(inquilinoEnEdicion.id, {
        nombre: formEdicion.nombre.trim(),
        apellido: formEdicion.apellido.trim(),
        dni: formEdicion.dni.trim(),
        email: formEdicion.email.trim() || null,
        telefono: formEdicion.telefono.trim() || null,
      });
      cerrarEdicion();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al actualizar inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorEdicion(mensajeBackend || 'No se pudo actualizar el inquilino. Intentá de nuevo.');
      setConfirmarGuardadoEdicion(false);
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const confirmarEliminar = async () => {
    if (!inquilinoAEliminar) return;
    try {
      setEliminandoId(inquilinoAEliminar.id);
      await deleteInquilino(inquilinoAEliminar.id);
      setInquilinoAEliminar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al eliminar inquilino:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setInquilinoAEliminar(null);
      setAlerta({
        titulo: 'No se puede eliminar el inquilino',
        mensaje: mensajeBackend || 'No se pudo eliminar el inquilino. Intentá de nuevo.',
      });
    } finally {
      setEliminandoId(null);
    }
  };

  const confirmarArchivarOReactivar = async () => {
    if (!inquilinoAArchivar) return;
    const estaArchivado = inquilinoAArchivar.activo === false;
    try {
      setEliminandoId(inquilinoAArchivar.id);
      if (estaArchivado) {
        await reactivarInquilino(inquilinoAArchivar.id);
      } else {
        await archivarInquilino(inquilinoAArchivar.id);
      }
      setInquilinoAArchivar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al cambiar archivo del inquilino:', err);
      const mensaje = err.response?.data?.error || 'No se pudo completar la operación.';
      setInquilinoAArchivar(null);
      setAlerta({
        titulo: estaArchivado ? 'No se puede reactivar' : 'No se puede archivar',
        mensaje,
      });
    } finally {
      setEliminandoId(null);
    }
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Inquilinos</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? solicitarCerrarCreacion() : setMostrarFormulario(true))}
          className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
        >
          {mostrarFormulario ? 'Cancelar' : 'Nuevo Inquilino'}
        </button>
      </div>

      {mostrarFormulario && (
        <form
          onSubmit={manejarEnvio}
          className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
        >
          <label>
            Nombre
            <input
              type="text"
              value={formulario.nombre}
              onChange={actualizarCampo('nombre')}
              placeholder="Ej: Juan"
              aria-invalid={!!errores.nombre}
              className={claseCampoInquilino(!!errores.nombre)}
            />
            {errores.nombre && <p className="mt-1 text-xs text-rose-400">{errores.nombre}</p>}
          </label>
          <label>
            Apellido
            <input
              type="text"
              value={formulario.apellido}
              onChange={actualizarCampo('apellido')}
              placeholder="Ej: Pérez"
              aria-invalid={!!errores.apellido}
              className={claseCampoInquilino(!!errores.apellido)}
            />
            {errores.apellido && <p className="mt-1 text-xs text-rose-400">{errores.apellido}</p>}
          </label>
          <label>
            DNI
            <input
              type="text"
              inputMode="numeric"
              maxLength={8}
              value={formulario.dni}
              onChange={actualizarCampo('dni')}
              placeholder="Ej: 30123456"
              aria-invalid={!!errores.dni}
              className={claseCampoInquilino(!!errores.dni)}
            />
            {errores.dni && <p className="mt-1 text-xs text-rose-400">{errores.dni}</p>}
          </label>
          <label>
            Email
            <input
              type="email"
              value={formulario.email}
              onChange={actualizarCampo('email')}
              placeholder="Ej: juan@mail.com"
              aria-invalid={!!errores.email}
              className={claseCampoInquilino(!!errores.email)}
            />
            {errores.email && <p className="mt-1 text-xs text-rose-400">{errores.email}</p>}
          </label>
          <label>
            Teléfono
            <input
              type="text"
              inputMode="tel"
              value={formulario.telefono}
              onChange={actualizarCampo('telefono')}
              placeholder="Ej: 351-1234567"
              aria-invalid={!!errores.telefono}
              className={claseCampoInquilino(!!errores.telefono)}
            />
            {errores.telefono && <p className="mt-1 text-xs text-rose-400">{errores.telefono}</p>}
          </label>
          {errorFormulario && (
            <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
          )}
          <button
            type="submit"
            disabled={guardando}
            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : 'Guardar inquilino'}
          </button>
        </form>
      )}

      <div className="mt-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="relative min-w-52 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); paginacion.resetear(); }}
              placeholder="Buscar por nombre, apellido, DNI, email o teléfono..."
              aria-label="Buscar inquilinos"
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
          {busquedaActiva && (
            <button
              type="button"
              onClick={() => { setBusqueda(''); paginacion.resetear(); }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
            >
              <X size={16} /> Limpiar filtros
            </button>
          )}
        </div>

        {!cargando && !error && inquilinos.length > 0 && (
          <p className="mb-3 text-sm text-slate-400">
            Mostrando {inquilinosFiltrados.length} de {inquilinos.length} inquilinos
          </p>
        )}

        {cargando && (
          <SkeletonTabla filas={6} columnas={6} etiqueta="Cargando inquilinos…" />
        )}

        {!cargando && error && (
          <p role="alert" className="text-sm text-rose-400">{error}</p>
        )}

        {!cargando && !error && inquilinos.length === 0 && (
          <p>No hay inquilinos registrados.</p>
        )}

        {!cargando && !error && inquilinos.length > 0 && inquilinosFiltrados.length === 0 && (
          <p>No se encontraron inquilinos que coincidan con &lsquo;{busquedaDiferida.trim()}&rsquo;.</p>
        )}

        {!cargando && !error && inquilinosFiltrados.length > 0 && (
          <>
            <div
              role="region"
              aria-label="Listado de inquilinos"
              tabIndex={0}
              className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
            >
              <table className="w-full divide-y divide-slate-800/40 text-sm">
                <thead className="bg-slate-950/40">
                  <tr className="divide-x divide-slate-700/40">
                    <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Nombre y apellido</th>
                    <th scope="col" className="w-32 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">DNI</th>
                    <th scope="col" className="w-48 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Teléfono</th>
                    <th scope="col" className="min-w-[200px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Email</th>
                    <th scope="col" className="w-44 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Situación</th>
                    <th scope="col" className="w-44 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {paginacion.itemsPagina.map((inquilino) => (
                    <tr key={inquilino.id} className={`border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30 ${inquilino.activo === false ? 'opacity-65' : ''}`}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-100">{inquilino.nombre} {inquilino.apellido}</p>
                        <p className="text-xs text-slate-400">ID #{inquilino.id}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-300">{inquilino.dni}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-300">{inquilino.telefono ?? '—'}</td>
                      <td className="px-4 py-3 text-slate-400">{inquilino.email ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">{insigniaSituacion(inquilino)}</td>
                      <td className="whitespace-nowrap px-4 py-3 pr-6">
                        <div className="flex justify-end">{botonesAccion(inquilino)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 md:hidden">
              {paginacion.itemsPagina.map((inquilino) => (
                <div key={inquilino.id} className={`rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg ${inquilino.activo === false ? 'opacity-65' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-100">{inquilino.nombre} {inquilino.apellido}</p>
                      <p className="text-xs text-slate-400">DNI {inquilino.dni} · {inquilino.telefono ?? 'sin teléfono'}</p>
                      {inquilino.email && <p className="text-xs text-slate-400">{inquilino.email}</p>}
                    </div>
                    <div className="shrink-0">{insigniaSituacion(inquilino)}</div>
                  </div>
                  <div className="mt-2 flex items-center justify-end gap-2">
                    {botonesAccion(inquilino)}
                  </div>
                </div>
              ))}
            </div>

            <Paginacion
              pagina={paginacion.pagina}
              totalPaginas={paginacion.totalPaginas}
              onCambiar={paginacion.irA}
              onAnterior={paginacion.anterior}
              onSiguiente={paginacion.siguiente}
              etiqueta="inquilinos"
            />
          </>
        )}
      </div>

      <DialogoNativo
        abierto={Boolean(inquilinoEnEdicion)}
        onCerrar={cerrarEdicion}
        onSolicitudCierre={solicitarCerrarEdicion}
        etiquetaId={idTituloEdicion}
        bloquearCierre={guardandoEdicion}
      >
        {inquilinoEnEdicion && (
          <form
            onSubmit={manejarEnvioEdicion}
            className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
          >
            <h1 id={idTituloEdicion} className="m-0 text-lg font-semibold tracking-tight text-slate-100">Editar inquilino #{inquilinoEnEdicion.id}</h1>
            <label>
              Nombre
              <input
                type="text"
                value={formEdicion.nombre}
                onChange={actualizarCampoEdicion('nombre')}
                aria-invalid={!!erroresEdicion.nombre}
                className={claseCampoInquilino(!!erroresEdicion.nombre)}
              />
              {erroresEdicion.nombre && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.nombre}</p>}
            </label>
            <label>
              Apellido
              <input
                type="text"
                value={formEdicion.apellido}
                onChange={actualizarCampoEdicion('apellido')}
                aria-invalid={!!erroresEdicion.apellido}
                className={claseCampoInquilino(!!erroresEdicion.apellido)}
              />
              {erroresEdicion.apellido && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.apellido}</p>}
            </label>
            <label>
              DNI
              <input
                type="text"
                inputMode="numeric"
                maxLength={8}
                value={formEdicion.dni}
                onChange={actualizarCampoEdicion('dni')}
                aria-invalid={!!erroresEdicion.dni}
                className={claseCampoInquilino(!!erroresEdicion.dni)}
              />
              {erroresEdicion.dni && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.dni}</p>}
            </label>
            <label>
              Email
              <input
                type="email"
                value={formEdicion.email}
                onChange={actualizarCampoEdicion('email')}
                aria-invalid={!!erroresEdicion.email}
                className={claseCampoInquilino(!!erroresEdicion.email)}
              />
              {erroresEdicion.email && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.email}</p>}
            </label>
            <label>
              Teléfono
              <input
                type="text"
                inputMode="tel"
                value={formEdicion.telefono}
                onChange={actualizarCampoEdicion('telefono')}
                aria-invalid={!!erroresEdicion.telefono}
                className={claseCampoInquilino(!!erroresEdicion.telefono)}
              />
              {erroresEdicion.telefono && <p className="mt-1 text-xs text-rose-400">{erroresEdicion.telefono}</p>}
            </label>
            {errorEdicion && (
              <p role="alert" className="m-0 text-sm text-rose-400">{errorEdicion}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={solicitarCerrarEdicion}
                disabled={guardandoEdicion}
                className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoEdicion}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
              >
                {guardandoEdicion ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}
      </DialogoNativo>

      <ConfirmModal
        isOpen={!!inquilinoAArchivar}
        title={inquilinoAArchivar?.activo === false ? 'Reactivar inquilino' : 'Archivar inquilino'}
        message={
          inquilinoAArchivar
            ? inquilinoAArchivar.activo === false
              ? `¿Reactivar a "${inquilinoAArchivar.nombre} ${inquilinoAArchivar.apellido}" para poder vincularlo a nuevos contratos?`
              : `¿Archivar lógicamente a "${inquilinoAArchivar.nombre} ${inquilinoAArchivar.apellido}"? Conservará su historial y no aparecerá en selectores activos.`
            : ''
        }
        confirmText={inquilinoAArchivar?.activo === false ? 'Reactivar' : 'Archivar'}
        cancelText="Cancelar"
        variant={inquilinoAArchivar?.activo === false ? 'primary' : 'warning'}
        loading={inquilinoAArchivar ? eliminandoId === inquilinoAArchivar.id : false}
        onConfirm={confirmarArchivarOReactivar}
        onClose={() => { if (!eliminandoId) setInquilinoAArchivar(null); }}
      />

      <ConfirmModal
        isOpen={!!inquilinoAEliminar}
        title="Eliminar inquilino"
        message={inquilinoAEliminar ? `¿Eliminar al inquilino "${inquilinoAEliminar.nombre} ${inquilinoAEliminar.apellido}"? Esta acción no se puede deshacer y eliminará el registro de forma permanente.` : ''}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={inquilinoAEliminar ? eliminandoId === inquilinoAEliminar.id : false}
        onConfirm={confirmarEliminar}
        onClose={() => { if (!eliminandoId) setInquilinoAEliminar(null); }}
      />

      <ConfirmModal
        isOpen={!!descartePendiente}
        title="¿Descartar cambios?"
        message="Tienes información sin guardar que se perderá si sales ahora."
        confirmText="Descartar cambios"
        cancelText="Continuar editando"
        variant="warning"
        onConfirm={confirmarDescarte}
        onClose={() => setDescartePendiente(null)}
      />

      <ConfirmModal
        isOpen={confirmarGuardadoEdicion}
        title="¿Guardar cambios?"
        message="Se actualizará la información del registro en el sistema."
        confirmText="Guardar"
        cancelText="Seguir revisando"
        variant="primary"
        loading={guardandoEdicion}
        onConfirm={ejecutarActualizacionEdicion}
        onClose={() => { if (!guardandoEdicion) setConfirmarGuardadoEdicion(false); }}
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
