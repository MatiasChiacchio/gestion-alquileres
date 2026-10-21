// Helpers compartidos de Propiedades: detección de departamento,
// formato legible de dirección completa y filtros numéricos.
// Funciones puras: sin estado ni JSX.

export const LONGITUD_MAX_PROVINCIA = 100;
export const LONGITUD_MAX_LOCALIDAD = 100;
export const LONGITUD_MAX_PISO = 10;
export const LONGITUD_MAX_NUMERO_DEPTO = 10;
export const LONGITUD_MAX_TORRE = 50;
export const LONGITUD_MAX_MOTIVO_MANTENIMIENTO = 255;

// Acepta el objeto propiedad, su tipo, o el valor del selector del formulario.
export const esDepartamento = (propiedadOTipo) => {
  const tipo =
    typeof propiedadOTipo === 'string' ? propiedadOTipo : propiedadOTipo?.tipo;
  return String(tipo ?? '').trim().toLowerCase() === 'departamento';
};

// "Av. 25 de Mayo 1234, Formosa, Formosa".
// Depto: "Av. 25 de Mayo 1234 — Piso 4, Dpto. B (Torre 1), Formosa, Formosa".
// Sin ubicación cargada (filas históricas), retorna solo dirección + unidad.
export const formatearDireccionCompleta = (propiedad) => {
  const base = String(propiedad?.direccion ?? '').trim() || '—';
  let nucleo = base;
  if (esDepartamento(propiedad)) {
    const piso = String(propiedad?.piso ?? '').trim();
    const numero = String(propiedad?.numero_depto ?? '').trim();
    const torre = String(propiedad?.torre ?? '').trim();
    const partes = [];
    if (piso) partes.push(`Piso ${piso}`);
    if (numero) partes.push(`Dpto. ${numero}`);
    if (partes.length > 0 || torre) {
      let sufijo = partes.join(', ');
      if (torre) sufijo += ` (${torre})`;
      nucleo = `${base} — ${sufijo}`;
    }
  }
  const localidad = String(propiedad?.localidad ?? '').trim();
  const provincia = String(propiedad?.provincia ?? '').trim();
  return [nucleo, localidad, provincia].filter(Boolean).join(', ');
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

// Valida el monto de expensas: vacío significa "sin expensas"; si hay
// valor debe ser numérico y mayor o igual a 0. Retorna el mensaje de
// error o null (apto para validación en tiempo real en los inputs).
export const errorMontoExpensas = (valor) => {
  const texto = String(valor ?? '').trim();
  if (texto === '') return null;
  const numero = Number(texto);
  if (!Number.isFinite(numero) || numero < 0) {
    return 'Las expensas deben ser un número mayor o igual a 0.';
  }
  return null;
};

// Expensas como número (None/''/inválido → 0). Solo presentación: el
// backend valida y persiste Decimal(12, 2).
export const expensasNumericas = (propiedad) => {
  const valor = Number(propiedad?.expensas);
  return Number.isFinite(valor) && valor > 0 ? valor : 0;
};

export const tieneExpensas = (propiedad) => expensasNumericas(propiedad) > 0;

// Costo total mensual estimado: alquiler + expensas. Usa el campo
// calculado del backend (`costo_total_mensual`) cuando viaja, con
// fallback local para filas históricas o respuestas sin el campo.
export const costoTotalMensual = (propiedad) => {
  const calculado = Number(propiedad?.costo_total_mensual);
  if (Number.isFinite(calculado) && calculado > 0) return calculado;
  const base = Number(propiedad?.precio_base ?? propiedad?.precio_alquiler ?? 0) || 0;
  return base + expensasNumericas(propiedad);
};
