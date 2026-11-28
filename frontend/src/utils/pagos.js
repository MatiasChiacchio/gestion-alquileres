// Helpers compartidos del módulo de Pagos (vista del mes e historial).
// Funciones puras: formato, validación y cálculos RF05 sin estado ni JSX.
import { formatearDireccionCompleta } from './propiedades.js';

export const MEDIOS_PAGO = ['efectivo', 'transferencia', 'deposito', 'mercadopago'];

export const PATRON_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

export const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export const MEDIOS_LEGIBLES = { efectivo: 'Efectivo', transferencia: 'Transferencia', deposito: 'Depósito', mercadopago: 'Mercado Pago' };

export const CONCEPTOS_LEGIBLES = { ALQUILER: 'Canon mensual', DEPOSITO: 'Depósito en garantía' };

export const conceptoLegible = (concepto) =>
  CONCEPTOS_LEGIBLES[String(concepto ?? '').toUpperCase()] ?? String(concepto ?? '-');

export const esDeposito = (valor) => {
  const concepto = typeof valor === 'string' ? valor : valor?.concepto;
  return String(concepto ?? 'ALQUILER').toUpperCase() === 'DEPOSITO';
};

export const esPagoAnulado = (pago) =>
  String(pago?.estado ?? 'VIGENTE').toUpperCase() === 'ANULADO';

// Fecha calendario local YYYY-MM-DD (sin conversión UTC para evitar saltos de día a la noche en AR).
export const fechaLocalISO = (fecha) => {
  if (fecha === undefined && typeof globalThis.Temporal !== 'undefined') {
    return globalThis.Temporal.Now.plainDateISO().toString();
  }
  const d = fecha instanceof Date ? fecha : new Date();
  const anio = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
};

export const fechaHoy = () => fechaLocalISO();

// Período del mes en curso ("YYYY-MM") según la fecha calendario local.
export const periodoMesCorriente = () => {
  if (typeof globalThis.Temporal !== 'undefined') {
    return globalThis.Temporal.Now.plainDateISO().toPlainYearMonth().toString();
  }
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

// YYYY-MM-DD (o ISO) -> DD/MM/YYYY (sin desfase de zona horaria).
export const formatearFecha = (fecha) => {
  if (!fecha) return '-';
  const base = String(fecha).slice(0, 10);
  const [anio, mes, dia] = base.split('-');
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
  return `Contrato #${contrato.numero ?? contrato.id} - ${nombre} - ${direccion}`;
};

// RF05: acumulado de bases imputadas por (contrato, período) -> { [pagoId]: { acumulado, canon } }.
// - Excluye pagos ANULADOS y depósitos (DEPOSITO).
// - Descuenta `interes_mora` del monto total porque la mora punitoria no cancela capital.
// - Respeta snapshots históricos (`canon_pactado_snapshot` + `expensas_snapshot`) cuando existen.
export const calcularEstadoPagos = (listaPagos, contratos, propiedades = null) => {
  const resultado = {};
  const acumulados = {};
  const listaContratos = Array.isArray(contratos) ? contratos.filter(Boolean) : [];
  const propiedadPorId = Array.isArray(propiedades)
    ? Object.fromEntries(propiedades.filter(Boolean).map((p) => [p.id, p]))
    : (propiedades && typeof propiedades === 'object' ? propiedades : {});
  const canonActualPorContrato = Object.fromEntries(
    listaContratos.map((c) => {
      const base = Number(c.monto_mensual) || 0;
      const expDirecta = Number(c.expensas_mensuales);
      let expensas = Number.isFinite(expDirecta) && expDirecta > 0 ? expDirecta : 0;
      if (!(expensas > 0)) {
        const propiedad = c ? propiedadPorId[c.propiedad_id] : null;
        const valor = Number(propiedad?.expensas);
        if (Number.isFinite(valor) && valor > 0) expensas = valor;
      }
      return [c.id, base + expensas];
    }),
  );

  const canonSnapshotDePago = (pago) => {
    const snapCanon = Number(pago?.canon_pactado_snapshot);
    if (pago?.canon_pactado_snapshot != null && Number.isFinite(snapCanon) && snapCanon > 0) {
      const snapExp = Number(pago?.expensas_snapshot);
      return snapCanon + (Number.isFinite(snapExp) && snapExp > 0 ? snapExp : 0);
    }
    return canonActualPorContrato[pago.contrato_id] || 0;
  };

  [...(Array.isArray(listaPagos) ? listaPagos : [])]
    .filter(Boolean)
    .sort((a, b) => ((a?.id) ?? 0) - ((b?.id) ?? 0))
    .forEach((pago) => {
      if (!pago || esDeposito(pago) || esPagoAnulado(pago)) return;
      const clave = `${pago.contrato_id}|${pago.periodo}`;
      const montoBruto = Number(pago.monto) || 0;
      const mora = Number(pago.interes_mora) || 0;
      const baseImputada = Math.max(0, montoBruto - mora);
      const canon = canonSnapshotDePago(pago);
      acumulados[clave] = (acumulados[clave] || 0) + baseImputada;
      resultado[pago.id] = { acumulado: acumulados[clave], canon };
    });
  return resultado;
};

export const esPeriodoSaldado = (estadoPagoPorId, pagoId) => {
  const estado = (estadoPagoPorId ?? {})[pagoId];
  return Boolean(estado && estado.canon > 0 && estado.acumulado >= estado.canon - 0.005);
};

// Desglose canon vs expensas de un cobro pendiente o liquidación.
export const desgloseExpensasCobro = (item) => {
  if (!item || esDeposito(item)) return null;
  const canon = Number(item?.monto_canon);
  const expensas = Number(item?.monto_expensas);
  const tieneDesglose = Number.isFinite(canon) || Number.isFinite(expensas);
  if (!tieneDesglose) return null;
  const canonSeguro = Number.isFinite(canon) ? canon : 0;
  const expensasSeguro = Number.isFinite(expensas) && expensas > 0 ? expensas : 0;
  if (!(expensasSeguro > 0)) return null;
  const total = Number(item?.monto_total_sugerido ?? item?.total_estimado ?? item?.saldo_pendiente);
  return {
    canon: canonSeguro,
    expensas: expensasSeguro,
    total: Number.isFinite(total) ? total : canonSeguro + expensasSeguro,
    esProporcional: Boolean(item?.es_proporcional),
    diasOcupados: item?.dias_ocupados ?? null,
    diasMes: item?.dias_mes ?? null,
  };
};

// Dirección de un cobro pendiente con la unidad (piso/dpto/torre).
export const formatearDireccionCobro = (item) => {
  const base = String(item?.propiedad_direccion ?? '').trim() || 'Propiedad sin dirección';
  const piso = String(item?.propiedad_piso ?? '').trim();
  const depto = String(item?.propiedad_numero_depto ?? '').trim();
  const torre = String(item?.propiedad_torre ?? '').trim();
  const normalizar = (texto) => String(texto ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const baseNormalizada = normalizar(base);
  const yaIncluye = (etiqueta, valor) =>
    Boolean(valor) && baseNormalizada.includes(normalizar(`${etiqueta}${valor}`));
  const partes = [];
  if (piso && !yaIncluye('piso', piso)) partes.push(`Piso ${piso}`);
  if (depto && !yaIncluye('dpto', depto)) partes.push(`Dpto. ${depto}`);
  if (torre && !yaIncluye('torre', torre)) partes.push(`Torre ${torre}`);
  return partes.length > 0 ? `${base} — ${partes.join(', ')}` : base;
};

// Expensas vigentes de un contrato vía su propiedad o vía `expensas_mensuales`.
export const expensasDeContrato = (contrato, propiedadPorId = {}) => {
  const directa = Number(contrato?.expensas_mensuales);
  if (Number.isFinite(directa) && directa > 0) return directa;
  const propiedad = contrato ? propiedadPorId[contrato.propiedad_id] : null;
  const valor = Number(propiedad?.expensas);
  return Number.isFinite(valor) && valor > 0 ? valor : 0;
};

// Búsqueda textual por locatario, DNI, dirección, #recibo (y período si se pide).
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
      pago.numero != null ? String(pago.numero) : '',
      String(pago.id),
    ];
    if (conPeriodo) campos.push(pago.periodo);
    return campos.some((campo) => String(campo ?? '').toLowerCase().includes(termino));
  });
};
