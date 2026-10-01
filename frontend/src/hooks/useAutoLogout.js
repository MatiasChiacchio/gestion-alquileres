import { useCallback, useEffect, useRef } from 'react';

// Inactividad máxima antes del cierre automático: 15 minutos (900.000 ms).
export const TIEMPO_INACTIVIDAD_MS = 15 * 60 * 1000;

// Actividad que reinicia el conteo (escuchas pasivas en window).
export const EVENTOS_ACTIVIDAD = [
  'mousemove',
  'mousedown',
  'keydown',
  'touchstart',
  'scroll',
];

// Ventana mínima entre reinicios para no degradar el rendimiento ante
// ráfagas de mousemove/scroll (throttle liviano sin dependencias).
const UMBRAL_THROTTLE_MS = 1000;

/**
 * useAutoLogout: cierra la sesión tras inactividad prolongada.
 *
 * @param {object} opciones
 * @param {number} opciones.tiempoInactividad - ms sin actividad antes de expirar (por defecto 15 min).
 * @param {boolean} opciones.habilitado - el temporizador solo corre si hay sesión activa.
 * @param {Function} opciones.alExpirar - callback al cumplirse el tiempo (logout + redirect).
 */
export function useAutoLogout({
  tiempoInactividad = TIEMPO_INACTIVIDAD_MS,
  habilitado = true,
  alExpirar,
} = {}) {
  const temporizador = useRef(null);
  const ultimaActividad = useRef(0);
  const alExpirarRef = useRef(alExpirar);

  // Evita clausuras obsoletas sin re-suscribir listeners en cada render.
  useEffect(() => {
    alExpirarRef.current = alExpirar;
  }, [alExpirar]);

  const limpiar = useCallback(() => {
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
  }, []);

  const reiniciar = useCallback(() => {
    limpiar();
    if (typeof alExpirarRef.current !== 'function') return;
    temporizador.current = setTimeout(() => {
      alExpirarRef.current?.();
    }, tiempoInactividad);
  }, [limpiar, tiempoInactividad]);

  const manejarActividad = useCallback(() => {
    const ahora = Date.now();
    // Throttle: ignora eventos dentro de la ventana para no reprogramar
    // el setTimeout en cada píxel de movimiento ni forzar re-renders.
    if (ahora - ultimaActividad.current < UMBRAL_THROTTLE_MS) return;
    ultimaActividad.current = ahora;
    reiniciar();
  }, [reiniciar]);

  useEffect(() => {
    if (!habilitado) {
      limpiar();
      return undefined;
    }
    ultimaActividad.current = Date.now();
    reiniciar();
    EVENTOS_ACTIVIDAD.forEach((evento) => {
      window.addEventListener(evento, manejarActividad, { passive: true });
    });
    return () => {
      EVENTOS_ACTIVIDAD.forEach((evento) => {
        window.removeEventListener(evento, manejarActividad);
      });
      limpiar();
    };
  }, [habilitado, reiniciar, manejarActividad, limpiar]);

  return { reiniciar, limpiar };
}

export default useAutoLogout;
