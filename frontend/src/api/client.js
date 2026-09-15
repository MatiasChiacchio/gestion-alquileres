import axios from 'axios';

// Le decimos a Axios dónde está corriendo nuestro backend Flask
const api = axios.create({
  baseURL: 'http://127.0.0.1:5000/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

export default api;