import { useCallback, useEffect, useRef } from 'react';
import { obtenerToken } from '../api/authStorage';

// Renovación silenciosa del JWT (sesión deslizante): renueva el token a mitad
// de su vida útil para que un usuario activo no sea expulsado a mitad de la
// jornada, incluso con sesiones que superan la vigencia configurada.
// El cierre por inactividad lo sigue aplicando useAutoLogout.

// Nunca reintentar antes de 1 minuto (evita bucles ante respuestas raras).
const ESPERA_MINIMA_MS = 60 * 1000;
// Revisión de respaldo cuando no se puede leer `exp` del token.
const ESPERA_RESPALDO_MS = 30 * 60 * 1000;
// Piso de seguridad para `exp` ya vencido o muy próximo.
const ESPERA_VENCIDO_MS = 30 * 1000;

// Lee `exp` (segundos epoch) del payload del JWT sin verificarlo; el backend
// sigue siendo la autoridad. Devuelve ms epoch o null si no es legible.
function vencimientoTokenMs(token) {
  try {
    const payload = String(token).split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const relleno = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const datos = JSON.parse(atob(relleno));
    const exp = Number(datos?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * useTokenRefresh: programa la renovación del token mientras hay sesión.
 *
 * @param {object} opciones
 * @param {boolean} opciones.habilitado - solo corre con sesión activa.
 * @param {Function} opciones.alRenovar - callback que renueva el token.
 */
export function useTokenRefresh({ habilitado = true, alRenovar } = {}) {
  const temporizador = useRef(null);
  const programarRef = useRef(null);
  const alRenovarRef = useRef(alRenovar);

  useEffect(() => {
    alRenovarRef.current = alRenovar;
  }, [alRenovar]);

  const limpiar = useCallback(() => {
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
  }, []);

  const programar = useCallback(() => {
    limpiar();
    if (typeof alRenovarRef.current !== 'function') return;
    const token = obtenerToken();
    if (!token) return;

    const vence = vencimientoTokenMs(token);
    let espera = ESPERA_RESPALDO_MS;
    if (vence !== null) {
      const restante = vence - Date.now();
      if (restante <= 0) {
        espera = ESPERA_VENCIDO_MS;
      } else {
        // Renovar a mitad de vida: margen amplio ante latencias o suspensión.
        espera = Math.max(ESPERA_MINIMA_MS, Math.floor(restante / 2));
      }
    }

    temporizador.current = setTimeout(async () => {
      // Pestaña en segundo plano: no gastar red; reprogramar la revisión.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        programarRef.current?.();
        return;
      }
      try {
        await alRenovarRef.current?.();
      } catch {
        // Fallo transitorio: no se fuerza logout; el próximo 401 real lo hará.
      } finally {
        programarRef.current?.();
      }
    }, espera);
  }, [limpiar]);

  // Referencia estable para reprogramar desde dentro del propio timeout.
  useEffect(() => {
    programarRef.current = programar;
  }, [programar]);


  useEffect(() => {
    if (!habilitado) {
      limpiar();
      return undefined;
    }
    programar();
    // Al volver a la pestaña (o recuperar foco) se revalida de inmediato: en
    // equipos suspendidos los setTimeout se disparan tarde.
    const alVolver = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        programar();
      }
    };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);
    return () => {
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', alVolver);
      limpiar();
    };
  }, [habilitado, programar, limpiar]);

  return { programar, limpiar };
}

export default useTokenRefresh;
