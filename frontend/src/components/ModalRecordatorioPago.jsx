import { useEffect, useId, useState } from 'react';
import { BadgeCheck, Link2, LoaderCircle, Mail, Unplug, X } from 'lucide-react';
import { crearPreferenciaCobro, desvincularMercadoPago, getEstadoMercadoPago, getOAuthUrl } from '../api/mercadopagoService.js';
import { enviarRecordatorio } from '../api/pagoService.js';
import { useAuth } from '../context/AuthContext.jsx';
import { periodoLegible } from '../utils/pagos.js';
import { formatCurrency } from '../utils/formatters.js';
import ConfirmModal from './ConfirmModal.jsx';
import BotonCopiarEnlace from './ui/BotonCopiarEnlace.jsx';
import DialogoNativo from './ui/DialogoNativo.jsx';

// Modal de recordatorio de pago: ofrece enviar el correo (con botón de
// pago online si la cuenta está vinculada) o generar el enlace directo
// de Mercado Pago para copiarlo y compartirlo por otros medios.
export default function ModalRecordatorioPago({ item, periodo, onClose = () => {}, onCorreoEnviado = null }) {
  const idTitulo = useId();
  const { isAdmin } = useAuth();
  const [vinculada, setVinculada] = useState(null);
  const [consultandoVinculo, setConsultandoVinculo] = useState(true);
  const [enlace, setEnlace] = useState(null);
  const [generando, setGenerando] = useState(false);
  const [errorEnlace, setErrorEnlace] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [correoOk, setCorreoOk] = useState(null);
  const [errorCorreo, setErrorCorreo] = useState(null);
  const [conectando, setConectando] = useState(false);
  const [desvinculando, setDesvinculando] = useState(false);
  const [confirmarDesvincular, setConfirmarDesvincular] = useState(false);
  const [errorConexion, setErrorConexion] = useState(null);

  const cerrar = () => {
    if (typeof onClose === 'function') onClose();
  };

  useEffect(() => {
    let vigente = true;
    const consultar = async () => {
      try {
        const estado = await getEstadoMercadoPago();
        if (vigente) setVinculada(estado?.vinculada === true);
      } catch {
        if (vigente) setVinculada(false);
      } finally {
        if (vigente) setConsultandoVinculo(false);
      }
    };
    consultar();
    return () => { vigente = false; };
  }, []);

  if (!item) return null;
  const periodoCobro = (item?.periodo || periodo || '').trim();

  const enviarCorreo = async () => {
    if (enviando || !item?.contrato_id) return;
    try {
      setEnviando(true);
      setErrorCorreo(null);
      setCorreoOk(null);
      const respuesta = await enviarRecordatorio(item.contrato_id, periodoCobro);
      const mensaje = respuesta?.message || `Recordatorio enviado a ${item.inquilino_email || 'el inquilino'}.`;
      setCorreoOk(mensaje);
      if (typeof onCorreoEnviado === 'function') onCorreoEnviado(mensaje);
    } catch (err) {
      setErrorCorreo(err.response?.data?.error || err.response?.data?.message || 'No se pudo enviar el recordatorio. Intentá de nuevo.');
    } finally {
      setEnviando(false);
    }
  };

  const conectarCuenta = async () => {
    if (conectando || !isAdmin) return;
    try {
      setConectando(true);
      setErrorConexion(null);
      const { url } = await getOAuthUrl();
      let destinoValido = false;
      if (typeof url === 'string') {
        try {
          const parsed = new URL(url);
          destinoValido =
            parsed.protocol === 'https:' &&
            (parsed.hostname === 'auth.mercadopago.com' ||
              parsed.hostname === 'auth.mercadopago.com.ar');
        } catch {
          destinoValido = false;
        }
      }
      if (!destinoValido) {
        throw new Error('URL de autorización inválida.');
      }
      window.location.href = url;
    } catch (err) {
      setErrorConexion(err.response?.data?.error || err.message || 'No pudimos conectar con Mercado Pago. Probá de nuevo.');
      setConectando(false);
    }
  };

  const desvincularCuenta = async () => {
    if (desvinculando || !isAdmin) return;
    try {
      setDesvinculando(true);
      setErrorConexion(null);
      await desvincularMercadoPago();
      setVinculada(false);
      setEnlace(null);
      setConfirmarDesvincular(false);
    } catch (err) {
      setErrorConexion(err.response?.data?.error || 'No pudimos desconectar la cuenta.');
    } finally {
      setDesvinculando(false);
    }
  };

  const generarEnlace = async () => {
    if (generando || !item?.contrato_id || !periodoCobro) return;
    try {
      setGenerando(true);
      setErrorEnlace(null);
      const datos = await crearPreferenciaCobro(item.contrato_id, periodoCobro);
      if (datos?.init_point) setEnlace(datos);
      else setErrorEnlace('Mercado Pago no devolvió el enlace de pago.');
    } catch (err) {
      if (err.response?.status === 409) {
        setVinculada(false);
        setErrorEnlace(null);
      } else {
        setErrorEnlace(err.response?.data?.error || 'No se pudo generar el enlace de pago.');
      }
    } finally {
      setGenerando(false);
    }
  };

  return (
    <>
      <DialogoNativo
        abierto={Boolean(item)}
        onCerrar={cerrar}
        etiquetaId={idTitulo}
        bloquearCierre={enviando || conectando || desvinculando}
      >
        <div className="w-full rounded-2xl border border-slate-800/80 bg-slate-900/95 p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id={idTitulo} className="text-lg font-bold text-slate-100">
                Recordatorio de pago - {item?.inquilino_nombre ?? 'Inquilino'}
              </h2>
              <p className="mt-0.5 text-sm text-slate-400">
                {item?.propiedad_direccion}
                {periodoCobro ? ` · ${periodoLegible(periodoCobro)}` : ''}
                {item?.saldo_pendiente !== undefined && item?.saldo_pendiente !== null
                  ? ` · ${formatCurrency(item.saldo_pendiente)}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={cerrar}
              aria-label="Cerrar"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
            >
              <X size={18} />
            </button>
          </div>

          <section aria-label="Enviar por correo" className="mt-4">
            <button
              type="button"
              onClick={enviarCorreo}
              disabled={enviando}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              {enviando
                ? <><LoaderCircle size={16} className="animate-spin" /> Enviando...</>
                : <><Mail size={16} /> Enviar recordatorio por correo</>}
            </button>
            {correoOk && (
              <p role="status" className="mt-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
                {correoOk}
              </p>
            )}
            {errorCorreo && (
              <p role="alert" className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                {errorCorreo}
              </p>
            )}
          </section>

          <div className="my-4 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-slate-800/80" />
            <span className="text-xs uppercase tracking-wider text-slate-500">O compartir enlace directo</span>
            <span className="h-px flex-1 bg-slate-800/80" />
          </div>

          <section aria-label="Enlace de pago de Mercado Pago">
            {consultandoVinculo && (
              <p role="status" className="flex items-center gap-2 text-sm text-slate-400">
                <LoaderCircle size={16} className="animate-spin" /> Consultando cobro online...
              </p>
            )}
            {!consultandoVinculo && vinculada === false && (
              <div className="rounded-xl border border-slate-800/60 bg-slate-950/40 p-3 text-center">
                <p className="m-0 text-xs leading-snug text-slate-400">
                  {isAdmin
                    ? 'Para generar links de pago online, primero conectá tu cuenta. El correo se envía igual, con los datos de transferencia.'
                    : 'Tu organización aún no tiene Mercado Pago vinculado. Solicitá a un administrador que lo conecte para habilitar links de pago online.'}
                </p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={conectarCuenta}
                    disabled={conectando}
                    className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#009ee3] px-4 py-2.5 text-sm font-semibold text-white transition-all hover:bg-[#0089c7] disabled:opacity-60"
                  >
                    {conectando
                      ? <><LoaderCircle size={16} className="animate-spin" /> Conectando...</>
                      : 'Conectar cuenta de Mercado Pago'}
                  </button>
                )}
                {errorConexion && (
                  <p role="alert" className="m-0 mt-2 text-xs text-rose-400">{errorConexion}</p>
                )}
              </div>
            )}
            {!consultandoVinculo && vinculada && (
              <p className="m-0 mb-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <BadgeCheck size={14} /> Mercado Pago conectado
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setConfirmarDesvincular(true)}
                    disabled={desvinculando}
                    className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 font-medium text-slate-500 transition-colors hover:bg-white/5 hover:text-rose-300 disabled:opacity-50"
                  >
                    <Unplug size={12} /> {desvinculando ? 'Desconectando...' : 'Desvincular'}
                  </button>
                )}
              </p>
            )}
            {errorConexion && vinculada && (
              <p role="alert" className="m-0 mb-2 text-xs text-rose-400">{errorConexion}</p>
            )}
            {!consultandoVinculo && vinculada && !enlace && (
              <button
                type="button"
                onClick={generarEnlace}
                disabled={generando}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-sky-800/60 bg-sky-950/50 px-4 py-2.5 text-sm font-medium text-sky-300 transition-all hover:bg-sky-900/60 disabled:cursor-wait disabled:opacity-50"
              >
                {generando
                  ? <><LoaderCircle size={16} className="animate-spin" /> Generando enlace...</>
                  : <><Link2 size={16} /> Generar enlace de pago</>}
              </button>
            )}
            {errorEnlace && (
              <p role="alert" className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
                {errorEnlace}
              </p>
            )}
            {enlace?.init_point && (
              <div className="mt-1">
                <label className="block text-xs text-slate-400">
                  Enlace de pago (válido para este período)
                  <input
                    type="text"
                    readOnly
                    value={enlace.init_point}
                    onFocus={(e) => e.target.select()}
                    aria-label="Enlace de pago de Mercado Pago"
                    className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 outline-none focus:border-sky-500/60"
                  />
                </label>
                <div className="mt-2">
                  <BotonCopiarEnlace
                    textoACopiar={enlace.init_point}
                    titulo="Copiar enlace de pago de Mercado Pago"
                    etiquetaCopiar="Copiar enlace"
                    etiquetaCopiado="¡Copiado!"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      </DialogoNativo>

      <ConfirmModal
        isOpen={confirmarDesvincular}
        title="¿Desvincular Mercado Pago?"
        message="Se desconectará la cuenta de Mercado Pago de toda tu organización y dejarán de emitirse links de cobro online hasta que la vuelvas a vincular."
        confirmText="Desvincular"
        cancelText="Cancelar"
        variant="danger"
        loading={desvinculando}
        onConfirm={desvincularCuenta}
        onClose={() => { if (!desvinculando) setConfirmarDesvincular(false); }}
      />
    </>
  );
}
