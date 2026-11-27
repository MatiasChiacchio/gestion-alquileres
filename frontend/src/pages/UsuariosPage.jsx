import { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, Pencil, Plus, Power, Search, ShieldCheck, UserRound, X } from 'lucide-react';
import {
  actualizarUsuario,
  cambiarEstadoUsuario,
  cambiarRolUsuario,
  createUsuario,
  getUsuarios,
  resetearClaveUsuario,
} from '../api/usuarioService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import BadgeEstado from '../components/ui/BadgeEstado.jsx';
import DialogoNativo from '../components/ui/DialogoNativo.jsx';
import SkeletonTabla from '../components/ui/SkeletonTabla.jsx';
import Paginacion from '../components/ui/Paginacion.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useDebounce from '../hooks/useDebounce.js';
import usePaginacion from '../hooks/usePaginacion.js';
import { formatearFecha } from '../utils/pagos.js';

const valoresIniciales = { nombre: '', email: '', username: '', password: '', rol: 'OPERADOR' };
const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const entradaClase =
  'w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all [color-scheme:dark] ' +
  'focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const etiquetaClase = 'mb-1 block text-sm font-medium text-slate-300';

const longitudMinimaPorRol = (rol) => (String(rol ?? '').toUpperCase() === 'ADMIN' ? 12 : 8);

const insigniaRol = (rol) => (
  rol === 'ADMIN'
    ? <BadgeEstado tono="violeta" texto="ADMIN" />
    : <BadgeEstado tono="azul" texto={rol ?? '—'} />
);

const insigniaEstadoUsuario = (activo) => (
  activo
    ? <BadgeEstado tono="verde" texto="Activo" pulsante />
    : <BadgeEstado tono="gris" texto="Inactivo" />
);

export default function UsuariosPage() {
  const idTituloCrear = useId();
  const idTituloClave = useId();
  const idTituloEditar = useId();
  const { usuario: usuarioActual } = useAuth();
  const [usuarios, setUsuarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [recargaTick, setRecargaTick] = useState(0);

  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [formulario, setFormulario] = useState(valoresIniciales);
  const [guardando, setGuardando] = useState(false);
  const [errorFormulario, setErrorFormulario] = useState(null);

  const [objetivoEstado, setObjetivoEstado] = useState(null);
  const [usuarioCambioRol, setUsuarioCambioRol] = useState(null);
  const [procesandoUsuario, setProcesandoUsuario] = useState(false);
  const [descartePendiente, setDescartePendiente] = useState(null);
  const [editandoClave, setEditandoClave] = useState(null);
  const [nuevaClave, setNuevaClave] = useState('');
  const [errorClave, setErrorClave] = useState(null);
  const [guardandoClave, setGuardandoClave] = useState(false);

  const [editandoUsuario, setEditandoUsuario] = useState(null);
  const [formEdicion, setFormEdicion] = useState({ nombre: '', username: '', email: '' });
  const [errorEdicion, setErrorEdicion] = useState(null);
  const [guardandoEdicion, setGuardandoEdicion] = useState(false);

  const solicitarRecarga = useCallback(() => {
    setCargando(true);
    setRecargaTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controlador = new AbortController();
    getUsuarios({ signal: controlador.signal })
      .then((datos) => {
        setUsuarios(Array.isArray(datos) ? datos : []);
        setError(null);
      })
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        console.error('Error al traer usuarios:', err);
        setError('No se pudieron cargar los usuarios.');
      })
      .finally(() => {
        setCargando(false);
      });
    return () => controlador.abort();
  }, [recargaTick]);

  const busquedaDiferida = useDebounce(busqueda, 250);
  const termino = busquedaDiferida.trim().toLowerCase();
  const usuariosFiltrados = termino
    ? usuarios.filter((u) =>
        [u.nombre, u.username, u.email, u.rol]
          .some((campo) => String(campo ?? '').toLowerCase().includes(termino)),
      )
    : usuarios;

  const paginacion = usePaginacion(usuariosFiltrados, { porPagina: 10 });

  const cerrarFormularioCreacion = () => {
    setMostrarFormulario(false);
    setFormulario(valoresIniciales);
    setErrorFormulario(null);
  };

  const hayCambiosCreacion =
    formulario.nombre.trim() !== '' ||
    formulario.email.trim() !== '' ||
    formulario.username.trim() !== '' ||
    formulario.password !== '' ||
    formulario.rol !== valoresIniciales.rol;

  const solicitarCerrarCreacion = () => {
    if (guardando) return;
    if (!hayCambiosCreacion) cerrarFormularioCreacion();
    else setDescartePendiente('crear');
  };

  const cerrarModalClave = () => {
    setEditandoClave(null);
    setNuevaClave('');
    setErrorClave(null);
  };

  const solicitarCerrarClave = () => {
    if (guardandoClave) return;
    if (nuevaClave === '') cerrarModalClave();
    else setDescartePendiente('clave');
  };

  const abrirEdicion = (usuario) => {
    setEditandoUsuario(usuario);
    setFormEdicion({
      nombre: usuario.nombre ?? '',
      username: usuario.username ?? '',
      email: usuario.email ?? '',
    });
    setErrorEdicion(null);
  };

  const cerrarModalEdicion = () => {
    setEditandoUsuario(null);
    setFormEdicion({ nombre: '', username: '', email: '' });
    setErrorEdicion(null);
  };

  const hayCambiosEdicion =
    editandoUsuario != null &&
    (formEdicion.nombre.trim() !== (editandoUsuario.nombre ?? '') ||
      formEdicion.username.trim() !== (editandoUsuario.username ?? '') ||
      formEdicion.email.trim() !== (editandoUsuario.email ?? ''));

  const solicitarCerrarEdicion = () => {
    if (guardandoEdicion) return;
    if (!hayCambiosEdicion) cerrarModalEdicion();
    else setDescartePendiente('editar');
  };

  const actualizarCampoEdicion = (campo) => (evento) => {
    setFormEdicion((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const manejarGuardarEdicion = async (evento) => {
    evento.preventDefault();
    if (!editandoUsuario) return;
    setErrorEdicion(null);
    const nombre = formEdicion.nombre.trim();
    const username = formEdicion.username.trim();
    const email = formEdicion.email.trim();
    if (!nombre || !username) {
      setErrorEdicion('Nombre y usuario son obligatorios.');
      return;
    }
    if (!PATRON_EMAIL.test(email)) {
      setErrorEdicion('El correo no tiene un formato válido.');
      return;
    }
    setGuardandoEdicion(true);
    try {
      const actualizado = await actualizarUsuario(editandoUsuario.id, { nombre, username, email });
      setUsuarios((previos) => previos.map((u) => (u.id === actualizado.id ? actualizado : u)));
      setEditandoUsuario(null);
      setErrorEdicion(null);
    } catch (err) {
      setErrorEdicion(err?.response?.data?.error ?? 'No se pudo actualizar el usuario.');
    } finally {
      setGuardandoEdicion(false);
    }
  };

  const confirmarDescarte = () => {
    if (descartePendiente === 'crear') cerrarFormularioCreacion();
    if (descartePendiente === 'clave') cerrarModalClave();
    if (descartePendiente === 'editar') cerrarModalEdicion();
    setDescartePendiente(null);
  };

  const actualizarCampo = (campo) => (evento) => {
    setFormulario((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const manejarCrear = async (evento) => {
    evento.preventDefault();
    setErrorFormulario(null);
    if (!formulario.nombre.trim() || !formulario.username.trim()) {
      setErrorFormulario('Nombre y usuario son obligatorios.');
      return;
    }
    if (!PATRON_EMAIL.test(formulario.email.trim())) {
      setErrorFormulario('El correo no tiene un formato válido.');
      return;
    }
    const min = longitudMinimaPorRol(formulario.rol);
    if (formulario.password.length < min) {
      setErrorFormulario(`La contraseña para ${formulario.rol} debe tener al menos ${min} caracteres.`);
      return;
    }
    setGuardando(true);
    try {
      await createUsuario({
        nombre: formulario.nombre.trim(),
        email: formulario.email.trim(),
        username: formulario.username.trim(),
        password: formulario.password,
        rol: formulario.rol,
      });
      setMostrarFormulario(false);
      setFormulario(valoresIniciales);
      solicitarRecarga();
    } catch (err) {
      setErrorFormulario(err?.response?.data?.error ?? 'No se pudo crear el usuario.');
    } finally {
      setGuardando(false);
    }
  };

  const confirmarCambiarRol = async () => {
    if (!usuarioCambioRol) return;
    const nuevoRol = usuarioCambioRol.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN';
    try {
      setProcesandoUsuario(true);
      await cambiarRolUsuario(usuarioCambioRol.id, nuevoRol);
      setUsuarioCambioRol(null);
      solicitarRecarga();
    } catch (err) {
      setUsuarioCambioRol(null);
      setAlerta({
        titulo: 'No se puede cambiar el rol',
        mensaje: err?.response?.data?.error ?? 'No se pudo cambiar el rol.',
      });
    } finally {
      setProcesandoUsuario(false);
    }
  };

  const confirmarCambioEstado = async () => {
    if (!objetivoEstado) return;
    try {
      setProcesandoUsuario(true);
      await cambiarEstadoUsuario(objetivoEstado.id, !objetivoEstado.activo);
      setObjetivoEstado(null);
      solicitarRecarga();
    } catch (err) {
      setObjetivoEstado(null);
      setAlerta({
        titulo: 'No se puede cambiar el estado',
        mensaje: err?.response?.data?.error ?? 'No se pudo cambiar el estado.',
      });
    } finally {
      setProcesandoUsuario(false);
    }
  };

  const manejarResetClave = async (evento) => {
    evento.preventDefault();
    if (!editandoClave) return;
    setErrorClave(null);
    const min = longitudMinimaPorRol(editandoClave.rol);
    if (nuevaClave.length < min) {
      setErrorClave(`La contraseña para ${editandoClave.rol} debe tener al menos ${min} caracteres.`);
      return;
    }
    setGuardandoClave(true);
    try {
      const nombreUsuario = editandoClave.nombre;
      await resetearClaveUsuario(editandoClave.id, nuevaClave);
      setEditandoClave(null);
      setNuevaClave('');
      setAlerta({
        titulo: 'Contraseña actualizada',
        mensaje: `Nueva clave asignada a "${nombreUsuario}". Sus sesiones previas fueron revocadas.`,
        variante: 'exito',
      });
    } catch (err) {
      setErrorClave(err?.response?.data?.error ?? 'No se pudo actualizar la clave.');
    } finally {
      setGuardandoClave(false);
    }
  };

  const botonesAccion = (usuario, compacto = false) => {
    const esPropia = usuarioActual?.id === usuario.id;
    if (esPropia) {
      return (
        <Link
          to="/perfil"
          title="Tus datos se editan desde Mi perfil"
          aria-label="Ir a Mi perfil para editar tus datos"
          className="inline-flex items-center gap-1 rounded p-1.5 text-xs text-emerald-400 transition-colors hover:bg-slate-800/60 hover:text-emerald-300"
        >
          <UserRound size={16} />
          Mi perfil
        </Link>
      );
    }
    const claseBase = compacto
      ? 'rounded p-1.5 disabled:opacity-50'
      : 'inline-flex items-center gap-1 rounded p-1.5 text-xs disabled:opacity-50';
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => abrirEdicion(usuario)}
          title="Editar datos del usuario"
          aria-label={`Editar datos de ${usuario.username}`}
          className={`${claseBase} text-sky-400 transition-colors hover:bg-slate-800/60 hover:text-sky-300`}
        >
          <Pencil size={16} />
          {!compacto && 'Editar'}
        </button>
        <button
          type="button"
          onClick={() => setUsuarioCambioRol(usuario)}
          disabled={esPropia}
          title={`Cambiar a ${usuario.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN'}`}
          aria-label={`Cambiar rol de ${usuario.username}`}
          className={compacto
            ? 'rounded p-1.5 text-violet-400 transition-colors hover:bg-slate-800/60 hover:text-violet-300 disabled:cursor-not-allowed disabled:opacity-40'
            : 'inline-flex items-center gap-1 rounded p-1.5 text-xs text-violet-400 transition-colors hover:bg-slate-800/60 hover:text-violet-300 disabled:cursor-not-allowed disabled:opacity-40'}
        >
          <ShieldCheck size={16} />
          {!compacto && 'Rol'}
        </button>
        <button
          type="button"
          onClick={() => setObjetivoEstado(usuario)}
          disabled={esPropia}
          title={usuario.activo ? 'Desactivar cuenta' : 'Activar cuenta'}
          aria-label={`${usuario.activo ? 'Desactivar' : 'Activar'} a ${usuario.username}`}
          className={`${claseBase} text-amber-400 transition-colors hover:bg-slate-800/60 hover:text-amber-300 disabled:cursor-not-allowed`}
        >
          <Power size={16} />
          {!compacto && (usuario.activo ? 'Desactivar' : 'Activar')}
        </button>
        <button
          type="button"
          onClick={() => { setEditandoClave(usuario); setNuevaClave(''); setErrorClave(null); }}
          title="Asignar nueva clave"
          aria-label={`Asignar clave a ${usuario.username}`}
          className={`${claseBase} text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-slate-100`}
        >
          <KeyRound size={16} />
          {!compacto && 'Clave'}
        </button>
      </div>
    );
  };

  return (
    <div className="w-full max-w-none px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-100">
            Gestión de Personal / Usuarios
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Mostrando {usuariosFiltrados.length} de {usuarios.length} usuarios
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setFormulario(valoresIniciales); setErrorFormulario(null); setMostrarFormulario(true); }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
        >
          <Plus size={16} />
          Nuevo Usuario
        </button>
      </div>

      <div className="relative mb-4">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
        <input
          type="search"
          value={busqueda}
          onChange={(e) => { setBusqueda(e.target.value); paginacion.resetear(); }}
          placeholder="Buscar por nombre, usuario, correo o rol…"
          aria-label="Buscar usuarios"
          className="w-full rounded-xl border border-slate-800 bg-slate-950/60 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all [color-scheme:dark] focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50"
        />
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      {cargando ? (
        <SkeletonTabla filas={5} columnas={7} etiqueta="Cargando usuarios…" />
      ) : (
        <>
          <div
            role="region"
            aria-label="Listado de usuarios"
            tabIndex={0}
            className="hidden overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-900/50 shadow-lg backdrop-blur-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 md:block"
          >
            <table className="w-full divide-y divide-slate-800/40 text-left text-sm">
              <thead className="bg-slate-950/40">
                <tr className="border-b border-slate-800/80 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <th scope="col" className="px-3 py-2.5 font-semibold">Nombre completo</th>
                  <th scope="col" className="w-28 px-3 py-2.5 font-semibold">Usuario</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Correo</th>
                  <th scope="col" className="w-28 px-3 py-2.5 font-semibold">Rol</th>
                  <th scope="col" className="w-24 px-3 py-2.5 font-semibold">Estado</th>
                  <th scope="col" className="w-28 px-3 py-2.5 font-semibold">Fecha de alta</th>
                  <th scope="col" className="w-44 px-3 py-2.5 font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {paginacion.itemsPagina.map((usuario) => (
                  <tr
                    key={usuario.id}
                    className="border-b border-slate-800/40 text-slate-200 tabular-nums transition-colors last:border-0 hover:bg-slate-800/30"
                  >
                    <td className="px-3 py-2.5 font-medium text-slate-100">{usuario.nombre}</td>
                    <td className="px-3 py-2.5 text-slate-300">{usuario.username}</td>
                    <td className="px-3 py-2.5 text-slate-300">{usuario.email ?? '-'}</td>
                    <td className="px-3 py-2.5">{insigniaRol(usuario.rol)}</td>
                    <td className="px-3 py-2.5">{insigniaEstadoUsuario(usuario.activo)}</td>
                    <td className="px-3 py-2.5 text-slate-300">{formatearFecha(usuario.creado_en)}</td>
                    <td className="px-3 py-2.5">{botonesAccion(usuario, true)}</td>
                  </tr>
                ))}
                {usuariosFiltrados.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-sm text-slate-400">
                      Sin usuarios para mostrar.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-2 md:hidden">
            {paginacion.itemsPagina.map((usuario) => (
              <article
                key={usuario.id}
                className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 shadow-lg"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium text-slate-100">{usuario.nombre}</p>
                  {insigniaEstadoUsuario(usuario.activo)}
                </div>
                <p className="mt-0.5 text-xs text-slate-400">@{usuario.username} · {usuario.email ?? '-'}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  {insigniaRol(usuario.rol)}
                  <span className="text-xs tabular-nums text-slate-400">Alta: {formatearFecha(usuario.creado_en)}</span>
                </div>
                <div className="mt-2 border-t border-slate-800/60 pt-2">
                  {botonesAccion(usuario)}
                </div>
              </article>
            ))}
            {usuariosFiltrados.length === 0 && (
              <p className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 text-center text-sm text-slate-400">
                Sin usuarios para mostrar.
              </p>
            )}
          </div>

          <Paginacion
            pagina={paginacion.pagina}
            totalPaginas={paginacion.totalPaginas}
            onCambiar={paginacion.irA}
            onAnterior={paginacion.anterior}
            onSiguiente={paginacion.siguiente}
            etiqueta="usuarios"
          />
        </>
      )}

      <DialogoNativo
        abierto={mostrarFormulario}
        onCerrar={cerrarFormularioCreacion}
        onSolicitudCierre={solicitarCerrarCreacion}
        etiquetaId={idTituloCrear}
        bloquearCierre={guardando}
      >
        <form
          onSubmit={manejarCrear}
          className="relative max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl"
        >
          <button
            type="button"
            onClick={solicitarCerrarCreacion}
            title="Cerrar"
            aria-label="Cerrar formulario"
            className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <X size={18} />
          </button>
          <h1 id={idTituloCrear} className="mb-4 text-base font-semibold text-slate-100">Nuevo Usuario</h1>
          {errorFormulario && (
            <p role="alert" className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {errorFormulario}
            </p>
          )}
          <label className={etiquetaClase} htmlFor="nuevo-nombre">Nombre completo</label>
          <input id="nuevo-nombre" type="text" value={formulario.nombre} onChange={actualizarCampo('nombre')} required className={`${entradaClase} mb-3`} />
          <label className={etiquetaClase} htmlFor="nuevo-email">Correo electrónico</label>
          <input id="nuevo-email" type="email" value={formulario.email} onChange={actualizarCampo('email')} required placeholder="ejemplo@gmail.com" className={`${entradaClase} mb-3`} />
          <label className={etiquetaClase} htmlFor="nuevo-usuario">Nombre de usuario</label>
          <input id="nuevo-usuario" type="text" value={formulario.username} onChange={actualizarCampo('username')} required className={`${entradaClase} mb-3`} />
          <label className={etiquetaClase} htmlFor="nueva-clave-emp">Contraseña inicial</label>
          <PasswordInput id="nueva-clave-emp" autoComplete="new-password" value={formulario.password} onChange={actualizarCampo('password')} required minLength={longitudMinimaPorRol(formulario.rol)} className={entradaClase} wrapperClassName="mb-3" />
          <label className={etiquetaClase} htmlFor="nuevo-rol">Rol</label>
          <select id="nuevo-rol" value={formulario.rol} onChange={actualizarCampo('rol')} className={`${entradaClase} mb-4`}>
            <option value="OPERADOR">OPERADOR</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <button
            type="submit"
            disabled={guardando}
            className="w-full rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {guardando ? 'Creando…' : 'Crear usuario'}
          </button>
        </form>
      </DialogoNativo>

      <ConfirmModal
        isOpen={!!objetivoEstado}
        title={objetivoEstado?.activo ? 'Desactivar cuenta' : 'Activar cuenta'}
        message={
          objetivoEstado
            ? objetivoEstado.activo
              ? `¿Desactivar a "${objetivoEstado.nombre}"? No podrá iniciar sesión hasta reactivarlo. Esta acción afecta el acceso al sistema.`
              : `¿Reactivar a "${objetivoEstado.nombre}"? Volverá a poder iniciar sesión.`
            : ''
        }
        confirmText={objetivoEstado?.activo ? 'Desactivar' : 'Activar'}
        cancelText="Cancelar"
        variant="danger"
        loading={procesandoUsuario}
        onConfirm={confirmarCambioEstado}
        onClose={() => { if (!procesandoUsuario) setObjetivoEstado(null); }}
      />

      <ConfirmModal
        isOpen={!!usuarioCambioRol}
        title="Cambiar rol de usuario"
        message={
          usuarioCambioRol
            ? `¿Cambiar el rol de "${usuarioCambioRol.nombre}" a ${usuarioCambioRol.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN'}? Esto modifica sus permisos en el sistema.`
            : ''
        }
        confirmText="Cambiar rol"
        cancelText="Cancelar"
        variant="danger"
        loading={procesandoUsuario}
        onConfirm={confirmarCambiarRol}
        onClose={() => { if (!procesandoUsuario) setUsuarioCambioRol(null); }}
      />

      <DialogoNativo
        abierto={Boolean(editandoClave)}
        onCerrar={cerrarModalClave}
        onSolicitudCierre={solicitarCerrarClave}
        etiquetaId={idTituloClave}
        bloquearCierre={guardandoClave}
      >
        {editandoClave && (
          <form
            onSubmit={manejarResetClave}
            className="max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl"
          >
            <h1 id={idTituloClave} className="mb-1 text-base font-semibold text-slate-100">Asignar nueva clave</h1>
            <p className="mb-4 text-sm text-slate-400">
              Empleado: {editandoClave.nombre} (@{editandoClave.username}) · Mínimo {longitudMinimaPorRol(editandoClave.rol)} caracteres
            </p>
            {errorClave && (
              <p role="alert" className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                {errorClave}
              </p>
            )}
            <label className={etiquetaClase} htmlFor="clave-asistida">Nueva contraseña</label>
            <PasswordInput
              id="clave-asistida"
              autoComplete="new-password"
              value={nuevaClave}
              onChange={(e) => setNuevaClave(e.target.value)}
              required
              minLength={longitudMinimaPorRol(editandoClave.rol)}
              className={entradaClase}
              wrapperClassName="mb-4"
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={solicitarCerrarClave}
                className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoClave}
                className="rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {guardandoClave ? 'Guardando…' : 'Asignar clave'}
              </button>
            </div>
          </form>
        )}
      </DialogoNativo>

      <DialogoNativo
        abierto={Boolean(editandoUsuario)}
        onCerrar={cerrarModalEdicion}
        onSolicitudCierre={solicitarCerrarEdicion}
        etiquetaId={idTituloEditar}
        bloquearCierre={guardandoEdicion}
      >
        {editandoUsuario && (
          <form
            onSubmit={manejarGuardarEdicion}
            className="relative max-h-[90vh] w-full overflow-y-auto rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl"
          >
            <button
              type="button"
              onClick={solicitarCerrarEdicion}
              title="Cerrar"
              aria-label="Cerrar edición"
              className="absolute right-3 top-3 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
            >
              <X size={18} />
            </button>
            <h1 id={idTituloEditar} className="mb-1 text-base font-semibold text-slate-100">Editar usuario</h1>
            <p className="mb-4 text-sm text-slate-400">Modificá los datos personales de &quot;{editandoUsuario.username}&quot;.</p>
            {errorEdicion && (
              <p role="alert" className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                {errorEdicion}
              </p>
            )}
            <label className={etiquetaClase} htmlFor="editar-nombre">Nombre completo</label>
            <input id="editar-nombre" type="text" value={formEdicion.nombre} onChange={actualizarCampoEdicion('nombre')} required disabled={guardandoEdicion} className={`${entradaClase} mb-3`} />
            <label className={etiquetaClase} htmlFor="editar-usuario">Nombre de usuario</label>
            <input id="editar-usuario" type="text" value={formEdicion.username} onChange={actualizarCampoEdicion('username')} required disabled={guardandoEdicion} className={`${entradaClase} mb-3`} />
            <label className={etiquetaClase} htmlFor="editar-email">Correo electrónico</label>
            <input id="editar-email" type="email" value={formEdicion.email} onChange={actualizarCampoEdicion('email')} required placeholder="ejemplo@gmail.com" disabled={guardandoEdicion} className={`${entradaClase} mb-4`} />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={solicitarCerrarEdicion}
                disabled={guardandoEdicion}
                className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-60"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoEdicion}
                className="rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {guardandoEdicion ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        )}
      </DialogoNativo>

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

      <ModalAlerta
        isOpen={!!alerta}
        titulo={alerta?.titulo}
        mensaje={alerta?.mensaje}
        variante={alerta?.variante}
        onClose={() => setAlerta(null)}
      />
    </div>
  );
}
