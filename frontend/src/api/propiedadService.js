import api from './client';

// Función para traer la lista de propiedades desde Flask
export const getPropiedades = async () => {
  const response = await api.get('/propiedades/');
  return response.data.data;
};

// Crea una propiedad nueva en Flask
export const createPropiedad = async (data) => {
  const response = await api.post('/propiedades/', data);
  return response.data.data;
};