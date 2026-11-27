import api from './client';

// Trae la lista de contratos desde Flask
export const getContratos = async (filtros = {}, opciones = {}) => {
  const params = {};
  if (filtros.estado) params.estado = filtros.estado;
  if (filtros.propiedad_id) params.propiedad_id = filtros.propiedad_id;
  if (filtros.inquilino_id) params.inquilino_id = filtros.inquilino_id;
  const response = await api.get('/contratos/', {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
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
// el día corriente.
export const getEstadoSaldo = async (contratoId, periodo, fecha, opciones = {}) => {
  const params = fecha ? { fecha } : {};
  const response = await api.get(
    `/contratos/${contratoId}/periodo/${encodeURIComponent(periodo)}/estado-saldo`,
    {
      params,
      ...(opciones.signal ? { signal: opciones.signal } : {}),
    },
  );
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
// y cierre terminal DEVUELTO | RETENIDO | LIQUIDADO_PARCIAL.
export const getDeposito = async (id, opciones = {}) => {
  const response = await api.get(`/contratos/${id}/deposito`, {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

export const actualizarDeposito = async (id, depositoOpciones) => {
  const payload =
    typeof depositoOpciones === 'string'
      ? { deposito_estado: depositoOpciones }
      : { ...(depositoOpciones ?? {}) };
  const response = await api.put(`/contratos/${id}/deposito`, payload);
  return response.data.data;
};

// Depósitos en custodia de contratos no activos pendientes de liquidación.
export const getDepositosPendientes = async (opciones = {}) => {
  const response = await api.get('/contratos/depositos-pendientes', {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

// Adjunto digitalizado: subida multipart y descarga autenticada por blob.
export const subirAdjuntoContrato = async (id, file) => {
  const form = new FormData();
  form.append('archivo', file);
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
export const simularAjuste = async (id, fecha, opciones = {}) => {
  const params = fecha ? { fecha } : {};
  const response = await api.get(`/contratos/${id}/simular-ajuste`, {
    params,
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};

export const aplicarAjuste = async (id, nuevoMonto) => {
  const response = await api.post(`/contratos/${id}/aplicar-ajuste`, {
    ...(nuevoMonto !== undefined && nuevoMonto !== null ? { nuevo_monto: nuevoMonto } : {}),
  });
  return response.data.data;
};

// Historial cronológico de ajustes IPC aplicados al contrato.
export const getAjustesContrato = async (id, opciones = {}) => {
  const response = await api.get(`/contratos/${id}/ajustes`, {
    ...(opciones.signal ? { signal: opciones.signal } : {}),
  });
  return response.data.data;
};
