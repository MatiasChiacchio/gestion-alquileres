import api from './client';

// Trae las alertas operativas (contratos por vencer y mora del mes)
export const getAlertas = async (opciones = {}) => {
  const response = await api.get('/alertas/', {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};
