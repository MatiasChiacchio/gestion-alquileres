/* eslint-disable react-refresh/only-export-components -- Provider + hook co-ubicados a propósito */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const CLAVE_TEMA = 'app-theme';

const leerTemaInicial = () => {
  if (typeof window !== 'undefined') {
    const guardado = window.localStorage.getItem(CLAVE_TEMA);
    if (guardado === 'light' || guardado === 'dark') return guardado;
  }
  return 'dark';
};

const ThemeContext = createContext({ theme: 'dark', toggleTheme: () => {} });

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(leerTemaInicial);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem(CLAVE_TEMA, theme);
    } catch {
      // localStorage no disponible: el tema igual aplica en memoria.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((previo) => (previo === 'dark' ? 'light' : 'dark'));
  }, []);

  const valor = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={valor}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
