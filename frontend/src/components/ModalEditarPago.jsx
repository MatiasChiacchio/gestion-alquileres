import { useId, useState } from 'react';
import { updatePago } from '../api/pagoService';
import { formatCurrency } from '../utils/formatters.js';
import {
  MEDIOS_PAGO,
  claseCampoPago,
  conceptoLegible,
  esDeposito,
  formatearFecha,
  medioLegible,
  periodoLegible,
} from '../utils/pagos.js';
import ConfirmModal from './ConfirmModal.jsx';
import ModalAlerta from './ModalAlerta.jsx';
import DialogoNativo from './ui/DialogoNativo.jsx';

// Modal de edición de pago compartido (mes en curso e historial).
// Por integridad contable, monto, fecha y período de un recibo emitido son
// inmutables: solo se permite corregir el medio de pago (rol ADMIN).
export default function ModalEditarPago({ pago, onClose, onGuardado }) {
  const idTitulo = useId();
  const esDepositoEdicion = esDeposito(pago);
  const [medioPago, setMedioPago] = useState(pago?.medio_pago ?? '');
  const [errorMedio, setErrorMedio] = useState('');
  const [alerta, setAlerta] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [confirmarGuardado, setConfirmarGuardado] = useState(false);
  const [descartePendiente, setDescartePendiente] = useState(false);

  if (!pago) return null;

  const hayCambios = (medioPago ?? '') !== (pago.medio_pago ?? '');

  const solicitarCerrar = () => {
    if (guardando) return;
    if (!hayCambios) onClose();
    else setDescartePendiente(true);
  };

  const manejarEnvio = (evento) => {
    evento.preventDefault();
    setAlerta(null);
    if (!medioPago || !MEDIOS_PAGO.includes(medioPago)) {
      setErrorMedio('Seleccioná un medio de pago válido.');
      return;
    }
    if (!hayCambios) {
      onClose();
      return;
    }
    setErrorMedio('');
    setConfirmarGuardado(true);
  };

  const ejecutarActualizacion = async () => {
    setAlerta(null);
    try {
      setGuardando(true);
      await updatePago(pago.id, { medio_pago: medioPago });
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
      <DialogoNativo
        abierto={Boolean(pago)}
        onCerrar={onClose}
        onSolicitudCierre={solicitarCerrar}
        etiquetaId={idTitulo}
        bloquearCierre={guardando}
      >
        <form
          onSubmit={manejarEnvio}
          className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
        >
          <h1 id={idTitulo} className="m-0 text-lg font-semibold tracking-tight text-slate-100">Editar pago #{pago.numero ?? pago.id}</h1>
          <p role="note" className="m-0 rounded-xl border border-amber-800/50 bg-amber-950/25 px-3 py-2 text-xs leading-relaxed text-amber-200">
            Por integridad contable, el monto, la fecha y el período son inmutables. Para corregir esos datos, anulá este pago y registrá uno nuevo.
          </p>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800/70 bg-slate-950/50 p-3 text-xs">
            <div>
              <span className="block text-slate-500">Concepto</span>
              <span className="font-medium text-slate-200">{conceptoLegible(pago.concepto)}</span>
            </div>
            <div>
              <span className="block text-slate-500">Importe total</span>
              <span className="font-semibold text-slate-100">{formatCurrency(pago.monto)}</span>
            </div>
            <div>
              <span className="block text-slate-500">Fecha de pago</span>
              <span className="font-medium text-slate-200">{formatearFecha(pago.fecha_pago)}</span>
            </div>
            {!esDepositoEdicion && (
              <div>
                <span className="block text-slate-500">Período</span>
                <span className="font-medium text-slate-200">{periodoLegible(pago.periodo)}</span>
              </div>
            )}
          </div>
          <label>
            Medio de pago
            <select
              value={medioPago}
              onChange={(e) => {
                setMedioPago(e.target.value);
                if (errorMedio) setErrorMedio('');
              }}
              aria-invalid={!!errorMedio}
              className={claseCampoPago(!!errorMedio)}
            >
              <option value="">Seleccionar...</option>
              {MEDIOS_PAGO.map((medio) => (
                <option key={medio} value={medio}>{medioLegible(medio)}</option>
              ))}
            </select>
            {errorMedio && <p className="mt-1 text-xs text-red-500">{errorMedio}</p>}
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={solicitarCerrar}
              disabled={guardando}
              className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              {guardando ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </DialogoNativo>

      <ConfirmModal
        isOpen={confirmarGuardado}
        title="¿Actualizar medio de pago?"
        message={`Se actualizará el medio de pago a ${medioLegible(medioPago)} y quedará registrado en auditoría.`}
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
