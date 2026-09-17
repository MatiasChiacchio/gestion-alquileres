import { NavLink, Outlet } from 'react-router-dom';
import { Building2, Users, FileText, Banknote, LayoutDashboard } from 'lucide-react';

const enlaces = [
  { ruta: '/', etiqueta: 'Panel', icono: LayoutDashboard },
  { ruta: '/propiedades', etiqueta: 'Propiedades', icono: Building2 },
  { ruta: '/inquilinos', etiqueta: 'Inquilinos', icono: Users },
  { ruta: '/contratos', etiqueta: 'Contratos', icono: FileText },
  { ruta: '/pagos', etiqueta: 'Pagos', icono: Banknote },
];

const estiloEnlace = ({ isActive }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  padding: '10px 12px',
  borderRadius: '6px',
  textDecoration: 'none',
  color: '#fff',
  backgroundColor: isActive ? '#374151' : 'transparent',
  fontWeight: isActive ? 'bold' : 'normal',
});

export default function Layout() {
  return (
    <div className="flex h-screen w-full overflow-hidden" style={{ fontFamily: 'sans-serif', textAlign: 'left' }}>
      <nav
        className="flex h-full w-56 flex-shrink-0 flex-col gap-2 overflow-y-auto border-r border-gray-800"
        style={{ backgroundColor: '#111827', color: '#fff', padding: '20px' }}
      >
        <h2 style={{ color: '#fff', margin: '0 0 16px' }}>Alquileres</h2>
        {enlaces.map(({ ruta, etiqueta, icono: Icono }) => (
          <NavLink key={ruta} to={ruta} end={ruta === '/'} style={estiloEnlace}>
            <Icono size={18} />
            {etiqueta}
          </NavLink>
        ))}
      </nav>
      <main className="h-full min-w-0 flex-1 overflow-y-auto" style={{ backgroundColor: '#f9fafb' }}>
        <Outlet />
      </main>
    </div>
  );
}
