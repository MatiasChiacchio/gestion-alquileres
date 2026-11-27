import api from './client';

// Trae todos los usuarios (solo ADMIN)
export const getUsuarios = async (opciones = {}) => {
  const response = await api.get('/usuarios/', {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Crea un usuario nuevo por parte del administrador
export const createUsuario = async (data) => {
  const response = await api.post('/usuarios/', data);
  return response.data;
};

// Actualiza datos personales (nombre, username, email) — 409 ante duplicados
export const actualizarUsuario = async (id, data) => {
  const response = await api.put(`/usuarios/${id}`, data);
  return response.data.data;
};

// Conmuta la baja lógica (activo true/false)
export const cambiarEstadoUsuario = async (id, activo) => {
  const response = await api.put(`/usuarios/${id}/estado`, { activo });
  return response.data.data;
};

// Actualiza el rol ('ADMIN' <-> 'OPERADOR')
export const cambiarRolUsuario = async (id, rol) => {
  const response = await api.put(`/usuarios/${id}/rol`, { rol });
  return response.data.data;
};

// El administrador asigna una nueva clave a un empleado
export const resetearClaveUsuario = async (id, new_password) => {
  const response = await api.post(`/usuarios/${id}/reset-password`, { new_password });
  return response.data;
};
