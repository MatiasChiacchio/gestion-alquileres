import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  TriangleExclamationPoint,
  KeyRound,
  LoaderCircle,
  Save,
  ShieldCheck,
  Trash,
  UserRound,
} from 'lucide-react';
import { actualizarMiPerfil, cambiarMiClave, eliminarCuenta } from '../api/authService';
import PasswordInput from '../components/PasswordInput.jsx';
import DialogoNativo from '../components/ui/DialogoNativo.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const entradaClase =
  'w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all [color-scheme:dark] ' +
  'focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';

const etiquetaClase = 'mb-1 block text-sm font-medium text-slate-300';
const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const formVacioClaves = { actual: '', nueva: '', repetir: '' };

export default function PerfilPage() {
  const { usuario, isAdmin, logout, sincronizarSesion } = useAuth();
  const navigate = useNavigate();
  const idTituloBaja = useId();
  const idDescripcionBaja = useId();

  const [form, setForm] = useState({
    nombre: usuario?.nombre ?? '',
    username: usuario?.username ?? '',
    email: usuario?.email ?? '',
  });
  const [guardandoPerfil, setGuardandoPerfil] = useState(false);
  const [mensajePerfil, setMensajePerfil] = useState('');
  const [errorPerfil, setErrorPerfil] = useState('');

  const [claves, setClaves] = useState(formVacioClaves);
  const [guardandoClave, setGuardandoClave] = useState(false);
  const [mensajeClave, setMensajeClave] = useState('');
  const [errorClave, setErrorClave] = useState('');

  const [modalBaja, setModalBaja] = useState(false);
  const [password, setPassword] = useState('');
  const [errorBaja, setErrorBaja] = useState('');
  const [eliminando, setEliminando] = useState(false);

  const actualizarCampo = (campo) => (evento) => {
    setMensajePerfil('');
    setErrorPerfil('');
    setForm((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const actualizarCampoClave = (campo) => (evento) => {
    setMensajeClave('');
    setErrorClave('');
    setClaves((previo) => ({ ...previo, [campo]: evento.target.value }));
  };

  const manejarGuardarPerfil = async (evento) => {
    evento.preventDefault();
    setMensajePerfil('');
    setErrorPerfil('');
    const nombre = form.nombre.trim();
    const username = form.username.trim();
    const email = form.email.trim().toLowerCase();
    if (!nombre || !username) {
      setErrorPerfil('Nombre y usuario son obligatorios.');
      return;
    }
    if (!PATRON_EMAIL.test(email)) {
      setErrorPerfil('El correo no tiene un formato válido.');
      return;
    }
    setGuardandoPerfil(true);
    try {
      const actualizado = await actualizarMiPerfil({ nombre, username, email });
      sincronizarSesion({ usuario: actualizado });
      setForm({
        nombre: actualizado?.nombre ?? nombre,
        username: actualizado?.username ?? username,
        email: actualizado?.email ?? email,
      });
      setMensajePerfil('Tus datos se actualizaron correctamente.');
    } catch (err) {
      console.error('Error al actualizar el perfil:', err);
      setErrorPerfil(
        err.response?.data?.error || 'No se pudieron guardar los cambios.',
      );
    } finally {
      setGuardandoPerfil(false);
    }
  };

  const manejarCambiarClave = async (evento) => {
    evento.preventDefault();
    setMensajeClave('');
    setErrorClave('');
    const longitudMinima = isAdmin ? 12 : 8;
    if (!claves.actual) {
      setErrorClave('Ingresá tu contraseña actual.');
      return;
    }
    if (claves.nueva.length < longitudMinima) {
      setErrorClave(`La nueva contraseña debe tener al menos ${longitudMinima} caracteres.`);
      return;
    }
    if (claves.nueva !== claves.repetir) {
      setErrorClave('La nueva contraseña y su repetición no coinciden.');
      return;
    }
    setGuardandoClave(true);
    try {
      const { token, usuario: actualizado } = await cambiarMiClave(
        claves.actual,
        claves.nueva,
      );
      sincronizarSesion({ usuario: actualizado, token });
      setClaves(formVacioClaves);
      setMensajeClave('Contraseña actualizada. Tu sesión sigue activa.');
    } catch (err) {
      console.error('Error al cambiar la contraseña:', err);
      setErrorClave(
        err.response?.data?.error || 'No se pudo cambiar la contraseña.',
      );
    } finally {
      setGuardandoClave(false);
    }
  };

  const abrirBaja = () => {
    setPassword('');
    setErrorBaja('');
    setModalBaja(true);
  };

  const cerrarBaja = () => {
    if (eliminando) return;
    setModalBaja(false);
    setPassword('');
    setErrorBaja('');
  };

  const confirmarBaja = async () => {
    if (!password) {
      setErrorBaja('Ingresá tu contraseña actual para confirmar.');
      return;
    }
    setEliminando(true);
    setErrorBaja('');
    try {
      await eliminarCuenta(password);
      setModalBaja(false);
      await logout();
      navigate('/login?motivo=cuenta-eliminada', { replace: true });
    } catch (err) {
      console.error('Error al eliminar la cuenta:', err);
      setErrorBaja(
        err.response?.data?.error ||
          'No se pudo eliminar la cuenta. Intentá nuevamente.',
      );
    } finally {
      setEliminando(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 text-slate-100 sm:px-6">
      <header className="mb-6">
        <p className="text-xs font-medium uppercase tracking-wide text-emerald-400">
          Cuenta
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
          Mi perfil
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Actualizá tus datos personales, cambiá tu contraseña y gestioná la
          privacidad de tu cuenta.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        <section
          aria-labelledby="datos-cuenta"
          className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-xl shadow-black/20"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
              <UserRound size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="datos-cuenta" className="text-base font-semibold text-slate-100">
                Datos personales
              </h2>
              <p className="text-xs text-slate-400">
                Nombre, usuario y correo de contacto
              </p>
            </div>
          </div>

          <form onSubmit={manejarGuardarPerfil} className="mt-5 grid gap-3">
            <div>
              <label htmlFor="perfil-nombre" className={etiquetaClase}>
                Nombre completo
              </label>
              <input
                id="perfil-nombre"
                type="text"
                autoComplete="name"
                value={form.nombre}
                onChange={actualizarCampo('nombre')}
                disabled={guardandoPerfil}
                required
                className={entradaClase}
              />
            </div>
            <div>
              <label htmlFor="perfil-usuario" className={etiquetaClase}>
                Nombre de usuario
              </label>
              <input
                id="perfil-usuario"
                type="text"
                autoComplete="username"
                value={form.username}
                onChange={actualizarCampo('username')}
                disabled={guardandoPerfil}
                required
                className={entradaClase}
              />
            </div>
            <div>
              <label htmlFor="perfil-email" className={etiquetaClase}>
                Correo electrónico
              </label>
              <input
                id="perfil-email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={actualizarCampo('email')}
                disabled={guardandoPerfil}
                required
                placeholder="ejemplo@gmail.com"
                className={entradaClase}
              />
            </div>
            <p className="text-xs text-slate-500">
              Rol asignado: <span className="font-medium text-slate-300">{usuario?.rol || '—'}</span>.
              El rol y el estado de la cuenta los administra la persona a cargo
              del sistema.
            </p>

            {mensajePerfil && (
              <p role="status" className="text-xs text-emerald-400">
                {mensajePerfil}
              </p>
            )}
            {errorPerfil && (
              <p role="alert" className="text-xs text-rose-400">
                {errorPerfil}
              </p>
            )}

            <button
              type="submit"
              disabled={guardandoPerfil}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-wait disabled:opacity-60"
            >
              {guardandoPerfil ? (
                <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
              ) : (
                <Save size={17} aria-hidden="true" />
              )}
              {guardandoPerfil ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </form>
        </section>

        <section
          aria-labelledby="clave-cuenta"
          className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-xl shadow-black/20"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
              <KeyRound size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id="clave-cuenta" className="text-base font-semibold text-slate-100">
                Contraseña
              </h2>
              <p className="text-xs text-slate-400">
                Confirmá tu clave actual para cambiarla
              </p>
            </div>
          </div>

          <form onSubmit={manejarCambiarClave} className="mt-5 grid gap-3">
            <div>
              <label htmlFor="perfil-clave-actual" className={etiquetaClase}>
                Contraseña actual
              </label>
              <PasswordInput
                id="perfil-clave-actual"
                name="password_actual"
                autoComplete="current-password"
                value={claves.actual}
                onChange={actualizarCampoClave('actual')}
                disabled={guardandoClave}
                className={entradaClase}
              />
            </div>
            <div>
              <label htmlFor="perfil-clave-nueva" className={etiquetaClase}>
                Nueva contraseña
              </label>
              <PasswordInput
                id="perfil-clave-nueva"
                name="new_password"
                autoComplete="new-password"
                value={claves.nueva}
                onChange={actualizarCampoClave('nueva')}
                disabled={guardandoClave}
                minLength={isAdmin ? 12 : 8}
                className={entradaClase}
              />
            </div>
            <div>
              <label htmlFor="perfil-clave-repetir" className={etiquetaClase}>
                Repetir nueva contraseña
              </label>
              <PasswordInput
                id="perfil-clave-repetir"
                name="repetir_password"
                autoComplete="new-password"
                value={claves.repetir}
                onChange={actualizarCampoClave('repetir')}
                disabled={guardandoClave}
                minLength={isAdmin ? 12 : 8}
                className={entradaClase}
              />
            </div>

            {mensajeClave && (
              <p role="status" className="text-xs text-emerald-400">
                {mensajeClave}
              </p>
            )}
            {errorClave && (
              <p role="alert" className="text-xs text-rose-400">
                {errorClave}
              </p>
            )}

            <button
              type="submit"
              disabled={guardandoClave}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm font-medium text-emerald-300 transition-all hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-wait disabled:opacity-60"
            >
              {guardandoClave ? (
                <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
              ) : (
                <KeyRound size={17} aria-hidden="true" />
              )}
              {guardandoClave ? 'Actualizando…' : 'Cambiar contraseña'}
            </button>
          </form>
        </section>
      </div>

      <section
        aria-labelledby="privacidad-datos"
        className="mt-5 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-xl shadow-black/20"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
            <ShieldCheck size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 id="privacidad-datos" className="text-base font-semibold text-slate-100">
              Privacidad y datos
            </h2>
            <p className="text-xs text-slate-400">Derechos ARCO · Ley 25.326</p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-300">
          Podés solicitar una copia de los datos de tu cuenta escribiéndonos
          desde la{' '}
          <Link
            to="/privacidad"
            className="font-medium text-emerald-400 underline-offset-2 hover:text-emerald-300 hover:underline"
          >
            Política de Privacidad
          </Link>
          . Si sos administrador, también podés eliminar la cuenta y todos sus
          datos desde acá.
        </p>

        {isAdmin ? (
          <button
            type="button"
            onClick={abrirBaja}
            className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-300 transition-all hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
          >
            <Trash size={17} aria-hidden="true" />
            Eliminar mi cuenta
          </button>
        ) : (
          <p className="mt-4 rounded-xl border border-slate-700/80 bg-slate-950/40 p-3 text-xs leading-relaxed text-slate-400">
            Solo la persona administradora de la cuenta puede eliminarla. Si
            necesitás ejercer este derecho, contactá a la administración.
          </p>
        )}

        <p className="mt-4 text-xs leading-relaxed text-slate-500">
          La eliminación es irreversible y borra en cascada propiedades,
          propietarios, inquilinos, contratos y pagos.
        </p>
      </section>

      <DialogoNativo
        abierto={modalBaja}
        onCerrar={cerrarBaja}
        etiquetaId={idTituloBaja}
        descripcionId={idDescripcionBaja}
        rol="alertdialog"
        bloquearCierre={eliminando}
      >
        <div className="w-full rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-slate-100 shadow-2xl backdrop-blur-xl">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="shrink-0 rounded-full border border-rose-500/30 bg-rose-500/10 p-2 text-rose-400"
            >
              <TriangleExclamationPoint size={20} />
            </span>
            <div className="min-w-0">
              <h2 id={idTituloBaja} className="text-base font-semibold tracking-tight text-slate-100">
                Eliminar mi cuenta
              </h2>
              <p id={idDescripcionBaja} className="mt-1 text-sm leading-relaxed text-slate-300">
                Esta acción es irreversible. Se eliminarán la cuenta, los
                usuarios, propiedades, propietarios, inquilinos, contratos y
                pagos asociados. Para confirmar, ingresá tu contraseña actual.
              </p>
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="baja-password" className="mb-1 block text-sm font-medium text-slate-300">
              Contraseña actual
            </label>
            <PasswordInput
              id="baja-password"
              name="password"
              autoComplete="current-password"
              placeholder="Tu contraseña"
              value={password}
              onChange={(evento) => setPassword(evento.target.value)}
              disabled={eliminando}
              className={entradaClase}
            />
          </div>

          {errorBaja && (
            <p role="alert" className="mt-3 text-sm text-rose-400">
              {errorBaja}
            </p>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={cerrarBaja}
              disabled={eliminando}
              className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={confirmarBaja}
              disabled={eliminando}
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-rose-600/20 transition-all hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 disabled:cursor-wait disabled:opacity-50"
            >
              {eliminando ? 'Eliminando…' : 'Eliminar definitivamente'}
            </button>
          </div>
        </div>
      </DialogoNativo>
    </div>
  );
}
