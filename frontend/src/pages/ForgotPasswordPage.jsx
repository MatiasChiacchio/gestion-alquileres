import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleAlert, CircleCheck, Mail, Wallet } from 'lucide-react';
import { solicitarRecuperacion } from '../api/authService';

const entradaClase =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none ' +
  'focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-900 ' +
  'dark:text-slate-100 dark:focus:ring-emerald-500/40';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');

  const enviar = async (e) => {
    e.preventDefault();
    setError('');
    setMensaje('');
    setEnviando(true);
    try {
      setMensaje(await solicitarRecuperacion(email.trim()));
    } catch {
      setError('No se pudo procesar la solicitud. Intentá nuevamente.');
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
            <p className="m-0 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">Recuperar contraseña</p>
            <p className="text-xs text-slate-500">Te enviamos un enlace a tu correo</p>
          </div>
        </div>
        {mensaje && (
          <p role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CircleCheck size={16} className="flex-shrink-0" />
            {mensaje}
          </p>
        )}
        {error && (
          <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <CircleAlert size={16} className="flex-shrink-0" />
            {error}
          </p>
        )}
        <label className="mb-1 block text-sm font-medium text-slate-700 dark:text-slate-300" htmlFor="recuperar-email">
          Correo electrónico
        </label>
        <div className="relative mb-4">
          <Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            id="recuperar-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder="usuario@correo.com"
            className={`${entradaClase} pl-9`}
          />
        </div>
        <button
          type="submit"
          disabled={enviando}
          className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 dark:hover:bg-emerald-500"
        >
          {enviando ? 'Enviando…' : 'Enviar enlace'}
        </button>
        <p className="mt-3 text-center text-sm">
          <Link to="/login" className="text-emerald-700 hover:underline dark:text-emerald-400">
            Volver al login
          </Link>
        </p>
      </form>
    </div>
  );
}
