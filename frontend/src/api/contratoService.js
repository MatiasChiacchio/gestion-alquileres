import api from './client';

// Trae la lista de contratos desde Flask
export const getContratos = async () => {
  const response = await api.get('/contratos/');
  return response.data.data;
};

// Crea un contrato nuevo en Flask
export const createContrato = async (data) => {
  const response = await api.post('/contratos/', data);
  return response.data.data;
};
