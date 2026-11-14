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

// PUT /auth/mi-perfil -> rectificación de los propios datos personales.
// El backend valida duplicados (409) y formatos (400).
export const actualizarMiPerfil = async (datos) => {
  const respuesta = await api.put('/auth/mi-perfil', datos);
  return respuesta.data?.data ?? null;
};

// PUT /auth/mi-perfil/password -> rota la clave confirmando la actual.
// Devuelve un token nuevo porque la rotación revoca los JWT en vuelo.
export const cambiarMiClave = async (passwordActual, nuevaClave) => {
  const respuesta = await api.put('/auth/mi-perfil/password', {
    password_actual: passwordActual,
    new_password: nuevaClave,
  });
  const cuerpo = respuesta.data?.data ?? respuesta.data ?? {};
  return {
    token: cuerpo.token ?? null,
    usuario: cuerpo.usuario ?? null,
    mensaje: respuesta.data?.message ?? '',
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
