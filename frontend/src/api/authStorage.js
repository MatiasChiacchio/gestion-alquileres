// Persistencia de la sesión JWT en localStorage (sin dependencias).
export const CLAVE_TOKEN = 'auth_token';
export const CLAVE_USUARIO = 'auth_usuario';

// Guarda el token en localStorage para persistir la sesión
export const guardarToken = (token) => {
  window.localStorage.setItem(CLAVE_TOKEN, token);
};

// Lee el token persistido (o null si no hay sesión)
export const obtenerToken = () => window.localStorage.getItem(CLAVE_TOKEN);

// Guarda los datos del usuario logueado para mostrarlos sin pedir /me
export const guardarUsuario = (usuario) => {
  window.localStorage.setItem(CLAVE_USUARIO, JSON.stringify(usuario));
};

// Lee el usuario persistido (o null si no hay sesión)
export const obtenerUsuarioGuardado = () => {
  try {
    const crudo = window.localStorage.getItem(CLAVE_USUARIO);
    return crudo ? JSON.parse(crudo) : null;
  } catch {
    return null;
  }
};

// Limpia token y usuario (cierre de sesión o 401 del backend)
export const limpiarSesion = () => {
  window.localStorage.removeItem(CLAVE_TOKEN);
  window.localStorage.removeItem(CLAVE_USUARIO);
  // Cierre total: por si alguna vista guardó credenciales en la sesión.
  try {
    window.sessionStorage.removeItem(CLAVE_TOKEN);
    window.sessionStorage.removeItem(CLAVE_USUARIO);
  } catch {
    // sessionStorage puede no estar disponible (SSR/tests): se ignora.
  }
};
