import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Building2, Users, FileText, Banknote, LayoutDashboard, LogOut, Moon, ShieldCheck, Sun, Wallet } from 'lucide-react';
import ConfirmModal from './ConfirmModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';

const enlaces = [
  { ruta: '/', etiqueta: 'Panel', icono: LayoutDashboard },
  { ruta: '/propiedades', etiqueta: 'Propiedades', icono: Building2 },
  { ruta: '/inquilinos', etiqueta: 'Inquilinos', icono: Users },
  { ruta: '/contratos', etiqueta: 'Contratos', icono: FileText },
  { ruta: '/pagos', etiqueta: 'Cobros', icono: Banknote },
];

const claseEnlace = ({ isActive }) =>
  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
    isActive
      ? 'bg-slate-200 font-medium text-emerald-700 shadow-[inset_2px_0_0_0_#059669] dark:bg-slate-800 dark:text-emerald-400 dark:shadow-[inset_2px_0_0_0_#34d399]'
      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200'
  }`;

export default function Layout() {
  const { theme, toggleTheme } = useTheme();
  const { usuario, logout, isAdmin } = useAuth();
  const navigate = useNavigate();
  const esOscuro = theme === 'dark';
  const [mostrarConfirmarSalida, setMostrarConfirmarSalida] = useState(false);

  const cerrarSesion = () => {
    setMostrarConfirmarSalida(false);
    logout();
    navigate('/login', { replace: true });
  };
  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100" style={{ fontFamily: 'sans-serif', textAlign: 'left' }}>
      <nav
        className="flex h-full w-56 flex-shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-slate-950"
      >
        <div className="mb-6 flex items-center gap-2.5">
          <span className="rounded-lg bg-emerald-500/15 p-2">
            <Wallet size={20} className="text-emerald-600 dark:text-emerald-400" />
          </span>
          <div>
            <p className="m-0 text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">Alquileres</p>
            <p className="text-xs text-slate-500">Gestión · MVP</p>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          {enlaces.map(({ ruta, etiqueta, icono: Icono }) => (
            <NavLink key={ruta} to={ruta} end={ruta === '/'} className={claseEnlace}>
              <Icono size={18} />
              {etiqueta}
            </NavLink>
          ))}
          {isAdmin && (
            <NavLink to="/usuarios" className={claseEnlace}>
              <ShieldCheck size={18} />
              Usuarios
            </NavLink>
          )}
        </div>
        <div className="mt-auto flex flex-col gap-1 border-t border-slate-200 pt-3 dark:border-slate-800/80">
          <p className="truncate px-3 text-xs text-slate-500" title={usuario?.nombre ?? ''}>
            {usuario?.nombre ?? 'Sesión iniciada'}
          </p>
          <button
            type="button"
            onClick={() => setMostrarConfirmarSalida(true)}
            title="Cerrar sesión"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200"
          >
            <LogOut size={18} />
            Cerrar Sesión
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            title={esOscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            aria-label={esOscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200"
          >
            {esOscuro ? <Sun size={18} /> : <Moon size={18} />}
            {esOscuro ? 'Modo claro' : 'Modo oscuro'}
          </button>
        </div>
      </nav>
      <main className="h-full min-w-0 flex-1 overflow-y-auto bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <Outlet />
      </main>
      <ConfirmModal
        isOpen={mostrarConfirmarSalida}
        title="¿Cerrar sesión?"
        message="¿Estás seguro de que deseas salir del sistema? Tendrás que ingresar tus credenciales nuevamente para acceder."
        confirmText="Cerrar sesión"
        cancelText="Permanecer conectado"
        variant="warning"
        onConfirm={cerrarSesion}
        onClose={() => setMostrarConfirmarSalida(false)}
      />
    </div>
  );
}
