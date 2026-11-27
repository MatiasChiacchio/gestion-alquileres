import { describe, expect, it, vi } from 'vitest';
import {
  calcularEstadoPagos,
  esPeriodoSaldado,
  fechaLocalISO,
  normalizarTelefonoAR,
  periodoMesCorriente,
  validarPago,
} from './pagos.js';

describe('pagos utils', () => {
  it('calcula estado RF05 excluyendo anulados y depósitos, descontando mora y usando snapshots', () => {
    const contratos = [{ id: 1, propiedad_id: 10, monto_mensual: 200000, expensas_mensuales: 30000 }];
    const propiedades = [{ id: 10, expensas: 30000 }];
    const pagos = [
      // Pago anulado: no debe imputarse ni contaminar el acumulado.
      {
        id: 1,
        contrato_id: 1,
        periodo: '2026-08',
        concepto: 'ALQUILER',
        estado: 'ANULADO',
        monto: 120000,
        interes_mora: 0,
      },
      // Depósito en garantía: tampoco suma al canon mensual.
      {
        id: 2,
        contrato_id: 1,
        periodo: '2026-08',
        concepto: 'DEPOSITO',
        estado: 'VIGENTE',
        monto: 150000,
        interes_mora: 0,
      },
      // Pago vigente con snapshot histórico (canon 100k + expensas 20k = 120k) y 5k de mora:
      // monto 125k - mora 5k = 120k imputados a capital (saldado aunque hoy el canon sea 200k).
      {
        id: 3,
        contrato_id: 1,
        periodo: '2026-08',
        concepto: 'ALQUILER',
        estado: 'VIGENTE',
        monto: 125000,
        interes_mora: 5000,
        canon_pactado_snapshot: 100000,
        expensas_snapshot: 20000,
      },
    ];

    const estados = calcularEstadoPagos(pagos, contratos, propiedades);
    expect(estados[1]).toBeUndefined();
    expect(estados[2]).toBeUndefined();
    expect(estados[3]).toEqual({ acumulado: 120000, canon: 120000 });
    expect(esPeriodoSaldado(estados, 3)).toBe(true);
  });

  it('tolera redondeos de centavos <= 0.005 en esPeriodoSaldado y rechaza saldos menores', () => {
    const estados = {
      10: { acumulado: 99999.996, canon: 100000 },
      11: { acumulado: 99999.98, canon: 100000 },
    };
    expect(esPeriodoSaldado(estados, 10)).toBe(true);
    expect(esPeriodoSaldado(estados, 11)).toBe(false);
  });

  it('formatea fechas y períodos locales sin drift UTC nocturno', () => {
    const nocturna = new Date(2026, 10, 26, 23, 45, 0);
    expect(fechaLocalISO(nocturna)).toBe('2026-11-26');

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 10, 30, 23, 55, 0));
      expect(periodoMesCorriente()).toBe('2026-11');
    } finally {
      vi.useRealTimers();
    }
  });

  it('valida datos de pago y normaliza teléfonos argentinos para WhatsApp', () => {
    expect(
      validarPago({
        contrato_id: 1,
        monto: '100000',
        fecha_pago: '2026-11-05',
        periodo: '',
        medio_pago: 'efectivo',
        concepto: 'ALQUILER',
      }),
    ).toHaveProperty('periodo');

    expect(
      validarPago({
        contrato_id: 1,
        monto: '100000',
        fecha_pago: '2026-11-05',
        periodo: '',
        medio_pago: 'efectivo',
        concepto: 'DEPOSITO',
      }),
    ).toEqual({});

    expect(normalizarTelefonoAR('0370-154123456')).toBe('549370154123456');
    expect(normalizarTelefonoAR('154123456')).toBe('5494123456');
  });
});
