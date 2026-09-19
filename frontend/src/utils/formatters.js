// Formateo monetario y numérico centralizado (convención es-AR:
// punto para miles, coma para decimales). Solo presentación visual:
// los inputs y el estado enviado a las APIs siguen usando números crudos.
export const formatCurrency = (amount, includeDecimals = false) => {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: includeDecimals ? 2 : 0,
    minimumFractionDigits: includeDecimals ? 2 : 0,
  }).format(num);
};

export const formatNumber = (amount, includeDecimals = false) => {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('es-AR', {
    maximumFractionDigits: includeDecimals ? 2 : 0,
    minimumFractionDigits: includeDecimals ? 2 : 0,
  }).format(num);
};
