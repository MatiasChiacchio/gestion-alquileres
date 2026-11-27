import api from './client';

// Resumen consolidado del Panel de Control (una única petición con RBAC).
export const getResumenDashboard = async (opciones = {}) => {
  const response = await api.get('/dashboard/resumen', {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};
