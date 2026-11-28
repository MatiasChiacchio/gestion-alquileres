import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api, { resetearEstadoRedireccion401 } from './client.js';
import { CLAVE_TOKEN, CLAVE_USUARIO } from './authStorage.js';

describe('api client interceptors', () => {
  const originalLocation = window.location;
  let asignacionesHref = [];

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetearEstadoRedireccion401();
    asignacionesHref = [];
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        pathname: '/dashboard',
        get href() {
          return 'http://localhost/dashboard';
        },
        set href(val) {
          asignacionesHref.push(val);
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    vi.restoreAllMocks();
  });

  it('adjunta Authorization Bearer cuando existe token guardado', () => {
    localStorage.setItem(CLAVE_TOKEN, 'jwt-prueba-123');
    const handler = api.interceptors.request.handlers[0].fulfilled;
    const config = handler({ headers: {} });
    expect(config.headers.Authorization).toBe('Bearer jwt-prueba-123');
  });

  it('limpia sesión y redirige una sola vez ante múltiples 401 paralelos', async () => {
    localStorage.setItem(CLAVE_TOKEN, 'jwt-expirado');
    localStorage.setItem(CLAVE_USUARIO, JSON.stringify({ id: 1 }));
    const onRejected = api.interceptors.response.handlers[0].rejected;

    const err1 = { response: { status: 401 }, config: { url: '/propiedades/' } };
    const err2 = { response: { status: 401 }, config: { url: '/pagos/' } };

    await expect(onRejected(err1)).rejects.toBe(err1);
    await expect(onRejected(err2)).rejects.toBe(err2);

    expect(localStorage.getItem(CLAVE_TOKEN)).toBeNull();
    expect(asignacionesHref).toEqual(['/login?motivo=sesion-expirada']);
  });

  it('no redirige ni limpia sesión en 401 de /auth/login', async () => {
    localStorage.setItem(CLAVE_TOKEN, 'jwt-previo');
    const onRejected = api.interceptors.response.handlers[0].rejected;
    const errLogin = { response: { status: 401 }, config: { url: '/auth/login' } };

    await expect(onRejected(errLogin)).rejects.toBe(errLogin);
    expect(localStorage.getItem(CLAVE_TOKEN)).toBe('jwt-previo');
    expect(asignacionesHref).toEqual([]);
  });
});
