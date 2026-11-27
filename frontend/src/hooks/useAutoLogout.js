import { useCallback, useEffect, useRef } from 'react';

// Inactividad máxima antes del cierre automático: 15 minutos (900.000 ms).
const TIEMPO_INACTIVIDAD_MS = 15 * 60 * 1000;
const CLAVE_ACTIVIDAD_LOCAL = 'rentasimple_ultima_actividad';

// Actividad que reinicia el conteo (escuchas pasivas en window).
const EVENTOS_ACTIVIDAD = [
  'mousemove',
  'mousedown',
  'keydown',
  'touchstart',
  'scroll',
];

// Ventana mínima entre reinicios para no degradar el rendimiento ante
// ráfagas de mousemove/scroll (throttle liviano sin dependencias).
const UMBRAL_THROTTLE_MS = 1000;

function leerActividadCompartida() {
  try {
    const crudo = window.localStorage.getItem(CLAVE_ACTIVIDAD_LOCAL);
    const ts = Number(crudo);
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  } catch {
    return 0;
  }
}

function guardarActividadCompartida(ts) {
  try {
    window.localStorage.setItem(CLAVE_ACTIVIDAD_LOCAL, String(ts));
  } catch {
    // Almacenamiento bloqueado (modo privado estricto): continúa solo en memoria.
  }
}

/**
 * useAutoLogout: cierra la sesión tras inactividad prolongada compartida entre pestañas.
 */
export function useAutoLogout({
  tiempoInactividad = TIEMPO_INACTIVIDAD_MS,
  habilitado = true,
  alExpirar,
} = {}) {
  const temporizador = useRef(null);
  const ultimaActividad = useRef(0);
  const alExpirarRef = useRef(alExpirar);
  const programarRef = useRef(null);

  useEffect(() => {
    alExpirarRef.current = alExpirar;
  }, [alExpirar]);

  const limpiar = useCallback(() => {
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
  }, []);

  const programar = useCallback((espera = tiempoInactividad) => {
    limpiar();
    if (typeof alExpirarRef.current !== 'function') return;
    const ms = Math.max(50, espera);
    temporizador.current = setTimeout(() => {
      const compartida = leerActividadCompartida();
      const transcurrido = Date.now() - Math.max(ultimaActividad.current, compartida);
      if (transcurrido < tiempoInactividad) {
        ultimaActividad.current = Math.max(ultimaActividad.current, compartida);
        programarRef.current?.(tiempoInactividad - transcurrido);
        return;
      }
      alExpirarRef.current?.();
    }, ms);
  }, [limpiar, tiempoInactividad]);

  useEffect(() => {
    programarRef.current = programar;
  }, [programar]);

  const reiniciar = useCallback(() => {
    const ahora = Date.now();
    ultimaActividad.current = ahora;
    guardarActividadCompartida(ahora);
    programar(tiempoInactividad);
  }, [programar, tiempoInactividad]);

  const manejarActividad = useCallback(() => {
    const ahora = Date.now();
    if (ahora - ultimaActividad.current < UMBRAL_THROTTLE_MS) return;
    ultimaActividad.current = ahora;
    guardarActividadCompartida(ahora);
    programar(tiempoInactividad);
  }, [programar, tiempoInactividad]);

  useEffect(() => {
    if (!habilitado) {
      limpiar();
      return undefined;
    }
    const ahora = Date.now();
    ultimaActividad.current = ahora;
    guardarActividadCompartida(ahora);
    programar(tiempoInactividad);

    const alCambiarStorage = (evento) => {
      if (evento.key !== CLAVE_ACTIVIDAD_LOCAL) return;
      const remota = Number(evento.newValue);
      if (Number.isFinite(remota) && remota > ultimaActividad.current) {
        ultimaActividad.current = remota;
        const restante = tiempoInactividad - (Date.now() - remota);
        if (restante > 0) programar(restante);
      }
    };

    EVENTOS_ACTIVIDAD.forEach((evento) => {
      window.addEventListener(evento, manejarActividad, { passive: true });
    });
    window.addEventListener('storage', alCambiarStorage);
    return () => {
      EVENTOS_ACTIVIDAD.forEach((evento) => {
        window.removeEventListener(evento, manejarActividad);
      });
      window.removeEventListener('storage', alCambiarStorage);
      limpiar();
    };
  }, [habilitado, programar, tiempoInactividad, manejarActividad, limpiar]);

  return { reiniciar, limpiar };
}

export default useAutoLogout;
