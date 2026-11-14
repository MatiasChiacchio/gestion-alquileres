import { Link } from 'react-router-dom';
import { FileQuestionMark, House } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function NotFoundPage() {
  const { isAuthenticated, cargando } = useAuth();
  const destino = isAuthenticated ? '/dashboard' : '/login';

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800/80 bg-slate-900/60 p-8 text-center shadow-2xl shadow-black/50 backdrop-blur-xl">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-emerald-500/15">
          <FileQuestionMark size={28} className="text-emerald-400" />
        </span>
        <p className="m-0 text-5xl font-bold tracking-tight text-slate-100">404</p>
        <h1 className="mt-2 text-lg font-semibold text-slate-100">
          Página no encontrada
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          El recurso que buscas no existe o fue movido a otra ubicación.
        </p>
        {cargando ? (
          <div
            className="mx-auto mt-6 h-6 w-6 animate-spin rounded-full border-2 border-slate-800 border-t-emerald-500"
            role="status"
            aria-label="Cargando sesión"
          />
        ) : (
          <Link
            to={destino}
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition-all hover:bg-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          >
            <House size={16} />
            {isAuthenticated ? 'Volver al panel' : 'Ir al inicio de sesión'}
          </Link>
        )}
      </div>
    </div>
  );
}
