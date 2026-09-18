import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CircleAlert, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import PasswordInput from '../components/PasswordInput.jsx';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      await login(username.trim(), password);
      navigate('/', { replace: true });
    } catch {
      setError('Usuario o contraseña incorrectos.');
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
            <p className="m-0 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">Alquileres</p>
            <p className="text-xs text-slate-500">Inicie sesión para continuar</p>
          </div>
        </div>
        {error && (
          <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <CircleAlert size={16} className="flex-shrink-0" />
            {error}
          </p>
        )}
        <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" htmlFor="login-usuario">
          Usuario
        </label>
        <input
          id="login-usuario"
          type="text"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          className="mb-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
        />
        <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" htmlFor="login-clave">
          Contraseña
        </label>
        <PasswordInput
          id="login-clave"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-emerald-500/40"
          wrapperClassName="mb-4"
        />
        <button
          type="submit"
          disabled={enviando}
          className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-500"
        >
          {enviando ? 'Ingresando…' : 'Ingresar'}
        </button>
        <p className="mt-3 text-center text-sm">
          <Link to="/forgot-password" className="text-emerald-700 hover:underline dark:text-emerald-400">
            ¿Olvidaste tu contraseña?
          </Link>
        </p>
        <p className="mt-2 text-center text-xs text-slate-400 dark:text-slate-500">
          Acceso corporativo · Solicitá tu cuenta a la administración
        </p>
      </form>
    </div>
  );
}
