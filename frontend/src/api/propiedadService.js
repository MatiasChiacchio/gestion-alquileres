import api from './client';

// Función para traer la lista de propiedades desde Flask
export const getPropiedades = async () => {
  const response = await api.get('/propiedades/');
  return response.data.data;
};