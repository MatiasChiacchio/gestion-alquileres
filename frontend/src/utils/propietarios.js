const PATRON_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const valoresInicialesPropietario = {
  nombre_completo: '',
  dni_cuit: '',
  email: '',
  telefono: '',
  cbu_alias: '',
  notas: '',
};

export const validarPropietario = (datos) => {
  const fallos = {};
  if (!String(datos.nombre_completo ?? '').trim()) {
    fallos.nombre_completo = 'El nombre completo es obligatorio.';
  } else if (String(datos.nombre_completo).trim().length > 150) {
    fallos.nombre_completo = 'El nombre no puede superar 150 caracteres.';
  }
  const doc = String(datos.dni_cuit ?? '').trim();
  if (doc) {
    const digitos = doc.replace(/\D/g, '');
    if (digitos.length < 7 || digitos.length > 13) {
      fallos.dni_cuit = 'El DNI/CUIT debe tener entre 7 y 13 dígitos.';
    } else if (doc.length > 20) {
      fallos.dni_cuit = 'El DNI/CUIT no puede superar 20 caracteres.';
    }
  }
  const email = String(datos.email ?? '').trim();
  if (email && !PATRON_EMAIL.test(email)) {
    fallos.email = 'El email no tiene un formato válido.';
  }
  if (String(datos.telefono ?? '').trim().length > 50) {
    fallos.telefono = 'El teléfono no puede superar 50 caracteres.';
  }
  if (String(datos.cbu_alias ?? '').trim().length > 120) {
    fallos.cbu_alias = 'El CBU/Alias no puede superar 120 caracteres.';
  }
  if (String(datos.notas ?? '').trim().length > 500) {
    fallos.notas = 'Las notas no pueden superar 500 caracteres.';
  }
  return fallos;
};
