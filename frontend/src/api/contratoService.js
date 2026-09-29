import api from './client';

// Trae la lista de contratos desde Flask
export const getContratos = async () => {
  const response = await api.get('/contratos/');
  return response.data.data;
};

// Crea un contrato nuevo en Flask
export const createContrato = async (data) => {
  const response = await api.post('/contratos/', data);
  return response.data.data;
};

// Cambia activo -> finalizado/rescindido y libera la propiedad (atómico).
// En rescisión acepta extras { fecha_rescision, motivo_rescision }.
export const cambiarEstadoContrato = async (id, nuevoEstado, extras = {}) => {
  const response = await api.put(`/contratos/${id}/estado`, { estado: nuevoEstado, ...extras });
  return response.data.data;
};

// Saldo del período (RF05): canon, acumulado, restante y estado parcial/completo.
// Con fecha 'YYYY-MM-DD' liquida la mora a ese día (?fecha=); sin fecha usa
// el día corriente. Incluye el desglose sobre saldo insoluto (monto_original,
// total_pagado, saldo_capital_pendiente, dias_retraso, mora_calculada, total_a_pagar).
export const getEstadoSaldo = async (contratoId, periodo, fecha) => {
  const params = fecha ? { fecha } : {};
  const response = await api.get(`/contratos/${contratoId}/periodo/${encodeURIComponent(periodo)}/estado-saldo`, { params });
  return response.data.data;
};

// Renueva un contrato activo (previo -> finalizado, crea el siguiente período)
export const renovarContrato = async (id, data) => {
  const response = await api.post(`/contratos/${id}/renovar`, data);
  return response.data.data;
};

// Disparo manual: notifica vencimientos a 30 días, retorna métricas
export const procesarVencimientosContratos = async () => {
  const response = await api.post('/contratos/procesar-vencimientos', {});
  return response.data.data;
};

// Depósito en garantía: estado (monto, cobrado, saldo), cobro sin mora
// (emite comprobante por el canal habitual de recibos) y cierre
// terminal DEVUELTO | RETENIDO (solo desde PAGADO).
export const getDeposito = async (id) => {
  const response = await api.get(`/contratos/${id}/deposito`);
  return response.data.data;
};

export const cobrarDeposito = async (id, data) => {
  const response = await api.post(`/contratos/${id}/deposito/cobros`, data);
  return response.data.data;
};

export const actualizarDeposito = async (id, depositoEstado) => {
  const response = await api.put(`/contratos/${id}/deposito`, { deposito_estado: depositoEstado });
  return response.data.data;
};

// Elimina un contrato no activo sin pagos (409 si tiene historial financiero)
export const deleteContrato = async (id) => {
  const response = await api.delete(`/contratos/${id}`);
  return response.data;
};
