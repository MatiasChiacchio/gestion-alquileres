import api from './client';

// Trae la lista de propietarios (beneficiarios) desde Flask
export const getPropietarios = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.incluir_inactivos) params.incluir_inactivos = 'true';
  const response = await api.get('/propietarios/', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Detalle de un propietario
export const getPropietario = async (id, opciones = {}) => {
  const response = await api.get(`/propietarios/${id}`, {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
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

// Archiva lógicamente un propietario sin propiedades activas (solo ADMIN)
export const archivarPropietario = async (id) => {
  const response = await api.patch(`/propietarios/${id}/archivar`);
  return response.data.data;
};

// Reactiva un propietario archivado (solo ADMIN)
export const reactivarPropietario = async (id) => {
  const response = await api.patch(`/propietarios/${id}/reactivar`);
  return response.data.data;
};

// Elimina un propietario (409 si tiene propiedades asignadas, solo ADMIN)
export const deletePropietario = async (id) => {
  const response = await api.delete(`/propietarios/${id}`);
  return response.data;
};

// Rendición mensual de recaudación: { mes: 1-12, anio: 2020-2100 }
export const getResumenPropietario = async (id, { mes, anio }, opciones = {}) => {
  const response = await api.get(`/propietarios/${id}/resumen`, {
    params: { mes, anio },
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Abre la liquidación mensual en PDF en una pestaña nueva del navegador
// (visor integrado: el usuario la visualiza y puede descargarla desde los controles nativos)
export const descargarPdfResumen = async (id, { mes, anio }) => {
  const response = await api.get(`/propietarios/${id}/resumen/pdf`, {
    params: { mes, anio },
    responseType: 'blob',
  });
  const nombreArchivo = `rendicion_${id}_${anio}_${String(mes).padStart(2, '0')}.pdf`;
  const blob = new Blob([response.data], { type: 'application/pdf' });
  const fileURL = URL.createObjectURL(blob);
  const ventana = window.open(fileURL, '_blank', 'noopener,noreferrer');
  if (!ventana) {
    // Pop-ups bloqueados: respaldo con descarga directa.
    const enlace = document.createElement('a');
    enlace.href = fileURL;
    enlace.download = nombreArchivo;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
  }
  // Libera el recurso tras un margen para que la pestaña alcance a cargar el PDF.
  setTimeout(() => URL.revokeObjectURL(fileURL), 60000);
  return fileURL;
};
