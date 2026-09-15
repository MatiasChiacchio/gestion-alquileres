import api from './client';

// Trae la lista de pagos desde Flask
export const getPagos = async () => {
  const response = await api.get('/pagos/');
  return response.data.data;
};

// Registra un pago nuevo en Flask
export const createPago = async (data) => {
  const response = await api.post('/pagos/', data);
  return response.data.data;
};
