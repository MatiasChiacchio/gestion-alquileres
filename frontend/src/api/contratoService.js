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

export const actualizarDeposito = async (id, depositoEstado) => {
  const response = await api.put(`/contratos/${id}/deposito`, { deposito_estado: depositoEstado });
  return response.data.data;
};

// Depósitos en custodia de contratos no activos pendientes de
// liquidación (Dashboard: badge, tarjeta de alertas y total en custodia).
export const getDepositosPendientes = async () => {
  const response = await api.get('/contratos/depositos-pendientes');
  return response.data.data;
};

// Adjunto digitalizado: subida multipart y descarga autenticada por blob
// (el JWT viaja en el header, así que la pestaña nueva se abre desde un
// object URL en lugar de la URL cruda del endpoint).
export const subirAdjuntoContrato = async (id, file) => {
  const form = new FormData();
  form.append('archivo', file);
  // Sin boundary manual: axios lo retira y fetch lo fija con el boundary.
  const response = await api.post(`/contratos/${id}/adjunto`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data.data;
};

export const obtenerAdjuntoContrato = async (id) => {
  const response = await api.get(`/contratos/${id}/adjunto`, { responseType: 'blob' });
  return { blob: response.data, tipo: response.headers?.['content-type'] || '' };
};

// Elimina un contrato no activo sin pagos (409 si tiene historial financiero)
export const deleteContrato = async (id) => {
  const response = await api.delete(`/contratos/${id}`);
  return response.data;
};

// Ajuste trimestral por IPC del canon locativo (solo el alquiler, sin expensas).
// Simula el nuevo canon (200 con aviso de espera si faltan índices oficiales).
export const simularAjuste = async (id, fecha) => {
  const params = fecha ? { fecha } : {};
  const response = await api.get(`/contratos/${id}/simular-ajuste`, { params });
  return response.data.data;
};

// Aplica la actualización confirmada (422 si el trimestre no está cumplido
// o faltan índices oficiales). Con nuevoMonto verifica la coincidencia.
export const aplicarAjuste = async (id, nuevoMonto) => {
  const response = await api.post(`/contratos/${id}/aplicar-ajuste`, {
    ...(nuevoMonto !== undefined && nuevoMonto !== null ? { nuevo_monto: nuevoMonto } : {}),
  });
  return response.data.data;
};
