/* eslint-disable react-refresh/only-export-components -- Provider + hook co-ubicados a propósito */
import { createContext, useContext, useEffect } from 'react';

// Tema fijo: la aplicación es dark-first. Se conservan el Provider y el hook
// para no romper las importaciones existentes (main.jsx).
const ThemeContext = createContext({ theme: 'dark', toggleTheme: () => {} });

export function ThemeProvider({ children }) {
  useEffect(() => {
    document.documentElement.classList.add('dark');
    document.documentElement.style.colorScheme = 'dark';
  }, []);

  return <ThemeContext.Provider value={{ theme: 'dark', toggleTheme: () => {} }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
