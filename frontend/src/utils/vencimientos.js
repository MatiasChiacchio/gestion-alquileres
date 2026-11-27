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
