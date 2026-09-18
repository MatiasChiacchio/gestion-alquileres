import api from './client';

// Trae las alertas operativas (contratos por vencer y mora del mes)
export const getAlertas = async () => {
  const response = await api.get('/alertas/');
  return response.data.data;
};
