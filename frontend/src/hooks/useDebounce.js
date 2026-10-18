import { useEffect, useState } from 'react';

/**
 * Devuelve `valor` retrasado `retrasoMs` milisegundos tras el último cambio.
 *
 * Pensado para búsquedas y filtros en memoria: evita re-filtrar y
 * re-renderizar la lista completa en cada pulsación de tecla. El valor
 * diferido se usa como dependencia del `useMemo` que arma la lista.
 *
 * El `setState` vive dentro del `setTimeout` (siempre asíncrono), de modo que
 * no dispara renders en cascada durante el propio efecto.
 *
 * @param {*} valor        Valor a diferir (normalmente el texto buscado).
 * @param {number} retrasoMs Milisegundos de espera (default 250).
 */
export default function useDebounce(valor, retrasoMs = 250) {
  const [valorDiferido, setValorDiferido] = useState(valor);

  useEffect(() => {
    const temporizador = setTimeout(
      () => setValorDiferido(valor),
      Math.max(0, retrasoMs),
    );
    return () => clearTimeout(temporizador);
  }, [valor, retrasoMs]);

  return valorDiferido;
}
