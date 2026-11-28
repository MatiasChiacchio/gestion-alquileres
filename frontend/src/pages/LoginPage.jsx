import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  CircleExclamationPoint,
  Clock,
  Eye,
  EyeOff,
  LoaderCircle,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

function mapearErrorLogin(error) {
  const estado = error?.response?.status;
  if (!estado && !error?.response) {
    return 'No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.';
  }
  if (estado === 401) {
    return 'Usuario o contraseña incorrectos. Verificá tus credenciales.';
  }
  if (estado === 429) {
    return 'Demasiados intentos. Esperá unos minutos e intentá de nuevo.';
  }
  if (estado >= 500) {
    return 'El servidor no responde en este momento. Intentá nuevamente en unos minutos.';
  }
  return 'No se pudo iniciar sesión. Verificá tus datos e intentá de nuevo.';
}

export default function LoginPage() {
  const { isAuthenticated, cargando: cargandoSesion, login } = useAuth();
  const navigate = useNavigate();
  const [parametros] = useSearchParams();
  const motivo = parametros.get('motivo');
  const sesionCerradaPorInactividad = motivo === 'inactividad';
  const sesionExpirada = motivo === 'sesion-expirada';
  const cuentaEliminada = motivo === 'cuenta-eliminada';
  const [identificador, setIdentificador] = useState('');
  const [password, setPassword] = useState('');
  const [mostrarClave, setMostrarClave] = useState(false);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  if (!cargandoSesion && isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const enviar = async (e) => {
    e.preventDefault();
    if (enviando) return;
    setError('');
    setEnviando(true);
    try {
      await login(identificador.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(mapearErrorLogin(err));
    } finally {
      setEnviando(false);
    }
  };

  const entradaBase =
    'w-full rounded-xl border border-slate-800 bg-slate-950/70 py-2.5 pl-10 pr-3 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all duration-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-60';

  return (
    <div className="relative flex min-h-svh w-full items-center justify-center overflow-hidden bg-slate-950 px-4 py-8 text-slate-100 sm:px-6">
      {/* Fondo decorativo */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="absolute -bottom-40 -left-32 h-96 w-96 rounded-full bg-emerald-600/10 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 h-96 w-96 rounded-full bg-indigo-500/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.06)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_40%,black,transparent)]" />
      </div>

      <div className="relative z-10 grid w-full max-w-6xl items-center gap-10 lg:grid-cols-2 lg:gap-14">
        {/* Panel de marca (desktop) */}
        <section className="hidden lg:block" aria-label="Presentación del sistema">
          <div className="max-w-md">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <ShieldCheck size={14} aria-hidden="true" />
              Acceso corporativo seguro
            </span>
            <div className="mt-6 flex items-center gap-3.5">
              <picture className="shrink-0">
                <source srcSet="/logo.webp" type="image/webp" />
                <img
                  src="/logo.png"
                  alt="Logotipo de RentaSimple"
                  width={256}
                  height={256}
                  className="h-14 w-14 object-contain"
                />
              </picture>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  RentaSimple
                </h1>
                <p className="mt-0.5 text-sm text-slate-400">
                  Administración ágil de propiedades y alquileres
                </p>
              </div>
            </div>
            <p className="mb-8 mt-4 text-[15px] leading-relaxed text-slate-400">
              Administrá propiedades, contratos, inquilinos y cobranzas desde un
              único panel. Iniciá sesión para continuar con tu gestión.
            </p>
            <ul className="mt-8 flex flex-col gap-6 text-sm">
              {[
                { titulo: 'Cartera unificada', detalle: 'Propiedades, contratos e inquilinos al día.' },
                { titulo: 'Cobranzas claras', detalle: 'Cánones, mora diaria y comprobantes en PDF.' },
                { titulo: 'Sesión protegida', detalle: 'Autenticación JWT con control de roles.' },
              ].map((item) => (
                <li key={item.titulo} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border border-emerald-500/25 bg-emerald-500/10">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  </span>
                  <div className="space-y-1">
                    <p className="font-medium text-slate-200">{item.titulo}</p>
                    <p className="mt-1 leading-normal text-slate-400">{item.detalle}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Tarjeta de acceso */}
        <section aria-label="Inicio de sesión" className="w-full">
          <form
            onSubmit={enviar}
            className="mx-auto h-auto w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-2xl shadow-black/50 backdrop-blur-xl sm:p-10"
          >
            {/* Cabecera de marca del formulario */}
            <div className="mb-6 flex flex-col items-center gap-3 text-center">
              <picture className="shrink-0">
                <source srcSet="/logo.webp" type="image/webp" />
                <img
                  src="/logo.png"
                  alt="Logotipo de RentaSimple"
                  width={256}
                  height={256}
                  className="h-16 w-16 object-contain"
                />
              </picture>
              <div>
                <p className="text-2xl font-bold text-white">
                  RentaSimple
                </p>
                <p className="mt-1 text-sm text-slate-400">
                  Administración ágil de propiedades y alquileres
                </p>
              </div>
            </div>

            <div className="mb-6 hidden lg:block">
              <h2 className="text-xl font-semibold tracking-tight text-white">
                Bienvenido de nuevo
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Ingresá tus credenciales para acceder al panel.
              </p>
            </div>
            <div className="mb-6 lg:hidden">
              <h2 className="text-xl font-semibold tracking-tight text-white">
                Iniciar sesión
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Ingresá tus credenciales para continuar.
              </p>
            </div>

            {sesionCerradaPorInactividad && !error && (
              <div
                role="status"
                aria-live="polite"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-sm leading-snug text-amber-300"
              >
                <Clock size={17} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>Tu sesión se cerró por inactividad.</span>
              </div>
            )}

            {sesionExpirada && !error && (
              <div
                role="status"
                aria-live="polite"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-sm leading-snug text-amber-300"
              >
                <Clock size={17} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>Tu sesión expiró. Iniciá sesión nuevamente.</span>
              </div>
            )}

            {cuentaEliminada && !error && (
              <div
                role="status"
                aria-live="polite"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-sm leading-snug text-emerald-300"
              >
                <ShieldCheck size={17} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>Tu cuenta y sus datos fueron eliminados.</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                aria-live="assertive"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-sm leading-snug text-red-400"
              >
                <CircleExclamationPoint size={17} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="login-usuario"
                  className="mb-1.5 block text-sm font-medium text-slate-300"
                >
                  Usuario o correo electrónico
                </label>
                <div className="relative">
                  <User
                    size={17}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                  />
                  <input
                    id="login-usuario"
                    name="username"
                    type="text"
                    autoComplete="username"
                    placeholder="ej. admin o usuario@correo.com"
                    value={identificador}
                    onChange={(e) => setIdentificador(e.target.value)}
                    required
                    disabled={enviando}
                    aria-invalid={Boolean(error)}
                    className={entradaBase}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="login-clave"
                    className="block text-sm font-medium text-slate-300"
                  >
                    Contraseña
                  </label>
                  <Link
                    to="/forgot-password"
                    tabIndex={enviando ? -1 : 0}
                    className="rounded text-xs font-medium text-emerald-400 transition-colors outline-none hover:text-emerald-300 focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                  >
                    ¿Olvidaste tu contraseña?
                  </Link>
                </div>
                <div className="relative">
                  <Lock
                    size={17}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
                  />
                  <input
                    id="login-clave"
                    name="password"
                    type={mostrarClave ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Tu contraseña"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={enviando}
                    aria-invalid={Boolean(error)}
                    className={`${entradaBase} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setMostrarClave((visible) => !visible)}
                    disabled={enviando}
                    aria-label={mostrarClave ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-pressed={mostrarClave}
                    title={mostrarClave ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-lg p-1.5 text-slate-500 transition-colors outline-none hover:bg-slate-800 hover:text-slate-200 focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:opacity-50"
                  >
                    {mostrarClave ? (
                      <EyeOff size={18} aria-hidden="true" />
                    ) : (
                      <Eye size={18} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={enviando}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all duration-200 outline-none hover:bg-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-emerald-600"
            >
              {enviando ? (
                <>
                  <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
                  Iniciando sesión…
                </>
              ) : (
                'Ingresar'
              )}
            </button>

            <p className="mt-6 flex items-center justify-center gap-1.5 pt-2 text-center text-xs text-slate-400">
              <ShieldCheck size={13} aria-hidden="true" className="text-slate-400" />
              Acceso corporativo · Solicitá tu cuenta a la administración
            </p>
          </form>
          <div className="mt-6 text-center text-xs text-slate-400">
            <p className="m-0">© 2026 RentaSimple. Todos los derechos reservados.</p>
            <Link
              to="/privacidad"
              className="mt-1 inline-block rounded text-emerald-400 underline-offset-2 outline-none transition-colors hover:text-emerald-300 hover:underline focus-visible:ring-2 focus-visible:ring-emerald-500/60"
            >
              Política de privacidad
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
