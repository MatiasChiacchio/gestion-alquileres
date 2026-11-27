import api from './client';

// Trae la lista de inquilinos desde Flask (?incluir_inactivos= opcional)
export const getInquilinos = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.incluir_inactivos) params.incluir_inactivos = 'true';
  const response = await api.get('/inquilinos/', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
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

// Archiva lógicamente un inquilino sin contrato activo (solo ADMIN)
export const archivarInquilino = async (id) => {
  const response = await api.patch(`/inquilinos/${id}/archivar`);
  return response.data.data;
};

// Reactiva un inquilino archivado (solo ADMIN)
export const reactivarInquilino = async (id) => {
  const response = await api.patch(`/inquilinos/${id}/reactivar`);
  return response.data.data;
};

// Elimina un inquilino (física si no tiene contratos con pagos, 409 si está vinculado)
export const deleteInquilino = async (id) => {
  const response = await api.delete(`/inquilinos/${id}`);
  return response.data;
};
