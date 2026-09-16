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

// Actualiza un inquilino existente en Flask
export const updateInquilino = async (id, data) => {
  const response = await api.put(`/inquilinos/${id}`, data);
  return response.data.data;
};

// Elimina un inquilino (física si no tiene contratos, 409 si está vinculado)
export const deleteInquilino = async (id) => {
  const response = await api.delete(`/inquilinos/${id}`);
  return response.data;
};
