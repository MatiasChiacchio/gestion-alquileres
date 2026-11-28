import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAVE_TOKEN } from '../api/authStorage.js';
import { useTokenRefresh } from './useTokenRefresh.js';

function crearJwtFalso(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binario = '';
  bytes.forEach((b) => { binario += String.fromCharCode(b); });
  const base64url = btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `eyJhbGciOiJIUzI1NiJ9.${base64url}.firma`;
}

function ComponenteRefresh({ habilitado = true, alRenovar }) {
  useTokenRefresh({ habilitado, alRenovar });
  return null;
}

describe('useTokenRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renueva al recuperar foco cuando el token UTF-8 ya superó la mitad de vida', async () => {
    const ahoraSeg = Math.floor(Date.now() / 1000);
    // Emitido hace 5 min, vence en 3 min -> ya pasó la mitad de vida.
    const jwt = crearJwtFalso({
      sub: '1',
      nombre: 'María José',
      iat: ahoraSeg - 300,
      exp: ahoraSeg + 180,
    });
    localStorage.setItem(CLAVE_TOKEN, jwt);

    const alRenovar = vi.fn().mockResolvedValue('nuevo-jwt');
    render(<ComponenteRefresh habilitado alRenovar={alRenovar} />);

    expect(alRenovar).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(alRenovar).toHaveBeenCalledTimes(1);
  });

  it('no renueva si está deshabilitado', () => {
    const ahoraSeg = Math.floor(Date.now() / 1000);
    localStorage.setItem(
      CLAVE_TOKEN,
      crearJwtFalso({ sub: '1', iat: ahoraSeg - 300, exp: ahoraSeg + 60 }),
    );
    const alRenovar = vi.fn();
    render(<ComponenteRefresh habilitado={false} alRenovar={alRenovar} />);

    act(() => {
      vi.advanceTimersByTime(120000);
    });
    expect(alRenovar).not.toHaveBeenCalled();
  });
});
