import { fechaLocalISO } from './pagos.js';

// "2026-09-01" -> true si la fecha de fin ya pasó (comparación calendario local
// sin conversiones de zona horaria).
export const estaVencido = (fechaFinISO) => {
  if (!fechaFinISO) return false;
  const fin = String(fechaFinISO).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) return false;
  return fin < fechaLocalISO();
};

// "2026-09-01" -> true si cae entre hoy y hoy + `dias`.
export const estaProximoAVencer = (fechaFinISO, dias = 30) => {
  if (!fechaFinISO) return false;
  const fin = String(fechaFinISO).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) return false;
  if (typeof globalThis.Temporal !== 'undefined') {
    const hoyT = globalThis.Temporal.Now.plainDateISO();
    const limiteT = hoyT.add({ days: dias });
    return fin >= hoyT.toString() && fin <= limiteT.toString();
  }
  const ahora = new Date();
  const hoy = fechaLocalISO(ahora);
  const limite = new Date(ahora);
  limite.setDate(limite.getDate() + dias);
  return fin >= hoy && fin <= fechaLocalISO(limite);
};

// Diferencia en días calendario locales respecto a hoy (negativo si ya pasó).
export const diasHastaFechaISO = (fechaISO) => {
  if (!fechaISO) return null;
  const iso = String(fechaISO).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  if (typeof globalThis.Temporal !== 'undefined') {
    const hoyT = globalThis.Temporal.Now.plainDateISO();
    const objetivoT = globalThis.Temporal.PlainDate.from(iso);
    return hoyT.until(objetivoT, { largestUnit: 'day' }).days;
  }
  const [anio, mes, dia] = iso.split('-').map(Number);
  const objetivo = new Date(anio, mes - 1, dia);
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  objetivo.setHours(0, 0, 0, 0);
  return Math.round((objetivo - hoy) / 86400000);
};
