import { useEffect, useState } from 'react';
import { KeyRound, Plus, Power, Search, ShieldCheck, X } from 'lucide-react';
import {
  cambiarEstadoUsuario,
  cambiarRolUsuario,
  createUsuario,
  getUsuarios,
  resetearClaveUsuario,
} from '../api/usuarioService';
import ConfirmModal from '../components/ConfirmModal.jsx';
import ModalAlerta from '../components/ModalAlerta.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const valoresIniciales = { nombre: '', email: '', username: '', password: '', rol: 'OPERADOR' };
const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const entradaClase =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none ' +
  'focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 ' +
  'dark:text-slate-100 dark:focus:ring-emerald-500/40';
const etiquetaClase = 'mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300';

// YYYY-MM-DD (o ISO) -> DD/MM/YYYY sin desfase de zona horaria.
const formatearFecha = (fecha) => {
  const base = String(fecha ?? '').slice(0, 10);
  const [anio, mes, dia] = base.split('-');
  if (!anio || !mes || !dia) return '-';
  return `${dia}/${mes}/${anio}`;
};

const claseInsigniaRol = (rol) => {
  const base = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium';
  if (rol === 'ADMIN') {
    return `${base} border-violet-300 bg-violet-100 text-violet-800 dark:border-violet-800/60 dark:bg-violet-950/60 dark:text-violet-300`;
  }
  return `${base} border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
};

const claseInsigniaEstado = (activo) => {
  const base = 'inline-block whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium';
  if (activo) {
    return `${base} border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-400`;
  }
  return `${base} border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400`;
};

export default function UsuariosPage() {
  const { usuario: usuarioActual } = useAuth();
  const [usuarios, setUsuarios] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [alerta, setAlerta] = useState(null);
  const [busqueda, setBusqueda] = useState('');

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

  const cargarUsuarios = async () => {
    try {
      setCargando(true);
      setError(null);
      const datos = await getUsuarios();
      setUsuarios(Array.isArray(datos) ? datos : []);
    } catch (err) {
      console.error('Error al traer usuarios:', err);
      setError('No se pudieron cargar los usuarios.');
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarUsuarios();
  }, []);

  const termino = busqueda.trim().toLowerCase();
  const usuariosFiltrados = termino
    ? usuarios.filter((u) =>
        [u.nombre, u.username, u.email, u.rol]
          .some((campo) => String(campo ?? '').toLowerCase().includes(termino)),
      )
    : usuarios;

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
    if (!hayCambiosCreacion) cerrarFormularioCreacion();
    else setDescartePendiente('crear');
  };

  const cerrarModalClave = () => {
    setEditandoClave(null);
    setNuevaClave('');
    setErrorClave(null);
  };

  const solicitarCerrarClave = () => {
    if (nuevaClave === '') cerrarModalClave();
    else setDescartePendiente('clave');
  };

  const confirmarDescarte = () => {
    if (descartePendiente === 'crear') cerrarFormularioCreacion();
    if (descartePendiente === 'clave') cerrarModalClave();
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
    if (formulario.password.length < 6) {
      setErrorFormulario('La contraseña debe tener al menos 6 caracteres.');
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
      await cargarUsuarios();
    } catch (err) {
      setErrorFormulario(err?.response?.data?.error ?? 'No se pudo crear el usuario.');
    } finally {
      setGuardando(false);
    }
  };

  const solicitarCambiarRol = (usuario) => {
    setUsuarioCambioRol(usuario);
  };

  const confirmarCambiarRol = async () => {
    if (!usuarioCambioRol) return;
    const nuevoRol = usuarioCambioRol.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN';
    try {
      setProcesandoUsuario(true);
      await cambiarRolUsuario(usuarioCambioRol.id, nuevoRol);
      setUsuarioCambioRol(null);
      await cargarUsuarios();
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
      await cargarUsuarios();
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
    setErrorClave(null);
    if (nuevaClave.length < 6) {
      setErrorClave('La contraseña debe tener al menos 6 caracteres.');
      return;
    }
    setGuardandoClave(true);
    try {
      await resetearClaveUsuario(editandoClave.id, nuevaClave);
      setEditandoClave(null);
      setNuevaClave('');
      alert(`Nueva clave asignada a "${editandoClave.nombre}".`);
    } catch (err) {
      setErrorClave(err?.response?.data?.error ?? 'No se pudo actualizar la clave.');
    } finally {
      setGuardandoClave(false);
    }
  };

  const botonesAccion = (usuario, compacto = false) => {
    const esPropia = usuarioActual?.id === usuario.id;
    const claseBase = compacto
      ? 'rounded p-1.5 disabled:opacity-50'
      : 'inline-flex items-center gap-1 rounded p-1.5 text-xs disabled:opacity-50';
    return (
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => solicitarCambiarRol(usuario)}
          title={`Cambiar a ${usuario.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN'}`}
          aria-label={`Cambiar rol de ${usuario.username}`}
          className={`${claseBase} text-violet-700 hover:bg-slate-200 dark:text-violet-300 dark:hover:bg-slate-800`}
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
          className={`${claseBase} text-amber-700 hover:bg-slate-200 disabled:cursor-not-allowed dark:text-amber-300 dark:hover:bg-slate-800`}
        >
          <Power size={16} />
          {!compacto && (usuario.activo ? 'Desactivar' : 'Activar')}
        </button>
        <button
          type="button"
          onClick={() => { setEditandoClave(usuario); setNuevaClave(''); setErrorClave(null); }}
          title="Asignar nueva clave"
          aria-label={`Asignar clave a ${usuario.username}`}
          className={`${claseBase} text-gray-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800`}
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
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Gestión de Personal / Usuarios
          </h1>
          <p className="text-sm text-slate-500">
            Mostrando {usuariosFiltrados.length} de {usuarios.length} usuarios
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setFormulario(valoresIniciales); setErrorFormulario(null); setMostrarFormulario(true); }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 dark:hover:bg-emerald-500"
        >
          <Plus size={16} />
          Nuevo Usuario
        </button>
      </div>

      <div className="relative mb-4">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          placeholder="Buscar por nombre, usuario, correo o rol…"
          aria-label="Buscar usuarios"
          className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
        />
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </p>
      )}

      {cargando ? (
        <p className="text-sm text-slate-500">Cargando usuarios…</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-slate-900 md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/80 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                  <th className="px-3 py-2.5 font-medium">Nombre completo</th>
                  <th className="w-28 px-3 py-2.5 font-medium">Usuario</th>
                  <th className="px-3 py-2.5 font-medium">Correo</th>
                  <th className="w-28 px-3 py-2.5 font-medium">Rol</th>
                  <th className="w-24 px-3 py-2.5 font-medium">Estado</th>
                  <th className="w-28 px-3 py-2.5 font-medium">Fecha de alta</th>
                  <th className="w-44 px-3 py-2.5 font-medium">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {usuariosFiltrados.map((usuario) => (
                  <tr
                    key={usuario.id}
                    className="border-b border-slate-100 tabular-nums last:border-0 hover:bg-slate-50 dark:border-slate-800/60 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">{usuario.nombre}</td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{usuario.username}</td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{usuario.email ?? '-'}</td>
                    <td className="px-3 py-2.5"><span className={claseInsigniaRol(usuario.rol)}>{usuario.rol}</span></td>
                    <td className="px-3 py-2.5">
                      <span className={claseInsigniaEstado(usuario.activo)}>{usuario.activo ? 'Activo' : 'Inactivo'}</span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{formatearFecha(usuario.creado_en)}</td>
                    <td className="px-3 py-2.5">{botonesAccion(usuario, true)}</td>
                  </tr>
                ))}
                {usuariosFiltrados.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-sm text-slate-500">
                      Sin usuarios para mostrar.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-2 md:hidden">
            {usuariosFiltrados.map((usuario) => (
              <article
                key={usuario.id}
                className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800/80 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{usuario.nombre}</p>
                  <span className={claseInsigniaEstado(usuario.activo)}>{usuario.activo ? 'Activo' : 'Inactivo'}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">@{usuario.username} · {usuario.email ?? '-'}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className={claseInsigniaRol(usuario.rol)}>{usuario.rol}</span>
                  <span className="text-xs tabular-nums text-slate-500">Alta: {formatearFecha(usuario.creado_en)}</span>
                </div>
                <div className="mt-2 border-t border-slate-100 pt-2 dark:border-slate-800/60">
                  {botonesAccion(usuario)}
                </div>
              </article>
            ))}
            {usuariosFiltrados.length === 0 && (
              <p className="rounded-xl border border-slate-200 bg-white p-4 text-center text-sm text-slate-500 dark:border-slate-800/80 dark:bg-slate-900">
                Sin usuarios para mostrar.
              </p>
            )}
          </div>
        </>
      )}

      {mostrarFormulario && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Nuevo usuario"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) solicitarCerrarCreacion(); }}
        >
          <form
            onSubmit={manejarCrear}
            className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800/80 dark:bg-slate-900"
          >
            <button
              type="button"
              onClick={solicitarCerrarCreacion}
              title="Cerrar"
              aria-label="Cerrar formulario"
              className="absolute right-3 top-3 rounded p-1 text-gray-400 hover:bg-slate-200 hover:text-slate-600 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
            >
              <X size={18} />
            </button>
            <p className="mb-4 text-base font-semibold text-slate-900 dark:text-slate-100">Nuevo Usuario</p>
            {errorFormulario && (
              <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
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
            <PasswordInput id="nueva-clave-emp" autoComplete="new-password" value={formulario.password} onChange={actualizarCampo('password')} required minLength={6} className={entradaClase} wrapperClassName="mb-3" />
            <label className={etiquetaClase} htmlFor="nuevo-rol">Rol</label>
            <select id="nuevo-rol" value={formulario.rol} onChange={actualizarCampo('rol')} className={`${entradaClase} mb-4`}>
              <option value="OPERADOR">OPERADOR</option>
              <option value="ADMIN">ADMIN</option>
            </select>
            <button
              type="submit"
              disabled={guardando}
              className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-500"
            >
              {guardando ? 'Creando…' : 'Crear usuario'}
            </button>
          </form>
        </div>
      )}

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
            ? `¿Cambiar el rol de "${usuarioCambioRol.nombre}" a ${usuarioCambioRol.rol === 'ADMIN' ? 'OPERADOR' : 'ADMIN'}? Esto modifica sus permisos en el sistema. Esta acción afecta el acceso a funciones administrativas.`
            : ''
        }
        confirmText="Cambiar rol"
        cancelText="Cancelar"
        variant="danger"
        loading={procesandoUsuario}
        onConfirm={confirmarCambiarRol}
        onClose={() => { if (!procesandoUsuario) setUsuarioCambioRol(null); }}
      />

      {editandoClave && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Asignar nueva clave"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={(e) => { if (e.target === e.currentTarget) solicitarCerrarClave(); }}
        >
          <form
            onSubmit={manejarResetClave}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800/80 dark:bg-slate-900"
          >
            <p className="mb-1 text-base font-semibold text-slate-900 dark:text-slate-100">Asignar nueva clave</p>
            <p className="mb-4 text-sm text-slate-500">Empleado: {editandoClave.nombre} (@{editandoClave.username})</p>
            {errorClave && (
              <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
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
              minLength={6}
              className={entradaClase}
              wrapperClassName="mb-4"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={solicitarCerrarClave}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoClave}
                className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-500"
              >
                {guardandoClave ? 'Guardando…' : 'Asignar clave'}
              </button>
            </div>
          </form>
        </div>
      )}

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
        onClose={() => setAlerta(null)}
      />
    </div>
  );
}
