import axios from 'axios';
import { limpiarSesion, obtenerToken } from './authStorage';

// Le decimos a Axios dónde está corriendo nuestro backend Flask
const api = axios.create({
  baseURL: 'http://127.0.0.1:5000/api',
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
