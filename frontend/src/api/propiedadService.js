import api from './client';

// Trae la lista de propiedades desde Flask (?incluir_inactivos= opcional)
export const getPropiedades = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.incluir_inactivos) params.incluir_inactivos = 'true';
  if (filtros.estado) params.estado = filtros.estado;
  if (filtros.tipo) params.tipo = filtros.tipo;
  const response = await api.get('/propiedades/', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Crea una propiedad nueva en Flask
export const createPropiedad = async (data) => {
  const response = await api.post('/propiedades/', data);
  return response.data.data;
};

// Actualiza una propiedad existente en Flask
export const updatePropiedad = async (id, data) => {
  const response = await api.put(`/propiedades/${id}`, data);
  return response.data.data;
};

// Actualiza solo el monto habitual de expensas (endpoint dedicado).
// Impacta en cobros futuros/pendientes; no altera pagos ya registrados.
export const updateExpensasPropiedad = async (id, expensas) => {
  const response = await api.patch(`/propiedades/${id}/expensas`, { expensas });
  return response.data.data;
};

// Archiva lógicamente una propiedad sin contrato activo (solo ADMIN)
export const archivarPropiedad = async (id) => {
  const response = await api.patch(`/propiedades/${id}/archivar`);
  return response.data.data;
};

// Reactiva una propiedad archivada (solo ADMIN)
export const reactivarPropiedad = async (id) => {
  const response = await api.patch(`/propiedades/${id}/reactivar`);
  return response.data.data;
};

// Elimina una propiedad (física si no tiene contratos, 409 si está vinculada)
export const deletePropiedad = async (id) => {
  const response = await api.delete(`/propiedades/${id}`);
  return response.data;
};
