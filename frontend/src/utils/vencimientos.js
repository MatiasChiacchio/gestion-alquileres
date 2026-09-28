// "2026-09-01" -> true si la fecha de fin ya pasó (comparación por
// cadena ISO a 10 chars, sin conversiones de zona horaria).
export const estaVencido = (fechaFinISO) => {
  if (!fechaFinISO) return false;
  const fin = String(fechaFinISO).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) return false;
  const ahora = new Date();
  const hoy = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
  return fin < hoy;
};

// "2026-09-01" -> true si cae entre hoy y hoy + `dias` (comparación por
// cadena ISO a 10 chars, sin conversiones de zona horaria).
export const estaProximoAVencer = (fechaFinISO, dias = 30) => {
  if (!fechaFinISO) return false;
  const fin = String(fechaFinISO).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fin)) return false;
  const ahora = new Date();
  const aISO = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hoy = aISO(ahora);
  const limite = new Date(ahora);
  limite.setDate(limite.getDate() + dias);
  return fin >= hoy && fin <= aISO(limite);
};
