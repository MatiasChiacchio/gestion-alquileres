import api from './client';

// Trae la lista de pagos desde Flask, con filtros opcionales del servidor:
// { periodo: 'YYYY-MM' } o { mes: 1-12, anio: YYYY }, { contrato_id }, { incluir_anulados }.
export const getPagos = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.periodo) params.periodo = filtros.periodo;
  else {
    if (filtros.mes) params.mes = filtros.mes;
    if (filtros.anio) params.anio = filtros.anio;
  }
  if (filtros.contrato_id) params.contrato_id = filtros.contrato_id;
  if (filtros.incluir_anulados) params.incluir_anulados = 'true';
  const response = await api.get('/pagos/', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Registra un pago nuevo en Flask
export const createPago = async (data) => {
  const response = await api.post('/pagos/', data);
  return response.data.data;
};

// Actualiza un pago existente en Flask (solo medio_pago por integridad contable)
export const updatePago = async (id, data) => {
  const response = await api.put(`/pagos/${id}`, data);
  return response.data.data;
};

// Bandeja operativa: cobros pendientes del período (contratos activos con saldo).
// Acepta { periodo: 'YYYY-MM' } o { mes, anio }; sin filtros usa el mes corriente.
export const getCobrosPendientes = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.periodo) params.periodo = filtros.periodo;
  else {
    if (filtros.mes) params.mes = filtros.mes;
    if (filtros.anio) params.anio = filtros.anio;
  }
  const response = await api.get('/cobros/pendientes', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Envía por email el recordatorio de vencimiento al inquilino del contrato.
// Acepta periodo 'YYYY-MM' opcional (default: mes corriente en el backend).
export const enviarRecordatorio = async (contratoId, periodo) => {
  const response = await api.post(
    `/pagos/recordatorio/${contratoId}`,
    periodo ? { periodo } : {},
  );
  return response.data;
};

// Obtiene el enlace público firmado del recibo para compartir por WhatsApp.
// Retorna { token, url }; la URL solo expone ese comprobante (sin sesión).
export const obtenerEnlaceRecibo = async (id, opciones = {}) => {
  const response = await api.get(`/pagos/${id}/recibo-token`, {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Anula lógicamente un pago conservando trazabilidad y revocando el enlace de recibo.
export const anularPago = async (id, motivo = '') => {
  const texto = String(motivo ?? '').trim();
  const response = await api.post(`/pagos/${id}/anular`, texto ? { motivo: texto } : {});
  return response.data;
};

// Elimina/anula un registro de pago en Flask (mismo endpoint lógico con motivo opcional)
export const deletePago = async (id, motivo = '') => {
  const texto = String(motivo ?? '').trim();
  const response = await api.delete(`/pagos/${id}`, {
    data: texto ? { motivo: texto } : {},
  });
  return response.data;
};
