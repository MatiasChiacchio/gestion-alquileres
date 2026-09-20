import api from './client';

// Trae la lista de pagos desde Flask, con filtros opcionales del servidor:
// { periodo: 'YYYY-MM' } o { mes: 1-12, anio: YYYY } y/o { contrato_id }.
export const getPagos = async (filtros = {}) => {
  const params = {};
  if (filtros.periodo) params.periodo = filtros.periodo;
  else {
    if (filtros.mes) params.mes = filtros.mes;
    if (filtros.anio) params.anio = filtros.anio;
  }
  if (filtros.contrato_id) params.contrato_id = filtros.contrato_id;
  const response = await api.get('/pagos/', { params });
  return response.data.data;
};

// Registra un pago nuevo en Flask
export const createPago = async (data) => {
  const response = await api.post('/pagos/', data);
  return response.data.data;
};

// Actualiza un pago existente en Flask
export const updatePago = async (id, data) => {
  const response = await api.put(`/pagos/${id}`, data);
  return response.data.data;
};

// Bandeja operativa: cobros pendientes del período (contratos activos con saldo).
// Acepta { periodo: 'YYYY-MM' } o { mes, anio }; sin filtros usa el mes corriente.
export const getCobrosPendientes = async (filtros = {}) => {
  const params = {};
  if (filtros.periodo) params.periodo = filtros.periodo;
  else {
    if (filtros.mes) params.mes = filtros.mes;
    if (filtros.anio) params.anio = filtros.anio;
  }
  const response = await api.get('/cobros/pendientes', { params });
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
export const obtenerEnlaceRecibo = async (id) => {
  const response = await api.get(`/pagos/${id}/recibo-token`);
  return response.data.data;
};

// Elimina un registro de pago en Flask
export const deletePago = async (id) => {
  const response = await api.delete(`/pagos/${id}`);
  return response.data;
};
