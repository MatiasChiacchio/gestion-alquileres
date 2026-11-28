import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BuildingComplex, Users, FileText, Banknote, LayoutDashboard, LogOut, Menu, ShieldCheck, X, KeyRound, User } from 'lucide-react';
import ConfirmModal from './ConfirmModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const enlaces = [
  { ruta: '/', etiqueta: 'Panel', icono: LayoutDashboard },
  { ruta: '/propiedades', etiqueta: 'Propiedades', icono: BuildingComplex },
  { ruta: '/propietarios', etiqueta: 'Propietarios', icono: KeyRound },
  { ruta: '/inquilinos', etiqueta: 'Inquilinos', icono: Users },
  { ruta: '/contratos', etiqueta: 'Contratos', icono: FileText },
  { ruta: '/pagos', etiqueta: 'Cobros', icono: Banknote },
];

const claseEnlace = ({ isActive }) =>
  `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-all ${
    isActive
      ? 'border border-emerald-500/20 bg-emerald-500/10 font-medium text-emerald-400'
      : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
  }`;

export default function Layout() {
  const { usuario, logout, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [mostrarConfirmarSalida, setMostrarConfirmarSalida] = useState(false);
  const [menuMovilAbierto, setMenuMovilAbierto] = useState(false);
  const botonMenuRef = useRef(null);
  const drawerMovilRef = useRef(null);
  const menuPrevioAbiertoRef = useRef(false);

  const cerrarMenuMovil = useCallback(() => {
    setMenuMovilAbierto(false);
  }, []);

  // Accesibilidad modal del drawer móvil: foco inicial, focus trap, Escape y
  // retorno de foco al disparador al cerrar.
  useEffect(() => {
    if (!menuMovilAbierto) {
      if (menuPrevioAbiertoRef.current) {
        menuPrevioAbiertoRef.current = false;
        botonMenuRef.current?.focus();
      }
      return undefined;
    }
    menuPrevioAbiertoRef.current = true;
    const contenedor = drawerMovilRef.current;
    const obtenerFocables = () =>
      contenedor
        ? Array.from(
            contenedor.querySelectorAll(
              'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];
    const focablesIniciales = obtenerFocables();
    focablesIniciales[0]?.focus();

    const manejarTecla = (evento) => {
      if (evento.key === 'Escape') {
        evento.preventDefault();
        setMenuMovilAbierto(false);
        return;
      }
      if (evento.key === 'Tab') {
        const focables = obtenerFocables();
        if (focables.length === 0) return;
        const primero = focables[0];
        const ultimo = focables[focables.length - 1];
        if (evento.shiftKey && document.activeElement === primero) {
          evento.preventDefault();
          ultimo.focus();
        } else if (!evento.shiftKey && document.activeElement === ultimo) {
          evento.preventDefault();
          primero.focus();
        }
      }
    };
    document.addEventListener('keydown', manejarTecla);
    return () => document.removeEventListener('keydown', manejarTecla);
  }, [menuMovilAbierto]);

  const cerrarSesion = () => {
    setMostrarConfirmarSalida(false);
    setMenuMovilAbierto(false);
    logout();
    navigate('/login', { replace: true });
  };

  const inicialUsuario = String(usuario?.nombre ?? '?').trim().charAt(0).toUpperCase() || '?';

  // Contenido compartido: en móvil `alNavegar` cierra el drawer.
  const contenidoBarra = (alNavegar, mostrarCerrar = false) => (
    <>
      <div className="mb-6 flex items-center gap-2.5">
        <Link to="/" onClick={alNavegar} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60" aria-label="RentaSimple - Ir al inicio">
          <picture className="shrink-0">
            <source srcSet="/logo.webp" type="image/webp" />
            <img
              src="/logo.png"
              alt="Logotipo de RentaSimple"
              width={256}
              height={256}
              className="h-8 w-8 flex-shrink-0 rounded-lg object-contain"
            />
          </picture>
          <div className="min-w-0 flex-1">
            <p className="m-0 text-sm font-semibold tracking-tight text-slate-100">RentaSimple</p>
            <p className="text-xs text-slate-400">Gestión inmobiliaria</p>
          </div>
        </Link>
        {mostrarCerrar && (
          <button
            type="button"
            onClick={alNavegar}
            aria-label="Cerrar menú"
            title="Cerrar menú"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <X size={18} />
          </button>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {enlaces.map(({ ruta, etiqueta, icono: Icono }) => (
          <NavLink key={ruta} to={ruta} end={ruta === '/'} onClick={alNavegar} className={claseEnlace}>
            <Icono size={18} />
            {etiqueta}
          </NavLink>
        ))}
        {isAdmin && (
          <NavLink to="/usuarios" onClick={alNavegar} className={claseEnlace}>
            <ShieldCheck size={18} />
            Usuarios
          </NavLink>
        )}
        <NavLink to="/perfil" onClick={alNavegar} className={claseEnlace}>
          <User size={18} />
          Mi perfil
        </NavLink>
      </div>
      <div className="mt-auto flex flex-col gap-1 border-t border-slate-800/80 pt-4">
        <p className="truncate px-3 text-xs text-slate-400" title={usuario?.nombre ?? ''}>
          {usuario?.nombre ?? 'Sesión iniciada'}
        </p>
        <button
          type="button"
          onClick={() => setMostrarConfirmarSalida(true)}
          title="Cerrar sesión"
          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-slate-400 transition-all hover:bg-slate-800/40 hover:text-slate-100"
        >
          <LogOut size={18} />
          Cerrar Sesión
        </button>
        <div className="px-3 pt-2 text-xs leading-snug text-slate-400">
          <p className="m-0">© 2026 RentaSimple. Todos los derechos reservados.</p>
          <Link
            to="/privacidad"
            onClick={alNavegar}
            className="mt-1 inline-block rounded text-emerald-400 underline-offset-2 outline-none transition-colors hover:text-emerald-300 hover:underline focus-visible:ring-2 focus-visible:ring-emerald-500/60"
          >
            Política de privacidad
          </Link>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-950 text-slate-100">
      {/* Barra lateral estática: solo md en adelante */}
      <nav
        aria-label="Navegación principal"
        className="hidden h-full w-56 flex-shrink-0 flex-col overflow-y-auto border-r border-slate-800/80 bg-slate-900/60 p-5 backdrop-blur-xl md:flex"
      >
        {contenidoBarra(undefined)}
      </nav>

      {/* Drawer móvil + backdrop */}
      {menuMovilAbierto && (
        <>
          <div
            aria-hidden="true"
            onClick={cerrarMenuMovil}
            className="fixed inset-0 z-40 bg-slate-950/80 backdrop-blur-sm md:hidden"
          />
          <nav
            ref={drawerMovilRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navegación principal"
            className="fixed inset-y-0 left-0 z-50 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-slate-800/80 bg-slate-900/95 p-5 shadow-2xl backdrop-blur-xl md:hidden"
          >
            {contenidoBarra(cerrarMenuMovil, true)}
          </nav>
        </>
      )}

      <div className="flex h-full min-w-0 w-full flex-1 flex-col">
        {/* Header móvil */}
        <header className="flex items-center gap-3 border-b border-slate-800/80 bg-slate-900/60 px-4 py-3 backdrop-blur-xl md:hidden">
          <button
            ref={botonMenuRef}
            type="button"
            onClick={() => setMenuMovilAbierto(true)}
            aria-label="Abrir menú de navegación"
            aria-expanded={menuMovilAbierto}
            title="Abrir menú"
            className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
          >
            <Menu size={22} />
          </button>
          <span className="flex items-center gap-2">
            <Link to="/" aria-label="RentaSimple - Ir al inicio" className="flex items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60">
              <picture className="shrink-0">
                <source srcSet="/logo.webp" type="image/webp" />
                <img
                  src="/logo.png"
                  alt="Logotipo de RentaSimple"
                  width={256}
                  height={256}
                  className="h-8 w-8 rounded-lg object-contain"
                />
              </picture>
              <span className="text-sm font-semibold tracking-tight text-slate-100">RentaSimple</span>
            </Link>
          </span>
          <span className="ml-auto flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-xs font-semibold text-emerald-300"
            >
              {inicialUsuario}
            </span>
            <span className="max-w-28 truncate text-xs text-slate-300" title={usuario?.nombre ?? ''}>
              {usuario?.nombre ?? 'Sesión'}
            </span>
          </span>
        </header>

        {/* Contenido principal: ancho completo en mobile (las vistas aportan px-4 py-6) */}
        <main className="h-full min-w-0 w-full flex-1 overflow-y-auto bg-slate-950 text-slate-100">
          <Outlet />
        </main>
      </div>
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
