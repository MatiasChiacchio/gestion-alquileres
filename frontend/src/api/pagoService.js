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

// Actualiza un pago existente en Flask
export const updatePago = async (id, data) => {
  const response = await api.put(`/pagos/${id}`, data);
  return response.data.data;
};

// Elimina un registro de pago en Flask
export const deletePago = async (id) => {
  const response = await api.delete(`/pagos/${id}`);
  return response.data;
};
