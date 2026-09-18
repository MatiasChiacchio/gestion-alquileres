import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CircleAlert, CircleCheck, Wallet } from 'lucide-react';
import { restablecerClave } from '../api/authService';
import PasswordInput from '../components/PasswordInput.jsx';

const entradaClase =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none ' +
  'focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 ' +
  'dark:text-slate-100 dark:focus:ring-emerald-500/40';

export default function ResetPasswordPage() {
  const [parametros] = useSearchParams();
  const navigate = useNavigate();
  const token = parametros.get('token') ?? '';
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [exito, setExito] = useState('');
  const [error, setError] = useState('');

  const enviar = async (e) => {
    e.preventDefault();
    setError('');
    if (nueva !== confirmacion) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setEnviando(true);
    try {
      setExito(await restablecerClave(token, nueva));
      setTimeout(() => navigate('/login', { replace: true }), 2500);
    } catch (err) {
      setError(err?.response?.data?.error ?? 'El enlace es inválido o expiró. Solicitá uno nuevo.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <form
        onSubmit={enviar}
        className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800/80 dark:bg-slate-900"
      >
        <div className="mb-5 flex items-center gap-2.5">
          <span className="rounded-lg bg-emerald-500/15 p-2">
            <Wallet size={20} className="text-emerald-600 dark:text-emerald-400" />
          </span>
          <div>
            <p className="m-0 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">Nueva contraseña</p>
            <p className="text-xs text-slate-500">Elegí una clave de al menos 6 caracteres</p>
          </div>
        </div>
        {!token ? (
          <>
            <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <CircleAlert size={16} className="flex-shrink-0" />
              Enlace inválido: falta el token de recuperación.
            </p>
            <p className="text-center text-sm">
              <Link to="/login" className="text-emerald-700 hover:underline dark:text-emerald-400">
                Volver al login
              </Link>
            </p>
          </>
        ) : (
          <>
            {exito && (
              <p role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <CircleCheck size={16} className="flex-shrink-0" />
                {exito} Redirigiendo al login…
              </p>
            )}
            {error && (
              <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                <CircleAlert size={16} className="flex-shrink-0" />
                {error}
              </p>
            )}
            <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" htmlFor="nueva-clave">
              Nueva contraseña
            </label>
            <PasswordInput
              id="nueva-clave"
              autoComplete="new-password"
              value={nueva}
              onChange={(e) => setNueva(e.target.value)}
              required
              minLength={6}
              className={entradaClase}
              wrapperClassName="mb-3"
            />
            <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" htmlFor="confirmar-clave">
              Confirmar contraseña
            </label>
            <PasswordInput
              id="confirmar-clave"
              autoComplete="new-password"
              value={confirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
              required
              minLength={6}
              className={entradaClase}
              wrapperClassName="mb-4"
            />
            <button
              type="submit"
              disabled={enviando || Boolean(exito)}
              className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-500"
            >
              {enviando ? 'Guardando…' : 'Guardar contraseña'}
            </button>
            <p className="mt-3 text-center text-sm">
              <Link to="/login" className="text-emerald-700 hover:underline dark:text-emerald-400">
                Volver al login
              </Link>
            </p>
          </>
        )}
      </form>
    </div>
  );
}
