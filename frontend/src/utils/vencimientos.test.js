import { afterEach, describe, expect, it, vi } from 'vitest';
import { estaProximoAVencer, estaVencido } from './vencimientos.js';

describe('vencimientos utils', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('detecta contratos vencidos respecto al calendario local incluso de noche', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 23, 50, 0));

    expect(estaVencido('2026-11-25')).toBe(true);
    expect(estaVencido('2026-11-26')).toBe(false);
    expect(estaVencido('2026-11-27')).toBe(false);
    expect(estaVencido('')).toBe(false);
    expect(estaVencido('invalida')).toBe(false);
  });

  it('detecta contratos próximos a vencer dentro de la ventana de días', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 23, 50, 0));

    expect(estaProximoAVencer('2026-11-25', 30)).toBe(false);
    expect(estaProximoAVencer('2026-11-26', 30)).toBe(true);
    expect(estaProximoAVencer('2026-12-26', 30)).toBe(true);
    expect(estaProximoAVencer('2026-12-27', 30)).toBe(false);
  });
});
