import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAVE_TOKEN, CLAVE_USUARIO } from '../api/authStorage';
import { AuthProvider, useAuth } from './AuthContext.jsx';

const obtenerUsuarioActualMock = vi.fn();

vi.mock('../api/authService', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  obtenerUsuarioActual: (...args) => obtenerUsuarioActualMock(...args),
  renovarToken: vi.fn(),
}));

function ConsumidorAuth() {
  const { isAuthenticated, isAdmin, cargando, usuario } = useAuth();
  return (
    <div>
      <span data-testid="cargando">{String(cargando)}</span>
      <span data-testid="autenticado">{String(isAuthenticated)}</span>
      <span data-testid="admin">{String(isAdmin)}</span>
      <span data-testid="usuario">{usuario?.username ?? ''}</span>
    </div>
  );
}

describe('AuthContext', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    obtenerUsuarioActualMock.mockReset();
  });

  it('finaliza carga sin autenticar cuando no hay token guardado', async () => {
    render(
      <AuthProvider>
        <ConsumidorAuth />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('cargando')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('autenticado')).toHaveTextContent('false');
    expect(obtenerUsuarioActualMock).not.toHaveBeenCalled();
  });

  it('preserva la sesión local ante errores 502/503 o de red (cold start)', async () => {
    localStorage.setItem(CLAVE_TOKEN, 'jwt-valido');
    localStorage.setItem(
      CLAVE_USUARIO,
      JSON.stringify({ id: 1, username: 'admin_demo', rol: 'ADMIN' }),
    );
    obtenerUsuarioActualMock.mockRejectedValueOnce({ response: { status: 503 } });

    render(
      <AuthProvider>
        <ConsumidorAuth />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('cargando')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('autenticado')).toHaveTextContent('true');
    expect(screen.getByTestId('admin')).toHaveTextContent('true');
    expect(screen.getByTestId('usuario')).toHaveTextContent('admin_demo');
    expect(localStorage.getItem(CLAVE_TOKEN)).toBe('jwt-valido');
  });

  it('limpia la sesión local ante un 401 real del servidor y sincroniza cierre entre pestañas', async () => {
    localStorage.setItem(CLAVE_TOKEN, 'jwt-expirado');
    localStorage.setItem(
      CLAVE_USUARIO,
      JSON.stringify({ id: 2, username: 'op_demo', rol: 'OPERADOR' }),
    );
    obtenerUsuarioActualMock.mockRejectedValueOnce({ response: { status: 401 } });

    render(
      <AuthProvider>
        <ConsumidorAuth />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('cargando')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('autenticado')).toHaveTextContent('false');
    expect(localStorage.getItem(CLAVE_TOKEN)).toBeNull();

    // Verifica además que un evento storage de cierre en otra pestaña desautentica.
    localStorage.setItem(CLAVE_TOKEN, 'jwt-otro');
    localStorage.setItem(CLAVE_USUARIO, JSON.stringify({ id: 3, username: 'otro', rol: 'ADMIN' }));
    obtenerUsuarioActualMock.mockResolvedValueOnce({ id: 3, username: 'otro', rol: 'ADMIN' });

    render(
      <AuthProvider>
        <ConsumidorAuth />
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(screen.getAllByTestId('usuario')[1]).toHaveTextContent('otro');
    });

    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: CLAVE_TOKEN, newValue: null }),
      );
    });
    expect(screen.getAllByTestId('autenticado')[1]).toHaveTextContent('false');
  });
});
