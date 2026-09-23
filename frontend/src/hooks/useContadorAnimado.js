import { useEffect, useRef, useState } from 'react';

// Hook liviano de contador animado: sube fluidamente de 0 al valor objetivo
// al montarse (o al cambiar el objetivo) con easing cúbico y
// requestAnimationFrame. Sin dependencias externas; respeta
// `prefers-reduced-motion` (salta al valor final sin animar).
export function useContadorAnimado(valorObjetivo, { duracion = 1200, activo = true } = {}) {
  const objetivo = Number(valorObjetivo) || 0;
  const [valorActual, setValorActual] = useState(0);
  const marco = useRef(null);

  useEffect(() => {
    const movimientoReducido =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!activo || movimientoReducido) {
      // Sin animación: se publica en un callback (no setState sincrónico).
      marco.current = requestAnimationFrame(() => setValorActual(objetivo));
      return () => {
        if (marco.current) cancelAnimationFrame(marco.current);
      };
    }
    const inicio = performance.now();
    const desde = 0;
    const animar = (ahora) => {
      const progreso = Math.min(1, (ahora - inicio) / duracion);
      // Easing de salida cúbica: arranque rápido, aterrizaje suave.
      const atenuado = 1 - (1 - progreso) ** 3;
      setValorActual(desde + (objetivo - desde) * atenuado);
      if (progreso < 1) marco.current = requestAnimationFrame(animar);
    };
    marco.current = requestAnimationFrame(animar);
    return () => {
      if (marco.current) cancelAnimationFrame(marco.current);
    };
  }, [objetivo, duracion, activo]);

  return valorActual;
}

// Alias en inglés pedido en la especificación (misma implementación).
export const useAnimatedCounter = useContadorAnimado;
