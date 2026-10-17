/* eslint-disable react-refresh/only-export-components -- Provider + hook co-ubicados a propósito */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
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
});

export function AuthProvider({ children }) {
  const [usuario, setUsuario] = useState(null);
  const [token, setToken] = useState(null);
  const [cargando, setCargando] = useState(true);

  // Al montar: si hay token persistido, validarlo contra /auth/me.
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
        }
      } catch {
        if (!cancelado) limpiarSesion();
      } finally {
        if (!cancelado) setCargando(false);
      }
    };
    restaurar();
    return () => { cancelado = true; };
  }, []);

  const login = useCallback(async (username, password) => {
    const { token: nuevoToken, usuario: nuevoUsuario } = await loginServicio(username, password);
    setToken(nuevoToken);
    setUsuario(nuevoUsuario ?? null);
    return nuevoUsuario;
  }, []);

  // Salida garantizada: aunque falle la red, el estado se resetea en
  // `finally` (el servicio ya limpió el almacenamiento) y quien llama
  // redirige a /login.
  const logout = useCallback(async () => {
    try {
      await logoutServicio();
    } catch {
      limpiarSesion();
    } finally {
      setToken(null);
      setUsuario(null);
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
    }),
    [usuario, token, cargando, login, logout, renovarSesion],
  );

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
