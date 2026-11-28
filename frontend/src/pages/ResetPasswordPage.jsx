import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CircleExclamationPoint, CircleCheck, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
import { restablecerClave } from '../api/authService';
import PasswordInput from '../components/PasswordInput.jsx';

const entradaClase =
  'w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all duration-200 [color-scheme:dark] ' +
  'focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-60';

const botonPrimario =
  'mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all duration-200 outline-none hover:bg-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-emerald-600';

export default function ResetPasswordPage() {
  const [parametros] = useSearchParams();
  const navigate = useNavigate();
  // Captura el token en memoria y lo remueve de la barra de direcciones/historial.
  const [token] = useState(() => parametros.get('token') ?? '');
  const [nueva, setNueva] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [exito, setExito] = useState('');
  const [error, setError] = useState('');
  const timerRedireccionRef = useRef(null);

  useEffect(() => {
    if (window.location.search && window.history?.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    return () => {
      if (timerRedireccionRef.current) clearTimeout(timerRedireccionRef.current);
    };
  }, []);

  const enviar = async (e) => {
    e.preventDefault();
    if (enviando || exito) return;
    setError('');
    if (nueva.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres (12 para administradores).');
      return;
    }
    if (nueva !== confirmacion) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setEnviando(true);
    try {
      setExito(await restablecerClave(token, nueva));
      timerRedireccionRef.current = setTimeout(() => navigate('/login', { replace: true }), 2500);
    } catch (err) {
      setError(err?.response?.data?.error ?? 'El enlace es inválido o expiró. Solicitá uno nuevo.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="relative flex min-h-svh w-full items-center justify-center overflow-hidden bg-slate-950 px-4 py-8 text-slate-100 sm:px-6">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="absolute -bottom-40 -left-32 h-96 w-96 rounded-full bg-emerald-600/10 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.06)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_40%,black,transparent)]" />
      </div>

      <div className="relative z-10 mx-auto h-auto w-full max-w-md rounded-2xl border border-slate-800/80 bg-slate-900/60 p-8 shadow-2xl shadow-black/50 backdrop-blur-xl sm:p-10">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-700 p-2.5 shadow-lg shadow-emerald-500/25">
            <KeyRound size={22} className="text-white" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              Nueva contraseña
            </h1>
            <p className="mt-0.5 text-sm text-slate-400">
              Elegí una clave de al menos 8 caracteres (12 para administradores).
            </p>
          </div>
        </div>
        {!token ? (
          <>
            <p role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-sm leading-snug text-red-400">
              <CircleExclamationPoint size={16} className="flex-shrink-0" aria-hidden="true" />
              Enlace inválido: falta el token de recuperación.
            </p>
            <Link
              to="/login"
              className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-slate-400 transition-colors outline-none hover:text-emerald-300 focus-visible:ring-2 focus-visible:ring-emerald-500/60"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Volver al inicio de sesión
            </Link>
          </>
        ) : (
          <form onSubmit={enviar}>
            {exito && (
              <p role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2.5 text-sm leading-snug text-emerald-300">
                <CircleCheck size={16} className="flex-shrink-0" aria-hidden="true" />
                {exito} Redirigiendo al login…
              </p>
            )}
            {error && (
              <p role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-sm leading-snug text-red-400">
                <CircleExclamationPoint size={16} className="flex-shrink-0" aria-hidden="true" />
                {error}
              </p>
            )}
            <label className="mb-1.5 block text-sm font-medium text-slate-300" htmlFor="nueva-clave">
              Nueva contraseña
            </label>
            <PasswordInput
              id="nueva-clave"
              autoComplete="new-password"
              value={nueva}
              onChange={(e) => setNueva(e.target.value)}
              required
              minLength={8}
              disabled={enviando || Boolean(exito)}
              className={entradaClase}
              wrapperClassName="mb-4"
            />
            <label className="mb-1.5 block text-sm font-medium text-slate-300" htmlFor="confirmar-clave">
              Confirmar contraseña
            </label>
            <PasswordInput
              id="confirmar-clave"
              autoComplete="new-password"
              value={confirmacion}
              onChange={(e) => setConfirmacion(e.target.value)}
              required
              minLength={8}
              disabled={enviando || Boolean(exito)}
              className={entradaClase}
              wrapperClassName="mb-2"
            />
            <button
              type="submit"
              disabled={enviando || Boolean(exito)}
              className={botonPrimario}
            >
              {enviando ? (
                <>
                  <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
                  Guardando…
                </>
              ) : (
                'Guardar contraseña'
              )}
            </button>
            <Link
              to="/login"
              tabIndex={enviando ? -1 : 0}
              className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg text-sm font-medium text-slate-400 transition-colors outline-none hover:text-emerald-300 focus-visible:ring-2 focus-visible:ring-emerald-500/60"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Volver al inicio de sesión
            </Link>
          </form>
        )}

        <p className="mt-6 flex items-center justify-center gap-1.5 pb-2 pt-2 text-center text-xs text-slate-400">
          <ShieldCheck size={13} aria-hidden="true" className="text-slate-400" />
          Acceso corporativo · Solicitá tu cuenta a la administración
        </p>
      </div>
    </div>
  );
}
