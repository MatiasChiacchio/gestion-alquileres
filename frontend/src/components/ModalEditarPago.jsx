import { useState } from 'react';
import { updatePago } from '../api/pagoService';
import { formatCurrency } from '../utils/formatters.js';
import {
  MEDIOS_PAGO,
  claseCampoPago,
  fechaHoy,
  filtrarMontoPositivo,
  validarPago,
} from '../utils/pagos.js';
import ConfirmModal from './ConfirmModal.jsx';
import ModalAlerta from './ModalAlerta.jsx';

// Modal de edición de pago compartido (mes en curso e historial).
// Props: pago (registro a editar), onClose, onGuardado (refrescar listas).
// El checkbox de mora refleja el comprobante original (tildado si se cobró
// recargo, destildado si estaba bonificado) y viaja como `incluir_mora`;
// solo alterna el flag, nunca reescribe el monto tipeado.
export default function ModalEditarPago({ pago, onClose, onGuardado }) {
  const diasAtraso = Number(pago.dias_retraso) || 0;
  const moraRegistrada = Number(pago.interes_mora) || 0;
  const [formulario, setFormulario] = useState({
    monto: pago.monto ?? '',
    fecha_pago: pago.fecha_pago ?? fechaHoy(),
    periodo: pago.periodo ?? '',
    medio_pago: pago.medio_pago ?? '',
  });
  const [incluirMora, setIncluirMora] = useState(moraRegistrada > 0);
  const incluirMoraInicial = moraRegistrada > 0;
  const [errores, setErrores] = useState({});
  const [alerta, setAlerta] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [confirmarGuardado, setConfirmarGuardado] = useState(false);
  const [descartePendiente, setDescartePendiente] = useState(false);

  const actualizarCampo = (campo) => (evento) => {
    let valor = evento.target.value;
    if (campo === 'monto') valor = filtrarMontoPositivo(valor);
    setFormulario((previo) => ({ ...previo, [campo]: valor }));
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const hayCambios =
    String(formulario.monto ?? '') !== String(pago.monto ?? '') ||
    (formulario.fecha_pago ?? '') !== (pago.fecha_pago ?? '') ||
    String(formulario.periodo ?? '').trim() !== String(pago.periodo ?? '').trim() ||
    (formulario.medio_pago ?? '') !== (pago.medio_pago ?? '') ||
    incluirMora !== incluirMoraInicial;

  const solicitarCerrar = () => {
    if (!hayCambios) onClose();
    else setDescartePendiente(true);
  };

  const manejarEnvio = (evento) => {
    evento.preventDefault();
    setAlerta(null);
    const fallos = validarPago({ ...formulario, contrato_id: pago.contrato_id ?? 'edicion' });
    if (fallos.contrato_id) delete fallos.contrato_id;
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;
    setConfirmarGuardado(true);
  };

  const ejecutarActualizacion = async () => {
    setAlerta(null);
    try {
      setGuardando(true);
      await updatePago(pago.id, {
        monto: formulario.monto,
        fecha_pago: formulario.fecha_pago,
        periodo: String(formulario.periodo).trim(),
        medio_pago: formulario.medio_pago,
        incluir_mora: incluirMora,
      });
      onGuardado();
    } catch (err) {
      console.error('Error al actualizar pago:', err);
      const mensajeBackend = err.response?.data?.error || err.response?.data?.message;
      setAlerta({
        titulo: 'No se puede actualizar el pago',
        mensaje: mensajeBackend || 'No se pudo actualizar el pago. Intentá de nuevo.',
      });
      setConfirmarGuardado(false);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Editar pago ${pago.id}`}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        onClick={(e) => { if (e.target === e.currentTarget) solicitarCerrar(); }}
      >
        <form
          onSubmit={manejarEnvio}
          className="grid w-full max-w-md gap-3 rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900 p-5 text-sm text-slate-800 dark:text-slate-200 shadow-xl"
        >
          <h2 className="m-0 text-lg font-semibold text-slate-900 dark:text-slate-100">Editar pago #{pago.id}</h2>
          <label>
            Monto
            <input
              type="text"
              inputMode="decimal"
              value={formulario.monto}
              onChange={actualizarCampo('monto')}
              aria-invalid={!!errores.monto}
              className={claseCampoPago(!!errores.monto)}
            />
            {errores.monto && <p className="text-xs text-red-500 mt-1">{errores.monto}</p>}
          </label>
          <label>
            Fecha de pago
            <input
              type="date"
              value={formulario.fecha_pago}
              onChange={actualizarCampo('fecha_pago')}
              aria-invalid={!!errores.fecha_pago}
              className={claseCampoPago(!!errores.fecha_pago)}
            />
            {errores.fecha_pago && <p className="text-xs text-red-500 mt-1">{errores.fecha_pago}</p>}
          </label>
          <label>
            Período (YYYY-MM)
            <input
              type="month"
              value={formulario.periodo}
              onChange={actualizarCampo('periodo')}
              aria-invalid={!!errores.periodo}
              className={claseCampoPago(!!errores.periodo)}
            />
            {errores.periodo && <p className="text-xs text-red-500 mt-1">{errores.periodo}</p>}
          </label>
          <label>
            Medio de pago
            <select
              value={formulario.medio_pago}
              onChange={actualizarCampo('medio_pago')}
              aria-invalid={!!errores.medio_pago}
              className={claseCampoPago(!!errores.medio_pago)}
            >
              <option value="">Seleccionar...</option>
              {MEDIOS_PAGO.map((medio) => (
                <option key={medio} value={medio}>{medio}</option>
              ))}
            </select>
            {errores.medio_pago && <p className="text-xs text-red-500 mt-1">{errores.medio_pago}</p>}
          </label>
          {diasAtraso > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 dark:border-amber-800/60 dark:bg-amber-950/30">
              <input
                type="checkbox"
                checked={incluirMora}
                onChange={(e) => setIncluirMora(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
              />
              <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                Incluir recargo por mora
                <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">
                  {diasAtraso} d de atraso · registrado +{formatCurrency(moraRegistrada)}.
                  Al guardar se recalcula; sin tildar, el interés se bonifica.
                </span>
              </span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={solicitarCerrar}
              disabled={guardando}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 transition-all hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              {guardando ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </div>

      <ConfirmModal
        isOpen={confirmarGuardado}
        title="¿Guardar cambios?"
        message="Se actualizará la información del registro en el sistema."
        confirmText="Guardar"
        cancelText="Seguir revisando"
        variant="primary"
        loading={guardando}
        onConfirm={ejecutarActualizacion}
        onClose={() => { if (!guardando) setConfirmarGuardado(false); }}
      />

      <ConfirmModal
        isOpen={descartePendiente}
        title="¿Descartar cambios?"
        message="Tienes información sin guardar que se perderá si sales ahora."
        confirmText="Descartar cambios"
        cancelText="Continuar editando"
        variant="warning"
        onConfirm={onClose}
        onClose={() => setDescartePendiente(false)}
      />

      <ModalAlerta
        isOpen={!!alerta}
        titulo={alerta?.titulo}
        mensaje={alerta?.mensaje}
        onClose={() => setAlerta(null)}
      />
    </>
  );
}
