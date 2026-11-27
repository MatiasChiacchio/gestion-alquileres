import { formatNumber } from './formatters.js';
import { periodoLegible } from './pagos.js';

// Re-export consolidado por retrocompatibilidad de nombres históricos.
export const periodoLegibleRecibo = periodoLegible;
export const formatoMonedaRecibo = (valor) => formatNumber(valor);
