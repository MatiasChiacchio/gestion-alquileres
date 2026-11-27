import axios from 'axios';
import { limpiarSesion, obtenerToken } from './authStorage';

// Le decimos a Axios dónde está corriendo nuestro backend Flask.
// URL configurable por entorno (https en producción); '/api' como valor base.
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 20000,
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

// Rutas de API donde un 401 responde al propio formulario y no debe
// considerarse una sesión vencida.
const RUTAS_SIN_LOGOUT_FORZADO = [
  '/auth/login',
  '/auth/forgot-password',
  '/auth/reset-password',
];

// Rutas públicas del navegador que nunca deben redirigirse a /login.
const RUTAS_PUBLICAS_NAVEGADOR = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/privacidad',
];

const esRutaSinLogoutForzado = (url = '') =>
  RUTAS_SIN_LOGOUT_FORZADO.some((ruta) => String(url).includes(ruta));

let redirigiendoALogin = false;

export const resetearEstadoRedireccion401 = () => {
  redirigiendoALogin = false;
};

// Ante un 401 real del backend (token ausente/expirado/inválido o revocado):
// limpia y manda al login una sola vez aunque fallen varias peticiones en paralelo.
api.interceptors.response.use(
  (respuesta) => respuesta,
  (error) => {
    const estado = error?.response?.status;
    const urlPeticion = error?.config?.url ?? '';
    const rutaActual = window.location.pathname;
    if (
      estado === 401 &&
      !esRutaSinLogoutForzado(urlPeticion) &&
      !RUTAS_PUBLICAS_NAVEGADOR.includes(rutaActual) &&
      !redirigiendoALogin
    ) {
      redirigiendoALogin = true;
      limpiarSesion();
      setTimeout(() => {
        redirigiendoALogin = false;
      }, 3000);
      window.location.href = '/login?motivo=sesion-expirada';
    }
    return Promise.reject(error);
  },
);

export default api;
