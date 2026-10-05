import api from './client';

// Trae la lista de propietarios (beneficiarios) desde Flask
export const getPropietarios = async () => {
  const response = await api.get('/propietarios/');
  return response.data.data;
};

// Detalle de un propietario
export const getPropietario = async (id) => {
  const response = await api.get(`/propietarios/${id}`);
  return response.data.data;
};

// Alias exigido por la especificación del módulo
export const getPropietarioById = getPropietario;

// Crea un propietario nuevo en Flask
export const createPropietario = async (data) => {
  const response = await api.post('/propietarios/', data);
  return response.data.data;
};

// Actualiza un propietario existente en Flask
export const updatePropietario = async (id, data) => {
  const response = await api.put(`/propietarios/${id}`, data);
  return response.data.data;
};

// Elimina un propietario (409 si tiene propiedades asignadas, solo ADMIN)
export const deletePropietario = async (id) => {
  const response = await api.delete(`/propietarios/${id}`);
  return response.data;
};

// Rendición mensual de recaudación: { mes: 1-12, anio: 2020-2100 }
export const getResumenPropietario = async (id, { mes, anio }) => {
  const response = await api.get(`/propietarios/${id}/resumen`, {
    params: { mes, anio },
  });
  return response.data.data;
};

// Descarga la liquidación mensual en PDF y la guarda en el navegador
export const descargarPdfResumen = async (id, { mes, anio }) => {
  const response = await api.get(`/propietarios/${id}/resumen/pdf`, {
    params: { mes, anio },
    responseType: 'blob',
  });
  const blob = new Blob([response.data], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `rendicion_${id}_${anio}_${String(mes).padStart(2, '0')}.pdf`;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
};
