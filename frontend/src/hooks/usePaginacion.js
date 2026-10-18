import { useMemo, useState } from 'react';

/** Tamaños de página ofrecidos en el selector (elementos por página). */
export const OPCIONES_POR_PAGINA = [10, 25, 50];

/**
 * Paginación client-side sobre una lista ya filtrada.
 *
 * No toca la API: corta en memoria la lista recibida. Devuelve la porción
 * visible y el estado necesario para renderizar los controles.
 *
 * La página se acota durante el render (`Math.min`/`Math.max`) en lugar de en
 * un efecto: si un filtro reduce la lista, la página actual se reajusta sola
 * sin renders en cascada. Usá `resetear()` al cambiar la búsqueda para volver
 * a la primera página.
 *
 * @param {Array} items            Lista completa a paginar.
 * @param {object} opciones
 * @param {number} opciones.porPagina  Elementos por página (default 10).
 */
export default function usePaginacion(items, { porPagina = 10 } = {}) {
  // `useMemo`: si `items` llegara a ser `undefined`, el fallback `[]` sería un
  // array nuevo en cada render y rompería la memoización de `itemsPagina`.
  const lista = useMemo(() => (Array.isArray(items) ? items : []), [items]);
  const total = lista.length;
  const tamanoPagina = Math.max(1, porPagina);
  const totalPaginas = Math.max(1, Math.ceil(total / tamanoPagina));

  const [paginaSolicitada, setPaginaSolicitada] = useState(1);
  // Acotado en render: nunca queda fuera del rango vigente.
  const pagina = Math.min(Math.max(1, paginaSolicitada), totalPaginas);

  const desde = total === 0 ? 0 : (pagina - 1) * tamanoPagina + 1;
  const hasta = Math.min(pagina * tamanoPagina, total);

  const itemsPagina = useMemo(
    () => lista.slice((pagina - 1) * tamanoPagina, pagina * tamanoPagina),
    [lista, pagina, tamanoPagina],
  );

  const irA = (destino) => {
    setPaginaSolicitada(Math.min(Math.max(1, Number(destino) || 1), totalPaginas));
  };

  return {
    pagina,
    totalPaginas,
    total,
    desde,
    hasta,
    porPagina: tamanoPagina,
    itemsPagina,
    irA,
    anterior: () => irA(pagina - 1),
    siguiente: () => irA(pagina + 1),
    resetear: () => setPaginaSolicitada(1),
  };
}
