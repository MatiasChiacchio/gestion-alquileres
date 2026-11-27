import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MpCallbackPage from './MpCallbackPage.jsx';

const vincularConCodigoMock = vi.fn();

vi.mock('../api/mercadopagoService.js', () => ({
  vincularConCodigo: (...args) => vincularConCodigoMock(...args),
}));

function DestinoPagos() {
  const location = useLocation();
  const aviso = location.state?.avisoCobro;
  return (
    <div>
      <span data-testid="tipo-aviso">{aviso?.tipo ?? ''}</span>
      <span data-testid="mensaje-aviso">{aviso?.mensaje ?? ''}</span>
    </div>
  );
}

const renderCallback = (rutaInicial) =>
  render(
    <MemoryRouter initialEntries={[rutaInicial]}>
      <Routes>
        <Route path="/mercadopago/callback" element={<MpCallbackPage />} />
        <Route path="/pagos" element={<DestinoPagos />} />
      </Routes>
    </MemoryRouter>,
  );

describe('MpCallbackPage', () => {
  beforeEach(() => {
    vincularConCodigoMock.mockReset();
  });

  it('redirige con aviso de error si Mercado Pago retorna ?error=', async () => {
    renderCallback('/mercadopago/callback?error=access_denied');

    await waitFor(() => {
      expect(screen.getByTestId('tipo-aviso')).toHaveTextContent('error');
    });
    expect(screen.getByTestId('mensaje-aviso').textContent).toMatch(/Cancelaste la autorización/i);
    expect(vincularConCodigoMock).not.toHaveBeenCalled();
  });

  it('redirige con error si faltan code o state', async () => {
    renderCallback('/mercadopago/callback?code=solo-codigo');

    await waitFor(() => {
      expect(screen.getByTestId('tipo-aviso')).toHaveTextContent('error');
    });
    expect(screen.getByTestId('mensaje-aviso').textContent).toMatch(/incompleta/i);
    expect(vincularConCodigoMock).not.toHaveBeenCalled();
  });

  it('canjea code y state y redirige a /pagos con confirmación exitosa', async () => {
    vincularConCodigoMock.mockResolvedValueOnce({ conectado: true });
    renderCallback('/mercadopago/callback?code=mp-code-1&state=csrf-state-1');

    await waitFor(() => {
      expect(screen.getByTestId('tipo-aviso')).toHaveTextContent('exito');
    });
    expect(vincularConCodigoMock).toHaveBeenCalledWith('mp-code-1', 'csrf-state-1');
    expect(screen.getByTestId('mensaje-aviso').textContent).toMatch(/quedó conectada/i);
  });

  it('informa el error de backend si falla el canje OAuth', async () => {
    vincularConCodigoMock.mockRejectedValueOnce({
      response: { data: { error: 'State OAuth inválido o expirado.' } },
    });
    renderCallback('/mercadopago/callback?code=mp-code-2&state=csrf-bad');

    await waitFor(() => {
      expect(screen.getByTestId('tipo-aviso')).toHaveTextContent('error');
    });
    expect(screen.getByTestId('mensaje-aviso')).toHaveTextContent(
      'State OAuth inválido o expirado.',
    );
  });
});
