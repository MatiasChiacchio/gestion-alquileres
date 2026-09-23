import { useContadorAnimado } from '../../hooks/useContadorAnimado.js';

// Número con subida fluida al montarse la vista. `formatear` convierte el
// valor animado a texto (moneda, porcentaje o entero) para cada tarjeta.
export default function ContadorAnimado({
  valor,
  formatear = (n) => String(Math.round(n)),
  duracion = 1200,
  className = '',
}) {
  const actual = useContadorAnimado(valor, { duracion });
  return <span className={`tabular-nums ${className}`}>{formatear(actual)}</span>;
}
