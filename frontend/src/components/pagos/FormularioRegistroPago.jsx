import { formatCurrency } from '../../utils/formatters.js';
import {
  claseCampoPago,
  conceptoLegible,
  etiquetaContrato,
  formatearFecha,
  periodoLegible,
} from '../../utils/pagos.js';

// Formulario de registro de cobro (alquiler o depósito en garantía) extraído de PagosPage.
export default function FormularioRegistroPago({
  referenciaFormulario,
  formulario,
  errores,
  errorFormulario,
  guardando,
  esDepositoFormulario,
  contratosActivos,
  contratosConDepositoPendiente,
  inquilinoPorId,
  propiedadPorId,
  expensasContratoSeleccionado,
  cargandoDeposito,
  estadoDeposito,
  cargandoSaldo,
  saldoVisible,
  desglose,
  expensasDesglose,
  onCambiarCampo,
  onEnviar,
  onCancelar,
}) {
  const contratoDepSeleccionado = esDepositoFormulario
    ? contratosConDepositoPendiente.find((c) => String(c.id) === String(formulario.contrato_id))
    : null;
  const numeroContratoDepSeleccionado = contratoDepSeleccionado
    ? (contratoDepSeleccionado.numero ?? contratoDepSeleccionado.id)
    : formulario.contrato_id;

  return (
    <form
      ref={referenciaFormulario}
      onSubmit={onEnviar}
      className="mt-4 grid max-w-md gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 text-sm text-slate-200 shadow-lg backdrop-blur-md"
    >
      <label>
        Contrato
        <select
          value={formulario.contrato_id}
          onChange={(e) => onCambiarCampo('contrato_id', e.target.value)}
          aria-invalid={!!errores.contrato_id}
          className={claseCampoPago(!!errores.contrato_id)}
        >
          <option value="">Seleccionar...</option>
          {(esDepositoFormulario ? contratosConDepositoPendiente : contratosActivos).map((contrato) => (
            <option key={contrato.id} value={contrato.id}>
              {etiquetaContrato(contrato, inquilinoPorId, propiedadPorId)}
            </option>
          ))}
        </select>
        {errores.contrato_id && <p className="mt-1 text-xs text-red-500">{errores.contrato_id}</p>}
      </label>

      <label>
        Concepto
        <select
          value={formulario.concepto}
          onChange={(e) => onCambiarCampo('concepto', e.target.value)}
          aria-label="Concepto del cobro"
          className={claseCampoPago(false)}
        >
          <option value="ALQUILER">{conceptoLegible('ALQUILER')} (período MM/AAAA)</option>
          <option value="DEPOSITO">{conceptoLegible('DEPOSITO')}</option>
        </select>
      </label>

      {esDepositoFormulario && (
        <p role="status" className="m-0 rounded-xl border border-violet-800/60 bg-violet-950/30 px-3 py-2.5 text-sm text-violet-200">
          Concepto: Depósito en garantía
          {formulario.contrato_id !== '' && ` — Contrato #${numeroContratoDepSeleccionado}`} · sin período mensual ni mora. Emite recibo de garantía en PDF.
        </p>
      )}

      {esDepositoFormulario && cargandoDeposito && (
        <p className="m-0 text-sm text-slate-400">Consultando saldo del depósito...</p>
      )}

      {esDepositoFormulario && !cargandoDeposito && estadoDeposito && (
        <section
          aria-live="polite"
          aria-label="Saldo del depósito en garantía"
          className="rounded-xl border border-slate-800/60 bg-slate-800/50 p-4 text-sm text-slate-200"
        >
          <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Depósito en garantía · Contrato #{estadoDeposito.contrato_numero ?? estadoDeposito.contrato_id}
          </h3>
          <dl className="m-0 mt-2 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-slate-400">Pactado</dt>
              <dd className="m-0 font-medium tabular-nums">{formatCurrency(estadoDeposito.deposito_monto ?? 0)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-slate-400">Cobrado a la fecha</dt>
              <dd className="m-0 tabular-nums">
                {Number(estadoDeposito.total_cobrado) > 0 ? (
                  <span className="font-medium text-emerald-400">
                    −{formatCurrency(estadoDeposito.total_cobrado)}{' '}
                    <span className="text-xs font-normal text-slate-400">(Acreditado)</span>
                  </span>
                ) : (
                  <span className="text-slate-500">Sin cobros previos</span>
                )}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
              <dt className="font-semibold">Saldo pendiente</dt>
              <dd className="m-0 font-semibold tabular-nums text-violet-300">{formatCurrency(estadoDeposito.saldo_pendiente ?? 0)}</dd>
            </div>
          </dl>
        </section>
      )}

      <label>
        Monto a imputar (total)
        <input
          type="text"
          inputMode="decimal"
          value={formulario.monto}
          onChange={(e) => onCambiarCampo('monto', e.target.value)}
          placeholder="Ej: 150000.00"
          aria-invalid={!!errores.monto}
          className={claseCampoPago(!!errores.monto)}
        />
        <p className="mt-1 text-xs text-slate-500">
          {esDepositoFormulario
            ? 'Monto de la garantía (editable para cobros parciales). Sin mora ni vencimiento.'
            : 'Importe total a cobrar del período (capital + mora). Editable para cobros parciales o ajustes.'}
        </p>
        {!esDepositoFormulario && expensasContratoSeleccionado > 0 && (
          <p className="mt-1 text-xs text-slate-400">
            Incluye {formatCurrency(expensasContratoSeleccionado)} de expensas a cargo del inquilino.
            El total precargado ya suma canon + expensas
            {desglose?.esProporcional ? ' proporcionales' : ''}.
          </p>
        )}
        {errores.monto && <p className="mt-1 text-xs text-red-500">{errores.monto}</p>}
      </label>

      <label>
        Fecha de pago
        <input
          type="date"
          value={formulario.fecha_pago}
          onChange={(e) => onCambiarCampo('fecha_pago', e.target.value)}
          aria-invalid={!!errores.fecha_pago}
          className={claseCampoPago(!!errores.fecha_pago)}
        />
        {errores.fecha_pago && <p className="mt-1 text-xs text-red-500">{errores.fecha_pago}</p>}
      </label>

      {!esDepositoFormulario && (
        <label>
          Período (YYYY-MM)
          <input
            type="month"
            value={formulario.periodo}
            onChange={(e) => onCambiarCampo('periodo', e.target.value)}
            aria-invalid={!!errores.periodo}
            className={claseCampoPago(!!errores.periodo)}
          />
          {errores.periodo && <p className="mt-1 text-xs text-red-500">{errores.periodo}</p>}
        </label>
      )}

      <label>
        Medio de pago
        <select
          value={formulario.medio_pago}
          onChange={(e) => onCambiarCampo('medio_pago', e.target.value)}
          aria-invalid={!!errores.medio_pago}
          className={claseCampoPago(!!errores.medio_pago)}
        >
          <option value="">Seleccionar...</option>
          <option value="transferencia">Transferencia</option>
          <option value="efectivo">Efectivo</option>
          <option value="deposito">Depósito</option>
        </select>
        {errores.medio_pago && <p className="mt-1 text-xs text-red-500">{errores.medio_pago}</p>}
      </label>

      {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(saldoVisible.dias_retraso) > 0 && Number(desglose.mora) > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-800/60 bg-amber-950/30 px-3 py-2.5 text-sm text-amber-100"
        >
          <p className="m-0 font-medium">
            El monto sugerido incluye {formatCurrency(desglose.mora)} de recargo por mora
          </p>
          <p className="m-0 mt-0.5 text-xs font-normal text-amber-200/80">
            {saldoVisible.dias_retraso} {Number(saldoVisible.dias_retraso) === 1 ? 'día' : 'días'} de atraso
            {' · '}{saldoVisible.porcentaje_mora_diaria ?? 0}% diario.
            Si modificás el campo, se cobra exactamente el importe que indiques.
          </p>
        </div>
      )}

      {cargandoSaldo && (
        <p className="m-0 text-sm text-slate-400">Consultando saldo del período...</p>
      )}

      {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(desglose.capital) > 0 && (
        <section
          aria-live="polite"
          aria-label={`Liquidación del período ${periodoLegible(saldoVisible.periodo)}`}
          className="rounded-xl border border-slate-800/60 bg-slate-800/50 p-4 text-sm text-slate-200"
        >
          <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Liquidación · {periodoLegible(saldoVisible.periodo)}
          </h3>
          <dl className="m-0 mt-2 space-y-1.5">
            {expensasDesglose ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">
                    {desglose.esProporcional ? 'Canon proporcional' : 'Canon mensual'}
                    {desglose.esProporcional && desglose.diasOcupados && desglose.diasMes && (
                      <span className="block text-xs font-normal text-slate-500">
                        {desglose.diasOcupados}/{desglose.diasMes} días ocupados
                      </span>
                    )}
                  </dt>
                  <dd className="m-0 font-medium tabular-nums">{formatCurrency(expensasDesglose.canon)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">
                    {desglose.esProporcional ? 'Expensas proporcionales' : 'Expensas'}
                  </dt>
                  <dd className="m-0 font-medium tabular-nums">{formatCurrency(expensasDesglose.expensas)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-400">Total pactado</dt>
                  <dd className="m-0 font-medium tabular-nums">{formatCurrency(desglose.canon)}</dd>
                </div>
              </>
            ) : (
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-slate-400">Canon pactado</dt>
                <dd className="m-0 font-medium tabular-nums">{formatCurrency(desglose.canon)}</dd>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-slate-400">Pagado a la fecha</dt>
              <dd className="m-0 tabular-nums">
                {Number(desglose.pagado) > 0 ? (
                  <span className="font-medium text-emerald-400">
                    −{formatCurrency(desglose.pagado)}{' '}
                    <span className="text-xs font-normal text-slate-400">(Acreditado)</span>
                  </span>
                ) : (
                  <span className="text-slate-500">Sin pagos previos</span>
                )}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
              <dt className="font-semibold">Saldo de capital
                <span className="block text-xs font-normal text-slate-400">Base de cálculo de la mora</span>
              </dt>
              <dd className="m-0 font-semibold tabular-nums">{formatCurrency(desglose.capital)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-slate-400">Mora por retraso</dt>
              <dd className="m-0 tabular-nums">
                {Number(saldoVisible.dias_retraso) > 0 && Number(desglose.mora) > 0 ? (
                  <span className="font-medium text-amber-300">
                    +{formatCurrency(desglose.mora)}{' '}
                    <span className="text-xs font-normal text-slate-400">
                      ({saldoVisible.dias_retraso} {Number(saldoVisible.dias_retraso) === 1 ? 'día' : 'días'} · {saldoVisible.porcentaje_mora_diaria ?? 0}% diario)
                    </span>
                  </span>
                ) : saldoVisible.exento_mora_retroactiva ? (
                  <span className="font-medium text-emerald-400">
                    Sin mora{' '}
                    <span className="text-xs font-normal text-slate-400">
                      (contrato cargado este mes: corre desde el {formatearFecha(saldoVisible.mora_desde)})
                    </span>
                  </span>
                ) : (
                  <span className="font-medium text-emerald-400">Sin mora</span>
                )}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2 border-t border-slate-800/60 pt-1.5">
              <dt className="font-bold">Total exigible</dt>
              <dd className="m-0 text-lg font-bold tabular-nums text-emerald-400">
                {formatCurrency(desglose.total)}
              </dd>
            </div>
          </dl>
          <p className="m-0 mt-2 text-xs text-slate-400">
            Vencimiento: {formatearFecha(saldoVisible.fecha_vencimiento)} · Liquidado al {formatearFecha(saldoVisible._fecha)}
          </p>
        </section>
      )}

      {!esDepositoFormulario && !cargandoSaldo && saldoVisible && desglose && Number(desglose.capital) <= 0 && (
        <p role="alert" className="m-0 text-sm text-rose-400">
          El período {saldoVisible.periodo} ya se encuentra totalmente saldado.
        </p>
      )}

      {errorFormulario && (
        <p role="alert" className="m-0 text-sm text-rose-400">{errorFormulario}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onCancelar}
          className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={guardando}
          className="flex-1 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
        >
          {guardando ? 'Guardando...' : 'Guardar pago'}
        </button>
      </div>
    </form>
  );
}
