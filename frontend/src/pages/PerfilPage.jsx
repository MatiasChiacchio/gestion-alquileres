import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Download,
  Loader2,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import { eliminarCuenta, exportarDatosCuenta } from '../api/authService';
import PasswordInput from '../components/PasswordInput.jsx';
import DialogoNativo from '../components/ui/DialogoNativo.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const entradaClase =
  'w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all [color-scheme:dark] ' +
  'focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';

const datoClase = 'text-sm text-slate-300';

export default function PerfilPage() {
  const { usuario, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const idTituloBaja = useId();
  const idDescripcionBaja = useId();

  const [descargando, setDescargando] = useState(false);
  const [mensajeExport, setMensajeExport] = useState('');
  const [errorExport, setErrorExport] = useState('');

  const [modalBaja, setModalBaja] = useState(false);
  const [password, setPassword] = useState('');
  const [errorBaja, setErrorBaja] = useState('');
  const [eliminando, setEliminando] = useState(false);

  const descargarDatos = async () => {
    setDescargando(true);
    setMensajeExport('');
    setErrorExport('');
    try {
      const { blob, filename } = await exportarDatosCuenta();
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = filename;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      URL.revokeObjectURL(url);
      setMensajeExport('Descarga generada. Revisá tu carpeta de descargas.');
    } catch (err) {
      console.error('Error al exportar los datos de la cuenta:', err);
      setErrorExport(
        err.response?.data?.error ||
          'No se pudieron descargar los datos. Intentá nuevamente.',
      );
    } finally {
      setDescargando(false);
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
          Consultá tus datos, descargá una copia y gestioná la privacidad de tu
          cuenta.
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
                Datos de la cuenta
              </h2>
              <p className="text-xs text-slate-400">Información de tu usuario</p>
            </div>
          </div>

          <dl className="mt-5 grid gap-3">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Nombre</dt>
              <dd className={datoClase}>{usuario?.nombre || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Usuario</dt>
              <dd className={datoClase}>{usuario?.username || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Correo</dt>
              <dd className={datoClase}>{usuario?.email || '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Rol</dt>
              <dd className={datoClase}>{usuario?.rol || '—'}</dd>
            </div>
          </dl>
        </section>

        <section
          aria-labelledby="privacidad-datos"
          className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-6 shadow-xl shadow-black/20"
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
            Podés descargar una copia de todos los datos de tu cuenta o
            solicitar su eliminación. También podés leer la{' '}
            <Link
              to="/privacidad"
              className="font-medium text-emerald-400 underline-offset-2 hover:text-emerald-300 hover:underline"
            >
              Política de Privacidad
            </Link>
            .
          </p>

          {isAdmin ? (
            <div className="mt-5 flex flex-col gap-3">
              <button
                type="button"
                onClick={descargarDatos}
                disabled={descargando}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition-all hover:bg-slate-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-wait disabled:opacity-60"
              >
                {descargando ? (
                  <Loader2 size={17} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download size={17} aria-hidden="true" />
                )}
                {descargando ? 'Generando descarga…' : 'Descargar mis datos'}
              </button>
              <button
                type="button"
                onClick={abrirBaja}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm font-medium text-rose-300 transition-all hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60"
              >
                <Trash2 size={17} aria-hidden="true" />
                Eliminar mi cuenta
              </button>
            </div>
          ) : (
            <p className="mt-4 rounded-xl border border-slate-700/80 bg-slate-950/40 p-3 text-xs leading-relaxed text-slate-400">
              Solo un administrador de la cuenta puede descargar todos los datos
              o eliminarla. Si necesitás ejercer estos derechos, contactá a la
              administración.
            </p>
          )}

          {mensajeExport && (
            <p role="status" className="mt-3 text-xs text-emerald-400">
              {mensajeExport}
            </p>
          )}
          {errorExport && (
            <p role="alert" className="mt-3 text-xs text-rose-400">
              {errorExport}
            </p>
          )}
        </section>
      </div>

      <p className="mt-6 text-xs leading-relaxed text-slate-500">
        La descarga incluye la cuenta, propiedades, propietarios, inquilinos,
        contratos y pagos. La eliminación es irreversible y borra en cascada
        todos esos registros.
      </p>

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
              <AlertTriangle size={20} />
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
