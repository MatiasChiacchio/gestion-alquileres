import api from './client';

// Estado de vinculación de Mercado Pago de la cuenta (sin tokens).
export const getEstadoMercadoPago = async () => {
  const response = await api.get('/mercadopago/estado');
  return response.data.data;
};

// URL de autorización OAuth (solo ADMIN).
export const getOAuthUrl = async () => {
  const response = await api.get('/mercadopago/oauth-url');
  return response.data.data;
};

// Intercambia el code OAuth (validando state anti-CSRF) y guarda tokens cifrados (solo ADMIN).
export const vincularConCodigo = async (code, state) => {
  const response = await api.post('/mercadopago/oauth/callback', { code, state });
  return response.data.data;
};

// Fallback sin OAuth: valida y guarda un access_token provisto (solo ADMIN).
export const vincularManual = async (accessToken, publicKey) => {
  const response = await api.post('/mercadopago/vinculacion-manual', {
    access_token: accessToken,
    ...(publicKey ? { public_key: publicKey } : {}),
  });
  return response.data.data;
};

// Desvincula la cuenta (solo ADMIN).
export const desvincularMercadoPago = async () => {
  const response = await api.delete('/mercadopago/vinculacion');
  return response.data.data;
};

// Genera el link de pago para contrato + período (ADMIN y OPERADOR).
// Retorna { init_point, preference_id, external_reference, monto_total, ... }.
export const crearPreferenciaCobro = async (contratoId, periodo) => {
  const response = await api.post('/mercadopago/preferencias', {
    contrato_id: contratoId,
    periodo,
  });
  return response.data.data;
};
