import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAutoLogout } from './useAutoLogout.js';

function ComponentePrueba({ habilitado = true, tiempo = 1000, alExpirar }) {
  useAutoLogout({ habilitado, tiempoInactividad: tiempo, alExpirar });
  return null;
}

describe('useAutoLogout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('dispara alExpirar tras el período de inactividad cuando está habilitado', () => {
    const alExpirar = vi.fn();
    render(<ComponentePrueba habilitado tiempo={5000} alExpirar={alExpirar} />);

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(alExpirar).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(alExpirar).toHaveBeenCalledTimes(1);
  });

  it('reinicia el temporizador ante actividad y no expira si está deshabilitado', () => {
    const alExpirar = vi.fn();
    const { rerender } = render(<ComponentePrueba habilitado tiempo={5000} alExpirar={alExpirar} />);

    act(() => {
      vi.advanceTimersByTime(3000);
      window.dispatchEvent(new Event('keydown'));
    });

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(alExpirar).not.toHaveBeenCalled();

    rerender(<ComponentePrueba habilitado={false} tiempo={5000} alExpirar={alExpirar} />);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(alExpirar).not.toHaveBeenCalled();
  });
});
