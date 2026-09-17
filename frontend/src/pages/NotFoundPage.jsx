import { Link } from 'react-router-dom';
import { FileQuestion, House } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function NotFoundPage() {
  const { isAuthenticated, cargando } = useAuth();
  const destino = isAuthenticated ? '/dashboard' : '/login';

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xl dark:border-slate-800/80 dark:bg-slate-900">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl bg-emerald-500/15">
          <FileQuestion size={28} className="text-emerald-600 dark:text-emerald-400" />
        </span>
        <p className="m-0 text-5xl font-bold tracking-tight text-slate-900 dark:text-slate-100">404</p>
        <h1 className="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">
          Página no encontrada
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          El recurso que buscas no existe o fue movido a otra ubicación.
        </p>
        {cargando ? (
          <div
            className="mx-auto mt-6 h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500"
            role="status"
            aria-label="Cargando sesión"
          />
        ) : (
          <Link
            to={destino}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <House size={16} />
            {isAuthenticated ? 'Volver al panel' : 'Ir al inicio de sesión'}
          </Link>
        )}
      </div>
    </div>
  );
}
