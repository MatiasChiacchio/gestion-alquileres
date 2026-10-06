/* eslint-disable react-refresh/only-export-components -- Provider + hook co-ubicados a propósito */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  limpiarSesion,
  obtenerToken,
  obtenerUsuarioGuardado,
} from '../api/authStorage';
import { login as loginServicio, logout as logoutServicio, obtenerUsuarioActual } from '../api/authService';

const AuthContext = createContext({
  usuario: null,
  token: null,
  isAuthenticated: false,
  isAdmin: false,
  isOperador: false,
  cargando: true,
  login: async () => {},
  logout: () => {},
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
    }),
    [usuario, token, cargando, login, logout],
  );

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
