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

// Ante un 401 (token ausente/expirado/inválido): limpia y manda al login
api.interceptors.response.use(
  (respuesta) => respuesta,
  (error) => {
    if (error?.response?.status === 401 && window.location.pathname !== '/login') {
      limpiarSesion();
      window.location.href = '/login';
    }
    return Promise.reject(error);
  },
);

export default api;
