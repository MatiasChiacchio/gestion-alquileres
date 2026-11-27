import { useCallback, useEffect, useRef } from 'react';
import { obtenerToken } from '../api/authStorage';

// Renovación silenciosa del JWT (sesión deslizante): renueva el token a mitad
// de su vida útil para que un usuario activo no sea expulsado a mitad de la
// jornada, incluso en equipos que estuvieron suspendidos.
const ESPERA_MINIMA_MS = 60 * 1000;
const ESPERA_RESPALDO_MS = 30 * 60 * 1000;
const ESPERA_VENCIDO_MS = 30 * 1000;
const UMBRAL_RESPALDO_MITAD_MS = 5 * 60 * 1000;

// Decodifica Base64URL en UTF-8 sin verificar firma; el backend valida todo.
function tiemposTokenMs(token) {
  try {
    const payload = String(token).split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const relleno = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const binario = atob(relleno);
    let textoJson = binario;
    if (typeof TextDecoder !== 'undefined') {
      const bytes = Uint8Array.from(binario, (ch) => ch.charCodeAt(0));
      textoJson = new TextDecoder('utf-8').decode(bytes);
    }
    const datos = JSON.parse(textoJson);
    const exp = Number(datos?.exp);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    const iat = Number(datos?.iat);
    return {
      expMs: exp * 1000,
      iatMs: Number.isFinite(iat) && iat > 0 ? iat * 1000 : null,
    };
  } catch {
    return null;
  }
}

function pasoMitadDeVida(tiempos, ahora = Date.now()) {
  if (!tiempos) return false;
  if (tiempos.expMs <= ahora) return true;
  if (tiempos.iatMs && tiempos.expMs > tiempos.iatMs) {
    const puntoMedio = tiempos.iatMs + (tiempos.expMs - tiempos.iatMs) / 2;
    return ahora >= puntoMedio;
  }
  return tiempos.expMs - ahora <= UMBRAL_RESPALDO_MITAD_MS;
}

/**
 * useTokenRefresh: programa la renovación del token mientras hay sesión.
 */
export function useTokenRefresh({ habilitado = true, alRenovar } = {}) {
  const temporizador = useRef(null);
  const programarRef = useRef(null);
  const alRenovarRef = useRef(alRenovar);
  const renovandoRef = useRef(false);

  useEffect(() => {
    alRenovarRef.current = alRenovar;
  }, [alRenovar]);

  const limpiar = useCallback(() => {
    if (temporizador.current) {
      clearTimeout(temporizador.current);
      temporizador.current = null;
    }
  }, []);

  const ejecutarRenovacion = useCallback(async () => {
    if (renovandoRef.current || typeof alRenovarRef.current !== 'function') return;
    renovandoRef.current = true;
    try {
      await alRenovarRef.current?.();
    } catch {
      // Fallo transitorio: no fuerza logout; el próximo 401 real lo hará.
    } finally {
      renovandoRef.current = false;
      programarRef.current?.();
    }
  }, []);

  const programar = useCallback(() => {
    limpiar();
    if (typeof alRenovarRef.current !== 'function') return;
    const token = obtenerToken();
    if (!token) return;

    const tiempos = tiemposTokenMs(token);
    let espera = ESPERA_RESPALDO_MS;
    if (tiempos) {
      const restante = tiempos.expMs - Date.now();
      if (restante <= 0) {
        espera = ESPERA_VENCIDO_MS;
      } else {
        espera = Math.max(ESPERA_MINIMA_MS, Math.floor(restante / 2));
      }
    }

    temporizador.current = setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        programarRef.current?.();
        return;
      }
      ejecutarRenovacion();
    }, espera);
  }, [limpiar, ejecutarRenovacion]);

  useEffect(() => {
    programarRef.current = programar;
  }, [programar]);

  useEffect(() => {
    if (!habilitado) {
      limpiar();
      return undefined;
    }
    programar();
    // Al volver a la pestaña o recuperar foco: si ya pasó la mitad de vida
    // tras una suspensión del sistema, renovamos de inmediato.
    const alVolver = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const token = obtenerToken();
      if (token && pasoMitadDeVida(tiemposTokenMs(token))) {
        ejecutarRenovacion();
      } else {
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
  }, [habilitado, programar, limpiar, ejecutarRenovacion]);

  return { programar, limpiar };
}

export default useTokenRefresh;
