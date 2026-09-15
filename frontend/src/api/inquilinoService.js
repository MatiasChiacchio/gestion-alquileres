import api from './client';

// Trae la lista de inquilinos desde Flask
export const getInquilinos = async () => {
  const response = await api.get('/inquilinos/');
  return response.data.data;
};

// Crea un inquilino nuevo en Flask
export const createInquilino = async (data) => {
  const response = await api.post('/inquilinos/', data);
  return response.data.data;
};
