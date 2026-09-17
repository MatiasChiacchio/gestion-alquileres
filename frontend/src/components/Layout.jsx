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
    <div style={{ display: 'flex', minHeight: '100vh', fontFamily: 'sans-serif', textAlign: 'left' }}>
      <nav style={{ width: '220px', backgroundColor: '#111827', color: '#fff', padding: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <h2 style={{ color: '#fff', margin: '0 0 16px' }}>Alquileres</h2>
        {enlaces.map(({ ruta, etiqueta, icono: Icono }) => (
          <NavLink key={ruta} to={ruta} end={ruta === '/'} style={estiloEnlace}>
            <Icono size={18} />
            {etiqueta}
          </NavLink>
        ))}
      </nav>
      <main style={{ flex: 1, width: '100%', backgroundColor: '#f9fafb', minWidth: 0 }}>
        <Outlet />
      </main>
    </div>
  );
}
