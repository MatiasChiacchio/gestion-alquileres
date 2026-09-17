import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// Envuelve rutas exclusivas por rol: sin sesión va a /login, sin rol va a /.
export default function RoleRoute({ roles = [], children }) {
  const { isAuthenticated, cargando, usuario } = useAuth();

  if (cargando) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Cargando sesión…
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (roles.length > 0 && !roles.includes(usuario?.rol)) return <Navigate to="/" replace />;
  return children;
}
