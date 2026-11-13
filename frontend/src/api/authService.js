import api from './client';
import {
  guardarToken,
  guardarUsuario,
  limpiarSesion,
  obtenerUsuarioGuardado,
} from './authStorage';

export { limpiarSesion, obtenerUsuarioGuardado };

// POST /auth/login -> { token, usuario }; tolera envoltura { data: ... }
// Acepta usuario o correo en un único campo y siempre envía la clave `username`.
export const login = async (username, password) => {
  const identificador = String(username ?? '').trim();
  const respuesta = await api.post('/auth/login', { username: identificador, password });
  const cuerpo = respuesta.data?.data ?? respuesta.data ?? {};
  const { token, usuario } = cuerpo;
  if (!token) throw new Error('Respuesta de autenticación inválida.');
  guardarToken(token);
  if (usuario) guardarUsuario(usuario);
  return { token, usuario };
};

// GET /auth/me -> valida el token y retorna el usuario actual
export const obtenerUsuarioActual = async () => {
  const respuesta = await api.get('/auth/me');
  return respuesta.data?.data ?? respuesta.data?.usuario ?? null;
};

// POST /auth/refresh -> renueva el JWT de una sesión vigente (sesión
// deslizante). Requiere un Bearer aún válido; guarda el token nuevo.
export const renovarToken = async () => {
  const respuesta = await api.post('/auth/refresh');
  const cuerpo = respuesta.data?.data ?? respuesta.data ?? {};
  const { token, usuario } = cuerpo;
  if (!token) throw new Error('Respuesta de renovación inválida.');
  guardarToken(token);
  if (usuario) guardarUsuario(usuario);
  return { token, usuario };
};

// GET /auth/mi-cuenta/exportar -> descarga JSON con todos los datos de la
// cuenta (derecho de acceso). El backend exige rol ADMIN.
export const exportarDatosCuenta = async () => {
  const respuesta = await api.get('/auth/mi-cuenta/exportar', {
    responseType: 'blob',
  });
  const disposicion = respuesta.headers?.['content-disposition'] ?? '';
  const coincidencia = /filename="?([^";]+)"?/i.exec(disposicion);
  return {
    blob: respuesta.data,
    filename: coincidencia?.[1] || 'rentasimple-datos-cuenta.json',
  };
};

// DELETE /auth/mi-cuenta -> baja total de la cuenta (derecho de supresión).
// Exige la contraseña actual como confirmación explícita. Solo ADMIN.
export const eliminarCuenta = async (password) => {
  const respuesta = await api.delete('/auth/mi-cuenta', {
    data: { password },
  });
  return respuesta.data?.message ?? '';
};

// POST /auth/forgot-password -> mensaje genérico (anti-enumeración)
export const solicitarRecuperacion = async (email) => {
  const respuesta = await api.post('/auth/forgot-password', { email });
  return respuesta.data?.message ?? '';
};

// POST /auth/reset-password -> mensaje de éxito o lanza error con detalle
export const restablecerClave = async (token, new_password) => {
  const respuesta = await api.post('/auth/reset-password', { token, new_password });
  return respuesta.data?.message ?? '';
};

// Cierra la sesión: revoca el JWT en el servidor (best effort, ruta
// idempotente que siempre responde 200) y limpia lo local en `finally`
// para que ningún 401/timeout/fallo de red rompa la salida.
export const logout = async () => {
  try {
    await api.post('/auth/logout');
  } catch {
    // Sin red o servidor caído: igual se limpia local (fail-closed UX).
  } finally {
    limpiarSesion();
  }
};
