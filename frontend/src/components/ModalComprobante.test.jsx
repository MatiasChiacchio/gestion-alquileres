import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModalComprobante from './ModalComprobante.jsx';

const obtenerEnlaceReciboMock = vi.fn();
const apiGetMock = vi.fn();

vi.mock('../api/pagoService', () => ({
  obtenerEnlaceRecibo: (...args) => obtenerEnlaceReciboMock(...args),
}));

vi.mock('../api/client', () => ({
  default: {
    get: (...args) => apiGetMock(...args),
  },
}));

describe('ModalComprobante', () => {
  const inquilinoBase = { nombre: 'Carla', apellido: 'Gómez', dni: '30111222', telefono: '' };
  const propiedadBase = { direccion: 'Av. 25 de Mayo 100', tipo: 'Departamento', expensas: 25000 };

  beforeEach(() => {
    obtenerEnlaceReciboMock.mockReset();
    apiGetMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('muestra desglose histórico con mora, habilita copiar enlace sin teléfono y maneja error PDF inline', async () => {
    obtenerEnlaceReciboMock.mockResolvedValueOnce({
      url: 'https://api.rentasimple.example/api/pagos/7/recibo?token=abc',
    });
    apiGetMock.mockRejectedValueOnce(new Error('Network error'));

    const pagoVigente = {
      id: 7,
      contrato_id: 3,
      concepto: 'ALQUILER',
      estado: 'VIGENTE',
      fecha_pago: '2026-11-12',
      periodo: '2026-11',
      monto: 125000,
      interes_mora: 5000,
      canon_pactado_snapshot: 100000,
      expensas_snapshot: 20000,
      medio_pago: 'transferencia',
    };

    render(
      <ModalComprobante
        pago={pagoVigente}
        inquilino={inquilinoBase}
        propiedad={propiedadBase}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('COMPROBANTE DE PAGO DE ALQUILER')).toBeInTheDocument();
    expect(screen.getByText('Canon pactado')).toBeInTheDocument();
    expect(screen.getByText('Expensas')).toBeInTheDocument();
    expect(screen.getByText('Mora incluida')).toBeInTheDocument();

    const btnCopiar = screen.getByRole('button', { name: /Copiar enlace público/i });
    await waitFor(() => {
      expect(btnCopiar).toBeEnabled();
    });

    // Sin teléfono registrado, WhatsApp permanece deshabilitado aunque haya enlace.
    const btnWhatsapp = screen.getByRole('button', { name: /Enviar por WhatsApp/i });
    expect(btnWhatsapp).toBeDisabled();

    // Error al descargar PDF se reporta inline sin usar window.alert.
    fireEvent.click(screen.getByRole('button', { name: /Ver \/ Descargar PDF/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'No se pudo abrir el recibo PDF. Intentá nuevamente.',
      );
    });
  });

  it('muestra aviso de anulación y deshabilita acciones en pagos ANULADOS', () => {
    const pagoAnulado = {
      id: 9,
      contrato_id: 4,
      concepto: 'ALQUILER',
      estado: 'ANULADO',
      motivo_anulacion: 'Cargado por error en otro período',
      fecha_pago: '2026-11-12',
      periodo: '2026-11',
      monto: 100000,
      interes_mora: 0,
      medio_pago: 'efectivo',
    };

    render(
      <ModalComprobante
        pago={pagoAnulado}
        inquilino={{ ...inquilinoBase, telefono: '3704112233' }}
        propiedad={propiedadBase}
        onClose={vi.fn()}
      />,
    );

    expect(obtenerEnlaceReciboMock).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Pago anulado');
    expect(screen.getByRole('status')).toHaveTextContent('Cargado por error en otro período');
    expect(screen.getByRole('button', { name: /Enviar por WhatsApp/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ver \/ Descargar PDF/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Copiar enlace público/i })).toBeDisabled();
  });
});
