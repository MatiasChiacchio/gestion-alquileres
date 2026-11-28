/* eslint-disable react-refresh/only-export-components -- Provider + hook co-ubicados a propósito */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  CLAVE_TOKEN,
  CLAVE_USUARIO,
  guardarToken,
  guardarUsuario,
  limpiarSesion,
  obtenerToken,
  obtenerUsuarioGuardado,
} from '../api/authStorage';
import { login as loginServicio, logout as logoutServicio, obtenerUsuarioActual, renovarToken } from '../api/authService';

const AuthContext = createContext({
  usuario: null,
  token: null,
  isAuthenticated: false,
  isAdmin: false,
  isOperador: false,
  cargando: true,
  login: async () => {},
  logout: () => {},
  renovarSesion: async () => {},
  sincronizarSesion: () => {},
});

export function AuthProvider({ children }) {
  const [usuario, setUsuario] = useState(null);
  const [token, setToken] = useState(null);
  const [cargando, setCargando] = useState(true);

  // Al montar: si hay token persistido, validarlo contra /auth/me.
  // Ante 401/403 reales se limpia la sesión; ante caída de red o 502/503
  // transitorios (cold start de Render) se conserva el cache local.
  useEffect(() => {
    let cancelado = false;
    const restaurar = async () => {
      const tokenGuardado = obtenerToken();
      if (!tokenGuardado) {
        if (!cancelado) setCargando(false);
        return;
      }
      try {
        const actual = await obtenerUsuarioActual();
        if (!cancelado) {
          setToken(tokenGuardado);
          setUsuario(actual ?? obtenerUsuarioGuardado());
          if (actual) guardarUsuario(actual);
        }
      } catch (err) {
        if (cancelado) return;
        const estado = err?.response?.status;
        if (estado === 401 || estado === 403) {
          limpiarSesion();
          setToken(null);
          setUsuario(null);
        } else {
          setToken(tokenGuardado);
          setUsuario(obtenerUsuarioGuardado());
        }
      } finally {
        if (!cancelado) setCargando(false);
      }
    };
    restaurar();
    return () => { cancelado = true; };
  }, []);

  // Sincronización entre pestañas (logout, renovación de JWT o edición de perfil).
  useEffect(() => {
    const alCambiarStorage = (evento) => {
      if (evento.key === null) {
        setToken(null);
        setUsuario(null);
        return;
      }
      if (evento.key === CLAVE_TOKEN) {
        const nuevoToken = evento.newValue;
        setToken(nuevoToken);
        if (!nuevoToken) setUsuario(null);
        else setUsuario(obtenerUsuarioGuardado());
        return;
      }
      if (evento.key === CLAVE_USUARIO) {
        setUsuario(obtenerUsuarioGuardado());
      }
    };
    window.addEventListener('storage', alCambiarStorage);
    return () => window.removeEventListener('storage', alCambiarStorage);
  }, []);

  const login = useCallback(async (username, password) => {
    const { token: nuevoToken, usuario: nuevoUsuario } = await loginServicio(username, password);
    setToken(nuevoToken);
    setUsuario(nuevoUsuario ?? null);
    return nuevoUsuario;
  }, []);

  // Salida garantizada e inmediata: el estado y el almacenamiento local se
  // limpian de forma síncrona para evitar ventanas con JWT activo antes de
  // redirigir a /login; la revocación en servidor corre en paralelo (best effort).
  const logout = useCallback(async () => {
    setToken(null);
    setUsuario(null);
    try {
      await logoutServicio();
    } catch {
      limpiarSesion();
    }
  }, []);

  // Renovación silenciosa (sesión deslizante): reemplaza el token vigente
  // por uno nuevo con expiración extendida, sin cerrar la sesión.
  const renovarSesion = useCallback(async () => {
    const { token: nuevoToken, usuario: nuevoUsuario } = await renovarToken();
    setToken(nuevoToken);
    if (nuevoUsuario) setUsuario(nuevoUsuario);
    return nuevoToken;
  }, []);

  // Sincroniza el estado tras una edición del propio perfil (o una rotación
  // de contraseña, que además trae un token nuevo). Persiste ambos valores
  // para que el refresco de la página conserve los datos actualizados.
  const sincronizarSesion = useCallback(({ usuario: nuevoUsuario, token: nuevoToken } = {}) => {
    if (nuevoToken) {
      guardarToken(nuevoToken);
      setToken(nuevoToken);
    }
    if (nuevoUsuario) {
      guardarUsuario(nuevoUsuario);
      setUsuario(nuevoUsuario);
    }
  }, []);

  const valor = useMemo(
    () => ({
      usuario,
      token,
      isAuthenticated: Boolean(token),
      isAdmin: usuario?.rol === 'ADMIN',
      isOperador: usuario?.rol === 'OPERADOR',
      cargando,
      login,
      logout,
      renovarSesion,
      sincronizarSesion,
    }),
    [usuario, token, cargando, login, logout, renovarSesion, sincronizarSesion],
  );

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
