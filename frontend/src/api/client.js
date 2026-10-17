import axios from 'axios';
import { limpiarSesion, obtenerToken } from './authStorage';

// Le decimos a Axios dónde está corriendo nuestro backend Flask.
// URL configurable por entorno (https en producción); '/api' como valor base.
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Adjunta automáticamente 'Authorization: Bearer <token>' en cada petición
api.interceptors.request.use((config) => {
  const token = obtenerToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Rutas públicas (login/recuperación) donde un 401 responde al propio
// formulario y no debe considerarse una sesión vencida. El resto de las
// rutas (incluido /auth/refresh) sí cierran la sesión ante un 401 real.
const RUTAS_SIN_LOGOUT_FORZADO = [
  '/auth/login',
  '/auth/forgot-password',
  '/auth/reset-password',
];

const esRutaSinLogoutForzado = (url = '') =>
  RUTAS_SIN_LOGOUT_FORZADO.some((ruta) => String(url).includes(ruta));

// Ante un 401 real del backend (token ausente/expirado/inválido o revocado):
// limpia y manda al login con el motivo para mostrar el aviso
// ("sesion-expirada"). Solo actúa con respuesta del servidor (un error de
// red/timeout, sin `response`, no expulsa), excluye las rutas públicas y
// evita re-disparar el redirect si ya estamos en /login.
api.interceptors.response.use(
  (respuesta) => respuesta,
  (error) => {
    const estado = error?.response?.status;
    const urlPeticion = error?.config?.url ?? '';
    if (
      estado === 401 &&
      !esRutaSinLogoutForzado(urlPeticion) &&
      window.location.pathname !== '/login'
    ) {
      limpiarSesion();
      window.location.href = '/login?motivo=sesion-expirada';
    }
    return Promise.reject(error);
  },
);

export default api;
