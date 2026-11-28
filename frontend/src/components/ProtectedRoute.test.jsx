import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProtectedRoute from './ProtectedRoute.jsx';
import RoleRoute from './RoleRoute.jsx';

const useAuthMock = vi.fn();

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: () => useAuthMock(),
}));

describe('ProtectedRoute y RoleRoute', () => {
  beforeEach(() => {
    useAuthMock.mockReset();
  });

  it('ProtectedRoute redirige a /login si no hay sesión y muestra contenido si hay sesión', () => {
    useAuthMock.mockReturnValue({ isAuthenticated: false, cargando: false });
    const { unmount } = render(
      <MemoryRouter initialEntries={['/privado']}>
        <Routes>
          <Route path="/login" element={<div>Pantalla Login</div>} />
          <Route
            path="/privado"
            element={
              <ProtectedRoute>
                <div>Contenido Privado</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Pantalla Login')).toBeInTheDocument();
    unmount();

    useAuthMock.mockReturnValue({ isAuthenticated: true, cargando: false });
    render(
      <MemoryRouter initialEntries={['/privado']}>
        <Routes>
          <Route path="/login" element={<div>Pantalla Login</div>} />
          <Route
            path="/privado"
            element={
              <ProtectedRoute>
                <div>Contenido Privado</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Contenido Privado')).toBeInTheDocument();
  });

  it('RoleRoute bloquea roles no autorizados redirigiendo al inicio y permite ADMIN', () => {
    useAuthMock.mockReturnValue({
      isAuthenticated: true,
      cargando: false,
      usuario: { rol: 'OPERADOR' },
    });
    const { unmount } = render(
      <MemoryRouter initialEntries={['/usuarios']}>
        <Routes>
          <Route path="/" element={<div>Inicio Panel</div>} />
          <Route
            path="/usuarios"
            element={
              <RoleRoute roles={['ADMIN']}>
                <div>Gestión Usuarios</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Inicio Panel')).toBeInTheDocument();
    unmount();

    useAuthMock.mockReturnValue({
      isAuthenticated: true,
      cargando: false,
      usuario: { rol: 'ADMIN' },
    });
    render(
      <MemoryRouter initialEntries={['/usuarios']}>
        <Routes>
          <Route path="/" element={<div>Inicio Panel</div>} />
          <Route
            path="/usuarios"
            element={
              <RoleRoute roles={['ADMIN']}>
                <div>Gestión Usuarios</div>
              </RoleRoute>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Gestión Usuarios')).toBeInTheDocument();
  });
});
