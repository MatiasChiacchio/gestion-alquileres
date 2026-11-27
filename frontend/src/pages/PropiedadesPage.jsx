import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, SquarePen, Search, Trash, Wrench, X } from 'lucide-react';
import {
  archivarPropiedad,
  createPropiedad,
  deletePropiedad,
  getPropiedades,
  reactivarPropiedad,
  updateExpensasPropiedad,
  updatePropiedad,
} from '../api/propiedadService';
import { getPropietarios } from '../api/propietarioService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import FormularioPropiedad from '../components/propiedades/FormularioPropiedad.jsx';
import ModalEditarPropiedad from '../components/propiedades/ModalEditarPropiedad.jsx';
import BadgeEstado from '../components/ui/BadgeEstado.jsx';
import ActionMenu from '../components/ui/ActionMenu.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import { formatCurrency } from '../utils/formatters.js';
import {
  LONGITUD_MAX_LOCALIDAD,
  LONGITUD_MAX_MOTIVO_MANTENIMIENTO,
  LONGITUD_MAX_NUMERO_DEPTO,
  LONGITUD_MAX_PISO,
  LONGITUD_MAX_PROVINCIA,
  LONGITUD_MAX_TORRE,
  costoTotalMensual,
  errorMontoExpensas,
  esDepartamento,
  expensasNumericas,
  filtrarMontoPropiedad,
  formatearDireccionCompleta,
  tieneExpensas,
  valoresDeptoVacios,
} from '../utils/propiedades.js';

const valoresIniciales = { provincia: '', localidad: '', direccion: '', tipo: '', precio_base: '', propietario_id: '', ...valoresDeptoVacios };
const ESTADOS = ['disponible', 'alquilada', 'mantenimiento'];
const filtrarPrecioPositivo = filtrarMontoPropiedad;

const validarPropiedad = (datos) => {
  const fallos = {};
  const provincia = String(datos.provincia ?? '').trim();
  if (!provincia) fallos.provincia = 'La provincia es obligatoria.';
  else if (provincia.length > LONGITUD_MAX_PROVINCIA) fallos.provincia = `La provincia no puede superar ${LONGITUD_MAX_PROVINCIA} caracteres.`;
  const localidad = String(datos.localidad ?? '').trim();
  if (!localidad) fallos.localidad = 'La localidad es obligatoria.';
  else if (localidad.length > LONGITUD_MAX_LOCALIDAD) fallos.localidad = `La localidad no puede superar ${LONGITUD_MAX_LOCALIDAD} caracteres.`;
  if (!String(datos.direccion ?? '').trim()) fallos.direccion = 'La dirección es obligatoria.';
  if (!datos.tipo) fallos.tipo = 'Seleccioná un tipo de propiedad.';
  const precio = String(datos.precio_base ?? '').trim();
  if (precio === '') fallos.precio_base = 'El precio base es obligatorio.';
  else if (Number.isNaN(Number(precio)) || Number(precio) <= 0) {
    fallos.precio_base = 'El precio base debe ser mayor a 0.';
  }
  if (esDepartamento(datos.tipo)) {
    if (!String(datos.piso ?? '').trim()) fallos.piso = 'El piso es obligatorio para departamentos.';
    else if (String(datos.piso).trim().length > LONGITUD_MAX_PISO) fallos.piso = `El piso no puede superar ${LONGITUD_MAX_PISO} caracteres.`;
    if (!String(datos.numero_depto ?? '').trim()) fallos.numero_depto = 'El departamento/unidad es obligatorio.';
    else if (String(datos.numero_depto).trim().length > LONGITUD_MAX_NUMERO_DEPTO) fallos.numero_depto = `El departamento no puede superar ${LONGITUD_MAX_NUMERO_DEPTO} caracteres.`;
    if (String(datos.torre ?? '').trim().length > LONGITUD_MAX_TORRE) fallos.torre = `La torre no puede superar ${LONGITUD_MAX_TORRE} caracteres.`;
    const errExpensas = errorMontoExpensas(datos.expensas);
    if (errExpensas) fallos.expensas = errExpensas;
  }
  const motivo = String(datos.motivo_mantenimiento ?? '').trim();
  if (motivo.length > LONGITUD_MAX_MOTIVO_MANTENIMIENTO) {
    fallos.motivo_mantenimiento = `El motivo no puede superar ${LONGITUD_MAX_MOTIVO_MANTENIMIENTO} caracteres.`;
  }
  return fallos;
};

export default function PropiedadesPage() {
  const { isAdmin } = useAuth();
  const [propiedades, setPropiedades] = useState([]);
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

  const [propiedadEnEdicion, setPropiedadEnEdicion] = useState(null);
  const [formEdicion, setFormEdicion] = useState({ provincia: '', localidad: '', direccion: '', tipo: '', precio_base: '', estado: 'disponible', propietario_id: '', motivo_mantenimiento: '', ...valoresDeptoVacios });
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [erroresEdicion, setErroresEdicion] = useState({});
  const [guardandoExpensas, setGuardandoExpensas] = useState(false);
  const [feedbackExpensas, setFeedbackExpensas] = useState(null);
  const [eliminandoId, setEliminandoId] = useState(null);
  const [propiedadAEliminar, setPropiedadAEliminar] = useState(null);
  const [propiedadAArchivar, setPropiedadAArchivar] = useState(null);
  const [descartePendiente, setDescartePendiente] = useState(null);
  const [confirmarGuardadoEdicion, setConfirmarGuardadoEdicion] = useState(false);
  const [filtroTexto, setFiltroTexto] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('todos');
  const [filtroEstado, setFiltroEstado] = useState('todos');
  const filtroTextoDiferido = useDebounce(filtroTexto, 250);
  const [propietarios, setPropietarios] = useState([]);

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    Promise.all([
      getPropiedades(
        mostrarArchivados ? { incluir_inactivos: true } : {},
        { signal: controlador.signal },
      ),
      getPropietarios({}, { signal: controlador.signal }).catch(() => []),
    ])
      .then(([datos, datosPropietarios]) => {
        setPropiedades(Array.isArray(datos) ? datos : []);
        setPropietarios(Array.isArray(datosPropietarios) ? datosPropietarios : []);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer propiedades:', err);
        setError('No se pudieron cargar las propiedades. Verificá tu conexión e intentá nuevamente.');
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [mostrarArchivados, recargaTick]);

  const propietarioPorId = useMemo(
    () => Object.fromEntries((propietarios ?? []).filter(Boolean).map((p) => [p.id, p])),
    [propietarios],
  );

  const nombrePropietario = (propiedad) => {
    if (!propiedad) return null;
    if (propiedad.propietario_nombre) return propiedad.propietario_nombre;
    const candidato = propiedad.propietario_id != null ? propietarioPorId[propiedad.propietario_id] : null;
    return candidato?.nombre_completo ?? null;
  };

  const propiedadesFiltradas = useMemo(() => {
    const texto = filtroTextoDiferido.trim().toLowerCase();
    return propiedades.filter((propiedad) => {
      const coincideTexto =
        !texto ||
        String(propiedad.provincia ?? '').toLowerCase().includes(texto) ||
        String(propiedad.localidad ?? '').toLowerCase().includes(texto) ||
        String(propiedad.direccion ?? '').toLowerCase().includes(texto) ||
        formatearDireccionCompleta(propiedad).toLowerCase().includes(texto);
      const tipo = String(propiedad.tipo ?? '').toLowerCase();
      const coincideTipo =
        filtroTipo === 'todos' ||
        (filtroTipo === 'local' ? tipo.includes('local') : tipo === filtroTipo);
      const coincideEstado = filtroEstado === 'todos' || propiedad.estado === filtroEstado;
      return coincideTexto && coincideTipo && coincideEstado;
    });
  }, [propiedades, filtroTextoDiferido, filtroTipo, filtroEstado]);

  const paginacion = usePaginacion(propiedadesFiltradas, { porPagina: 10 });
  const filtrosActivos = filtroTexto.trim() !== '' || filtroTipo !== 'todos' || filtroEstado !== 'todos';

  const limpiarFiltros = () => {
    setFiltroTexto('');
    setFiltroTipo('todos');
    setFiltroEstado('todos');
    paginacion.resetear();
  };

  const insigniaEstadoPropiedad = (propiedad) => {
    if (propiedad?.activo === false) return <BadgeEstado tono="gris" texto="Archivado" />;
    const estado = propiedad?.estado;
    const motivo = String(propiedad?.motivo_mantenimiento ?? '').trim();
    if (estado === 'alquilada') return <BadgeEstado tono="verde" texto="alquilada" pulsante />;
    if (estado === 'disponible') return <BadgeEstado tono="azul" texto="disponible" />;
    if (estado === 'mantenimiento') {
      return (
        <span className="inline-flex flex-wrap items-center justify-center gap-1.5">
          <BadgeEstado tono="ambar" texto="mantenimiento" />
          {motivo && (
            <span
              title={`Motivo del mantenimiento: ${motivo}`}
              aria-label={`Motivo del mantenimiento: ${motivo}`}
              className="inline-flex max-w-40 items-center gap-1 truncate rounded-full border border-amber-800/60 bg-amber-950/40 px-2 py-0.5 text-[11px] font-medium text-amber-300"
            >
              <Wrench size={11} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{motivo}</span>
            </span>
          )}
        </span>
      );
    }
    return <BadgeEstado tono="gris" texto={estado ?? '—'} />;
  };

  const botonesAccion = (propiedad) => {
    const archivada = propiedad.activo === false;
    const deshabilitado = eliminandoId === propiedad.id;
    return (
      <ActionMenu
        etiquetaAria={`Abrir menú de acciones de ${propiedad.direccion}`}
        acciones={[
          {
            label: 'Editar',
            icon: <SquarePen size={16} />,
            onClick: () => abrirEdicion(propiedad),
            hidden: archivada,
          },
          {
            label: archivada ? 'Reactivar' : 'Archivar',
            icon: archivada ? <ArchiveRestore size={16} /> : <Archive size={16} />,
            onClick: () => setPropiedadAArchivar(propiedad),
            hidden: !isAdmin,
            disabled: deshabilitado,
          },
          {
            label: 'Eliminar',
            icon: <Trash size={16} />,
            onClick: () => setPropiedadAEliminar(propiedad),
            variant: 'danger',
            hidden: !isAdmin || archivada,
            disabled: deshabilitado,
          },
        ]}
      />
    );
  };

  const actualizarCampo = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'precio_base' || campo === 'expensas') valor = filtrarPrecioPositivo(valor);
    setFormulario((previo) => {
      const siguiente = { ...previo, [campo]: valor };
      if (campo === 'tipo' && !esDepartamento(valor)) {
        Object.assign(siguiente, valoresDeptoVacios);
      }
      return siguiente;
    });
    setErrores((previo) => {
      if (campo === 'expensas') {
        const mensaje = errorMontoExpensas(valor);
        const copia = { ...previo };
        if (mensaje) copia.expensas = mensaje;
        else delete copia.expensas;
        return copia;
      }
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const actualizarCampoEdicion = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'precio_base' || campo === 'expensas') valor = filtrarPrecioPositivo(valor);
    setFormEdicion((previo) => {
      const siguiente = { ...previo, [campo]: valor };
      if (campo === 'tipo' && !esDepartamento(valor)) {
        Object.assign(siguiente, valoresDeptoVacios);
      }
      if (campo === 'estado' && valor !== 'mantenimiento') {
        siguiente.motivo_mantenimiento = '';
      }
      return siguiente;
    });
    if (campo === 'expensas') setFeedbackExpensas(null);
    setErroresEdicion((previo) => {
      if (campo === 'expensas') {
        const mensaje = errorMontoExpensas(valor);
        const copia = { ...previo };
        if (mensaje) copia.expensas = mensaje;
        else delete copia.expensas;
        return copia;
      }
      if (campo === 'estado' && valor !== 'mantenimiento') {
        const copia = { ...previo };
        delete copia.motivo_mantenimiento;
        return copia;
      }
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
    formulario.provincia.trim() !== '' ||
    formulario.localidad.trim() !== '' ||
    formulario.direccion.trim() !== '' ||
    formulario.tipo !== '' ||
    String(formulario.precio_base) !== '' ||
    String(formulario.propietario_id ?? '') !== '' ||
    String(formulario.piso ?? '').trim() !== '' ||
    String(formulario.numero_depto ?? '').trim() !== '' ||
    String(formulario.torre ?? '').trim() !== '' ||
    String(formulario.expensas ?? '').trim() !== '';

  const hayCambiosEdicion = propiedadEnEdicion
    ? formEdicion.provincia !== (propiedadEnEdicion.provincia ?? '') ||
      formEdicion.localidad !== (propiedadEnEdicion.localidad ?? '') ||
      formEdicion.direccion !== (propiedadEnEdicion.direccion ?? '') ||
      (formEdicion.tipo ?? '') !== (propiedadEnEdicion.tipo ?? '') ||
      String(formEdicion.precio_base ?? '') !== String(propiedadEnEdicion.precio_base ?? '') ||
      formEdicion.estado !== (propiedadEnEdicion.estado ?? 'disponible') ||
      String(formEdicion.propietario_id ?? '') !== String(propiedadEnEdicion.propietario_id ?? '') ||
      String(formEdicion.piso ?? '') !== String(propiedadEnEdicion.piso ?? '') ||
      String(formEdicion.numero_depto ?? '') !== String(propiedadEnEdicion.numero_depto ?? '') ||
      String(formEdicion.torre ?? '') !== String(propiedadEnEdicion.torre ?? '') ||
      String(formEdicion.expensas ?? '') !== String(propiedadEnEdicion.expensas ?? '') ||
      String(formEdicion.motivo_mantenimiento ?? '').trim() !== String(propiedadEnEdicion.motivo_mantenimiento ?? '').trim()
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
    const fallos = validarPropiedad(formulario);
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;

    try {
      setGuardando(true);
      const esDepto = esDepartamento(formulario.tipo);
      await createPropiedad({
        provincia: formulario.provincia.trim(),
        localidad: formulario.localidad.trim(),
        direccion: formulario.direccion.trim(),
        tipo: formulario.tipo,
        precio_base: formulario.precio_base,
        propietario_id: String(formulario.propietario_id ?? '').trim() === '' ? null : Number(formulario.propietario_id),
        piso: esDepto ? String(formulario.piso ?? '').trim() : null,
        numero_depto: esDepto ? String(formulario.numero_depto ?? '').trim() : null,
        torre: esDepto && String(formulario.torre ?? '').trim() ? String(formulario.torre).trim() : null,
        expensas: esDepto && String(formulario.expensas ?? '').trim() ? String(formulario.expensas).trim() : null,
      });
      cerrarFormulario();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al crear propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorFormulario(mensajeBackend || 'No se pudo guardar la propiedad. Intentá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };

  const abrirEdicion = (propiedad) => {
    setPropiedadEnEdicion(propiedad);
    setFormEdicion({
      provincia: propiedad.provincia ?? '',
      localidad: propiedad.localidad ?? '',
      direccion: propiedad.direccion ?? '',
      tipo: propiedad.tipo ?? '',
      precio_base: propiedad.precio_base ?? '',
      estado: propiedad.estado ?? 'disponible',
      propietario_id: propiedad.propietario_id ?? '',
      piso: propiedad.piso ?? '',
      numero_depto: propiedad.numero_depto ?? '',
      torre: propiedad.torre ?? '',
      expensas: propiedad.expensas ?? '',
      motivo_mantenimiento: propiedad.motivo_mantenimiento ?? '',
    });
    setErrorEdicion(null);
    setErroresEdicion({});
    setFeedbackExpensas(null);
    setGuardandoExpensas(false);
  };

  const cerrarEdicion = () => {
    setPropiedadEnEdicion(null);
    setErrorEdicion(null);
    setErroresEdicion({});
    setGuardandoEdicion(false);
    setConfirmarGuardadoEdicion(false);
    setGuardandoExpensas(false);
    setFeedbackExpensas(null);
  };

  const manejarEnvioEdicion = (evento) => {
    evento.preventDefault();
    setErrorEdicion(null);
    const fallos = validarPropiedad(formEdicion);
    if (formEdicion.estado && !ESTADOS.includes(formEdicion.estado)) {
      fallos.estado = 'Seleccioná un estado válido.';
    }
    setErroresEdicion(fallos);
    if (Object.keys(fallos).length > 0) return;
    setConfirmarGuardadoEdicion(true);
  };

  const ejecutarActualizacionEdicion = async () => {
    if (!propiedadEnEdicion) return;
    setErrorEdicion(null);
    try {
      setGuardandoEdicion(true);
      const esDepto = esDepartamento(formEdicion.tipo);
      await updatePropiedad(propiedadEnEdicion.id, {
        provincia: formEdicion.provincia.trim(),
        localidad: formEdicion.localidad.trim(),
        direccion: formEdicion.direccion.trim(),
        tipo: formEdicion.tipo || null,
        precio_base: formEdicion.precio_base,
        estado: formEdicion.estado,
        propietario_id: String(formEdicion.propietario_id ?? '').trim() === '' ? null : Number(formEdicion.propietario_id),
        piso: esDepto ? String(formEdicion.piso ?? '').trim() || null : null,
        numero_depto: esDepto ? String(formEdicion.numero_depto ?? '').trim() || null : null,
        torre: esDepto && String(formEdicion.torre ?? '').trim() ? String(formEdicion.torre).trim() : null,
        expensas: esDepto && String(formEdicion.expensas ?? '').trim() ? String(formEdicion.expensas).trim() : null,
        motivo_mantenimiento:
          formEdicion.estado === 'mantenimiento'
            ? String(formEdicion.motivo_mantenimiento ?? '').trim() || null
            : null,
      });
      cerrarEdicion();
      solicitarRecarga();
    } catch (err) {
      console.error('Error al actualizar propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setErrorEdicion(mensajeBackend || 'No se pudo actualizar la propiedad. Intentá de nuevo.');
      setConfirmarGuardadoEdicion(false);
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const guardarExpensasRapido = async () => {
    if (!propiedadEnEdicion || guardandoExpensas) return;
    const mensaje = errorMontoExpensas(formEdicion.expensas);
    if (mensaje) {
      setErroresEdicion((previo) => ({ ...previo, expensas: mensaje }));
      return;
    }
    try {
      setGuardandoExpensas(true);
      setFeedbackExpensas(null);
      const actualizada = await updateExpensasPropiedad(
        propiedadEnEdicion.id,
        String(formEdicion.expensas ?? '').trim() || '0',
      );
      setPropiedadEnEdicion((previa) => (previa ? { ...previa, ...actualizada } : previa));
      setFormEdicion((previa) => ({ ...previa, expensas: actualizada.expensas ?? '' }));
      setFeedbackExpensas({
        tipo: 'ok',
        mensaje: 'Expensas actualizadas. Los cobros pendientes toman el nuevo valor; los pagos ya registrados no se modifican.',
      });
      solicitarRecarga();
    } catch (err) {
      console.error('Error al actualizar expensas:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setFeedbackExpensas({
        tipo: 'error',
        mensaje: mensajeBackend || 'No se pudieron actualizar las expensas. Intentá de nuevo.',
      });
    } finally {
      setGuardandoExpensas(false);
    }
  };

  const confirmarEliminar = async () => {
    if (!propiedadAEliminar) return;
    try {
      setEliminandoId(propiedadAEliminar.id);
      await deletePropiedad(propiedadAEliminar.id);
      setPropiedadAEliminar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al eliminar propiedad:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setPropiedadAEliminar(null);
      setAlerta({
        titulo: 'No se puede eliminar la propiedad',
        mensaje: mensajeBackend || 'No se pudo eliminar la propiedad. Intentá de nuevo.',
      });
    } finally {
      setEliminandoId(null);
    }
  };

  const confirmarArchivarOReactivar = async () => {
    if (!propiedadAArchivar) return;
    const estaArchivada = propiedadAArchivar.activo === false;
    try {
      setEliminandoId(propiedadAArchivar.id);
      if (estaArchivada) {
        await reactivarPropiedad(propiedadAArchivar.id);
      } else {
        await archivarPropiedad(propiedadAArchivar.id);
      }
      setPropiedadAArchivar(null);
      solicitarRecarga();
    } catch (err) {
      console.error('Error al cambiar estado de archivo de propiedad:', err);
      const mensaje = err.response?.data?.error || 'No se pudo completar la operación.';
      setPropiedadAArchivar(null);
      setAlerta({
        titulo: estaArchivada ? 'No se puede reactivar' : 'No se puede archivar',
        mensaje,
      });
    } finally {
      setEliminandoId(null);
    }
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-100">Propiedades Registradas</h1>
        <button
          type="button"
          onClick={() => (mostrarFormulario ? solicitarCerrarCreacion() : setMostrarFormulario(true))}
          className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
        >
          {mostrarFormulario ? 'Cancelar' : 'Nueva Propiedad'}
        </button>
      </div>

      {mostrarFormulario && (
        <FormularioPropiedad
          formulario={formulario}
          errores={errores}
          errorFormulario={errorFormulario}
          guardando={guardando}
          propietarios={propietarios}
          onCambiarCampo={actualizarCampo}
          onEnviar={manejarEnvio}
        />
      )}

      <div className="mt-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="relative min-w-52 flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={filtroTexto}
              onChange={(e) => { setFiltroTexto(e.target.value); paginacion.resetear(); }}
              placeholder="Buscar por provincia, localidad o dirección..."
              aria-label="Buscar propiedades por ubicación"
              className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
            />
          </div>
          <select
            value={filtroTipo}
            onChange={(e) => { setFiltroTipo(e.target.value); paginacion.resetear(); }}
            aria-label="Filtrar por tipo de inmueble"
            className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          >
            <option value="todos">Todos los tipos</option>
            <option value="departamento">Departamento</option>
            <option value="casa">Casa</option>
            <option value="local">Local</option>
            <option value="garage">Garage</option>
          </select>
          <select
            value={filtroEstado}
            onChange={(e) => { setFiltroEstado(e.target.value); paginacion.resetear(); }}
            aria-label="Filtrar por estado operativo"
            className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
          >
            <option value="todos">Todos los estados</option>
            <option value="disponible">Disponible</option>
            <option value="alquilada">Alquilada</option>
            <option value="mantenimiento">Mantenimiento</option>
          </select>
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
          {filtrosActivos && (
            <button
              type="button"
              onClick={limpiarFiltros}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
            >
              <X size={16} /> Limpiar filtros
            </button>
          )}
        </div>

        {!cargando && !error && propiedades.length > 0 && (
          <p className="mb-3 text-sm text-slate-400">
            Mostrando {propiedadesFiltradas.length} de {propiedades.length} propiedades
          </p>
        )}

        {cargando && <SkeletonTabla filas={6} columnas={6} etiqueta="Cargando propiedades…" />}
        {!cargando && error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
        {!cargando && !error && propiedades.length === 0 && <p>No hay propiedades registradas.</p>}
        {!cargando && !error && propiedades.length > 0 && propiedadesFiltradas.length === 0 && (
          <p>No se encontraron propiedades con los filtros seleccionados.</p>
        )}

        {!cargando && !error && propiedadesFiltradas.length > 0 && (
          <>
            <div
              role="region"
              aria-label="Listado de propiedades"
              tabIndex={0}
              className="hidden w-full overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
            >
              <table className="w-full divide-y divide-slate-800/40 text-sm">
                <thead className="bg-slate-950/40">
                  <tr className="divide-x divide-slate-700/40">
                    <th scope="col" className="min-w-[240px] px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Dirección</th>
                    <th scope="col" className="w-36 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Tipo</th>
                    <th scope="col" className="w-44 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-400">Propietario</th>
                    <th scope="col" className="w-36 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Precio base</th>
                    <th scope="col" className="w-40 px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-400">Estado</th>
                    <th scope="col" className="w-44 px-4 py-3 pr-6 text-right text-xs font-semibold uppercase tracking-wider text-slate-400">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {paginacion.itemsPagina.map((propiedad) => (
                    <tr key={propiedad.id} className={`border-b border-slate-800/70 last:border-b-0 transition-colors hover:bg-slate-800/30 ${propiedad.activo === false ? 'opacity-65' : ''}`}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-100">{formatearDireccionCompleta(propiedad)}</p>
                        <p className="text-xs text-slate-400">ID #{propiedad.id}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        {propiedad.tipo ? (
                          <span className="inline-block rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
                            {propiedad.tipo}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                        {nombrePropietario(propiedad) ?? <span className="text-xs text-slate-500">Sin asignar</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 pr-6 text-right font-bold tabular-nums text-slate-100">
                        <p className="m-0">{formatCurrency(propiedad.precio_base)}</p>
                        {tieneExpensas(propiedad) && (
                          <p className="m-0 mt-0.5 text-xs font-medium text-slate-400">
                            + {formatCurrency(expensasNumericas(propiedad))} expensas{' '}
                            <span className="font-bold text-emerald-400">
                              (Total: {formatCurrency(costoTotalMensual(propiedad))})
                            </span>
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        {insigniaEstadoPropiedad(propiedad)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 pr-6">
                        <div className="flex justify-end">{botonesAccion(propiedad)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 md:hidden">
              {paginacion.itemsPagina.map((propiedad) => (
                <div key={propiedad.id} className={`rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg ${propiedad.activo === false ? 'opacity-65' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-100">{formatearDireccionCompleta(propiedad)}</p>
                      <p className="text-xs text-slate-400">
                        {[propiedad.tipo, `ID #${propiedad.id}`].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-xs text-slate-400">
                        Propietario: {nombrePropietario(propiedad) ?? 'Sin asignar'}
                      </p>
                    </div>
                    {insigniaEstadoPropiedad(propiedad)}
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="m-0 font-bold tabular-nums text-slate-100">{formatCurrency(propiedad.precio_base)}</p>
                      {tieneExpensas(propiedad) && (
                        <p className="m-0 mt-0.5 text-xs font-medium text-slate-400">
                          + {formatCurrency(expensasNumericas(propiedad))} expensas{' '}
                          <span className="font-bold text-emerald-400">
                            (Total: {formatCurrency(costoTotalMensual(propiedad))})
                          </span>
                        </p>
                      )}
                    </div>
                    {botonesAccion(propiedad)}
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
              etiqueta="propiedades"
            />
          </>
        )}
      </div>

      <ModalEditarPropiedad
        propiedad={propiedadEnEdicion}
        formEdicion={formEdicion}
        erroresEdicion={erroresEdicion}
        errorEdicion={errorEdicion}
        guardandoEdicion={guardandoEdicion}
        guardandoExpensas={guardandoExpensas}
        feedbackExpensas={feedbackExpensas}
        propietarios={propietarios}
        onCambiarCampo={actualizarCampoEdicion}
        onGuardarExpensasRapido={guardarExpensasRapido}
        onEnviar={manejarEnvioEdicion}
        onSolicitarCerrar={solicitarCerrarEdicion}
      />

      <ConfirmModal
        isOpen={!!propiedadAArchivar}
        title={propiedadAArchivar?.activo === false ? 'Reactivar propiedad' : 'Archivar propiedad'}
        message={
          propiedadAArchivar
            ? propiedadAArchivar.activo === false
              ? `¿Reactivar la propiedad "${propiedadAArchivar.direccion}"?`
              : `¿Archivar lógicamente "${propiedadAArchivar.direccion}"? Conservará su historial y no aparecerá en nuevos contratos.`
            : ''
        }
        confirmText={propiedadAArchivar?.activo === false ? 'Reactivar' : 'Archivar'}
        cancelText="Cancelar"
        variant={propiedadAArchivar?.activo === false ? 'primary' : 'warning'}
        loading={propiedadAArchivar ? eliminandoId === propiedadAArchivar.id : false}
        onConfirm={confirmarArchivarOReactivar}
        onClose={() => { if (!eliminandoId) setPropiedadAArchivar(null); }}
      />

      <ConfirmModal
        isOpen={!!propiedadAEliminar}
        title="Eliminar propiedad"
        message={propiedadAEliminar ? `¿Eliminar la propiedad "${propiedadAEliminar.direccion}"? Esta acción no se puede deshacer y eliminará el registro de forma permanente.` : ''}
        confirmText="Eliminar"
        cancelText="Cancelar"
        variant="danger"
        loading={propiedadAEliminar ? eliminandoId === propiedadAEliminar.id : false}
        onConfirm={confirmarEliminar}
        onClose={() => { if (!eliminandoId) setPropiedadAEliminar(null); }}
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
