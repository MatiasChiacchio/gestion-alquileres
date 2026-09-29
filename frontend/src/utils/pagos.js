// Helpers compartidos del módulo de Pagos (vista del mes e historial).
// Funciones puras: formato, validación y cálculos RF05 sin estado ni JSX.
import { formatearDireccionCompleta } from './propiedades.js';

export const MEDIOS_PAGO = ['efectivo', 'transferencia', 'deposito'];

export const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

export const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export const MEDIOS_LEGIBLES = { efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito' };

// Conceptos de cobro: el canon mensual devenga por período con mora;
// el depósito en garantía se cobra sin período ni punitorios.
export const CONCEPTOS_COBRO = ['ALQUILER', 'DEPOSITO'];

export const CONCEPTOS_LEGIBLES = { ALQUILER: 'Canon mensual', DEPOSITO: 'Depósito en garantía' };

export const conceptoLegible = (concepto) =>
  CONCEPTOS_LEGIBLES[String(concepto ?? '').toUpperCase()] ?? String(concepto ?? '-');

export const esDeposito = (valor) => {
  const concepto = typeof valor === 'string' ? valor : valor?.concepto;
  return String(concepto ?? 'ALQUILER').toUpperCase() === 'DEPOSITO';
};

export const fechaHoy = () => new Date().toISOString().slice(0, 10);

// Período del mes en curso ("YYYY-MM") según la fecha del sistema.
export const periodoMesCorriente = () => {
  const ahora = new Date();
  return `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;
};

export const filtrarMontoPositivo = (valor) => {
  const texto = String(valor ?? '').replace(/[^0-9.]/g, '');
  const indicePunto = texto.indexOf('.');
  if (indicePunto === -1) return texto;
  const entero = texto.slice(0, indicePunto + 1);
  const decimales = texto.slice(indicePunto + 1).replace(/\./g, '').slice(0, 2);
  return `${entero}${decimales}`;
};

export const validarPago = (datos) => {
  const fallos = {};
  if (!datos.contrato_id) fallos.contrato_id = 'Seleccioná un contrato.';
  const monto = String(datos.monto ?? '').trim();
  if (monto === '') fallos.monto = 'El monto es obligatorio.';
  else if (Number.isNaN(Number(monto)) || Number(monto) <= 0) {
    fallos.monto = 'El monto debe ser mayor a 0.';
  }
  if (!datos.fecha_pago) fallos.fecha_pago = 'La fecha de pago es obligatoria.';
  // El depósito en garantía no tiene período mensual: se omite el campo.
  if (!esDeposito(datos) && !PATRON_PERIODO.test(String(datos.periodo ?? '').trim())) {
    fallos.periodo = 'El período debe tener formato YYYY-MM (ej. 2026-09).';
  }
  if (!datos.medio_pago) fallos.medio_pago = 'Seleccioná un medio de pago.';
  else if (!MEDIOS_PAGO.includes(datos.medio_pago)) fallos.medio_pago = 'Seleccioná un medio de pago válido.';
  return fallos;
};

export const CLASE_INPUT_BASE_PAGO =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';

export const claseCampoPago = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE_PAGO} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE_PAGO} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

// YYYY-MM-DD -> DD/MM/YYYY (sin desfase de zona horaria).
export const formatearFecha = (fecha) => {
  const [anio, mes, dia] = String(fecha ?? '').split('-');
  if (!anio || !mes || !dia) return String(fecha ?? '-');
  return `${dia}/${mes}/${anio}`;
};

// "2026-09" -> "Septiembre 2026".
export const periodoLegible = (periodo) => {
  const coincidencia = String(periodo ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!coincidencia) return String(periodo ?? '-');
  return `${MESES[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
};

// "2026-09" -> "Sep 2026" (formato compacto para tabla).
export const periodoCorto = (periodo) => {
  const coincidencia = String(periodo ?? '').match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!coincidencia) return String(periodo ?? '-');
  return `${MESES_CORTOS[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
};

export const medioLegible = (medio) => MEDIOS_LEGIBLES[medio] ?? String(medio ?? '-');

// Normaliza a formato internacional argentino (wa.me): solo dígitos con prefijo 549.
export const normalizarTelefonoAR = (telefono) => {
  let digitos = String(telefono ?? '').replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.startsWith('549') || digitos.startsWith('54')) return digitos;
  digitos = digitos.replace(/^0+/, '');
  if (digitos.startsWith('15')) digitos = digitos.slice(2);
  return `549${digitos}`;
};

export const etiquetaContrato = (contrato, inquilinoPorId = {}, propiedadPorId = {}) => {
  if (!contrato) return 'Contrato desconocido';
  const inquilino = inquilinoPorId[contrato.inquilino_id];
  const propiedad = propiedadPorId[contrato.propiedad_id];
  const nombre = inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : `Inquilino ${contrato.inquilino_id}`;
  const direccion = propiedad ? formatearDireccionCompleta(propiedad) : `Propiedad ${contrato.propiedad_id}`;
  return `Contrato #${contrato.id} - ${nombre} - ${direccion}`;
};

// RF05: acumulado por (contrato, período) -> { [pagoId]: { acumulado, canon } }.
// Los cobros de depósito (DEPOSITO) se excluyen: la garantía nunca
// integra el saldo del canon mensual.
export const calcularEstadoPagos = (listaPagos, contratos) => {
  const resultado = {};
  const acumulados = {};
  const listaContratos = Array.isArray(contratos) ? contratos.filter(Boolean) : [];
  const canonPorContrato = Object.fromEntries(
    listaContratos.map((c) => [c.id, Number(c.monto_mensual) || 0])
  );
  [...(Array.isArray(listaPagos) ? listaPagos : [])]
    .filter(Boolean)
    .sort((a, b) => ((a?.id) ?? 0) - ((b?.id) ?? 0))
    .forEach((pago) => {
      if (!pago || esDeposito(pago)) return;
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      const canon = canonPorContrato[pago.contrato_id] || 0;
      acumulados[clave] = (acumulados[clave] || 0) + (Number(pago.monto) || 0);
      resultado[pago.id] = { acumulado: acumulados[clave], canon };
    });
  return resultado;
};

export const esPeriodoSaldado = (estadoPagoPorId, pagoId) => {
  const estado = estadoPagoPorId[pagoId];
  return Boolean(estado && estado.canon > 0 && estado.acumulado >= estado.canon);
};

// Búsqueda textual por locatario, DNI, dirección, #recibo (y período si se pide).
// Tolera listas con huecos y registros incompletos: nunca lanza.
export const filtrarPagosPorTexto = (lista, texto, mapas, conPeriodo = false) => {
  const termino = String(texto ?? '').trim().toLowerCase();
  const listaSegura = Array.isArray(lista) ? lista.filter(Boolean) : [];
  if (!termino) return listaSegura;
  const { contratoPorId = {}, inquilinoPorId = {}, propiedadPorId = {} } = mapas ?? {};
  return listaSegura.filter((pago) => {
    if (!pago) return false;
    const contrato = contratoPorId[pago.contrato_id];
    const inquilino = contrato ? inquilinoPorId[contrato.inquilino_id] : null;
    const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
    const campos = [
      inquilino ? `${inquilino.nombre} ${inquilino.apellido}` : '',
      inquilino?.dni,
      propiedad?.direccion,
      propiedad ? formatearDireccionCompleta(propiedad) : '',
      String(pago.id),
    ];
    if (conPeriodo) campos.push(pago.periodo);
    return campos.some((campo) => String(campo ?? '').toLowerCase().includes(termino));
  });
};
