// Helpers compartidos de Propiedades: detección de departamento,
// formato legible de dirección completa y filtros numéricos.
// Funciones puras: sin estado ni JSX.

export const LONGITUD_MAX_PISO = 10;
export const LONGITUD_MAX_NUMERO_DEPTO = 10;
export const LONGITUD_MAX_TORRE = 50;

// Acepta el objeto propiedad, su tipo, o el valor del selector del formulario.
export const esDepartamento = (propiedadOTipo) => {
  const tipo =
    typeof propiedadOTipo === 'string' ? propiedadOTipo : propiedadOTipo?.tipo;
  return String(tipo ?? '').trim().toLowerCase() === 'departamento';
};

// "Av. 25 de Mayo 1234 — Piso 4, Dpto. B (Torre 1)".
// Si no es departamento (o no hay datos de unidad), retorna la dirección base.
export const formatearDireccionCompleta = (propiedad) => {
  const base = String(propiedad?.direccion ?? '').trim() || '—';
  if (!esDepartamento(propiedad)) return base;
  const piso = String(propiedad?.piso ?? '').trim();
  const numero = String(propiedad?.numero_depto ?? '').trim();
  const torre = String(propiedad?.torre ?? '').trim();
  const partes = [];
  if (piso) partes.push(`Piso ${piso}`);
  if (numero) partes.push(`Dpto. ${numero}`);
  if (partes.length === 0 && !torre) return base;
  let sufijo = partes.join(', ');
  if (torre) sufijo += ` (${torre})`;
  return `${base} — ${sufijo}`;
};

// Filtro de montos positivos con hasta 2 decimales (precio base, expensas).
export const filtrarMontoPropiedad = (valor) => {
  const texto = String(valor ?? '').replace(/[^0-9.]/g, '');
  const indicePunto = texto.indexOf('.');
  if (indicePunto === -1) return texto;
  const entero = texto.slice(0, indicePunto + 1);
  const decimales = texto.slice(indicePunto + 1).replace(/\./g, '').slice(0, 2);
  return `${entero}${decimales}`;
};

// Valores iniciales de los datos de unidad (se limpian al salir de departamento).
export const valoresDeptoVacios = {
  piso: '',
  numero_depto: '',
  torre: '',
  expensas: '',
};
