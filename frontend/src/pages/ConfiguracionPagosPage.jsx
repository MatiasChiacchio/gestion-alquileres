import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { BadgeCheck, Loader2, Unplug, Wallet, X } from 'lucide-react';
import {
  desvincularMercadoPago,
  getEstadoMercadoPago,
  getOAuthUrl,
  vincularManual,
} from '../api/mercadopagoService.js';

// Cobros con Mercado Pago (solo ADMIN): conecta la cuenta de la
// inmobiliaria con 1 clic (OAuth) para recibir los alquileres. La carga
// manual de credenciales queda relegada a un acordeón de soporte.
export default function ConfiguracionPagosPage() {
  const ubicacion = useLocation();
  const [estado, setEstado] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [credencialManual, setCredencialManual] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [conectando, setConectando] = useState(false);
  // Aviso perezoso: la página de retorno de Mercado Pago navega aquí con
  // el resultado en el estado de navegación (sin efecto con setState).
  const [aviso, setAviso] = useState(() => ubicacion.state?.avisoMercadoPago ?? null);

  const cargar = useCallback(async () => {
    try {
      setCargando(true);
      setError(null);
      const datos = await getEstadoMercadoPago();
      setEstado(datos);
    } catch (err) {
      setError(err.response?.data?.error || 'No pudimos ver el estado de tu cuenta. Probá de nuevo.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const conectarCuenta = async () => {
    try {
      setConectando(true);
      setAviso(null);
      const { url } = await getOAuthUrl();
      window.location.href = url;
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No pudimos conectar con Mercado Pago. Probá de nuevo.' });
      setConectando(false);
    }
  };

  const guardarManual = async (evento) => {
    evento.preventDefault();
    if (!credencialManual.trim() || guardando) return;
    try {
      setGuardando(true);
      setAviso(null);
      await vincularManual(credencialManual.trim());
      setCredencialManual('');
      await cargar();
      setAviso({ tipo: 'exito', mensaje: 'Tu cuenta quedó conectada.' });
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No pudimos validar esa credencial.' });
    } finally {
      setGuardando(false);
    }
  };

  const desvincular = async () => {
    try {
      setAviso(null);
      await desvincularMercadoPago();
      await cargar();
      setAviso({ tipo: 'exito', mensaje: 'Desconectamos tu cuenta. Los enlaces de pago online dejan de funcionar.' });
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No pudimos desconectar la cuenta.' });
    }
  };

  const fechaVinculacion = (() => {
    if (!estado?.fecha_vinculacion) return null;
    const fecha = new Date(estado.fecha_vinculacion);
    return Number.isNaN(fecha.getTime())
      ? null
      : fecha.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  })();

  return (
    <div className="w-full max-w-2xl px-4 py-6 sm:px-6" style={{ fontFamily: 'sans-serif' }}>
      <h1 className="text-2xl font-bold tracking-tight text-slate-100">Cobros con Mercado Pago</h1>
      <p className="mt-1 text-sm text-slate-400">
        Conectá tu cuenta de Mercado Pago para recibir el dinero de los alquileres
        directamente en tu cuenta cuando los inquilinos abonen por mail o enlace.
      </p>

      {cargando && <p className="mt-4 text-sm text-slate-300">Cargando...</p>}
      {!cargando && error && <p role="alert" className="mt-4 text-sm text-rose-400">{error}</p>}

      {aviso && (
        <div
          role={aviso.tipo === 'error' ? 'alert' : 'status'}
          className={`mt-4 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${
            aviso.tipo === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          <span>{aviso.mensaje}</span>
          <button type="button" onClick={() => setAviso(null)} aria-label="Descartar aviso" className="rounded p-1 text-slate-400 hover:bg-white/10">
            <X size={16} />
          </button>
        </div>
      )}

      {!cargando && !error && estado?.vinculada && (
        <section className="mt-4 rounded-2xl border border-emerald-800/50 bg-slate-900/50 p-5 shadow-lg">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-sm font-semibold text-emerald-300">
            <BadgeCheck size={16} /> Cuenta vinculada exitosamente
          </p>
          <dl className="mt-3 space-y-1 text-sm text-slate-300">
            {estado?.mp_user_id && (
              <div className="flex gap-2">
                <dt className="text-slate-500">Cuenta:</dt>
                <dd className="font-medium text-slate-100">{estado.mp_user_id}</dd>
              </div>
            )}
            {fechaVinculacion && (
              <div className="flex gap-2">
                <dt className="text-slate-500">Conectada el:</dt>
                <dd>{fechaVinculacion}</dd>
              </div>
            )}
          </dl>
          <p className="mt-3 text-xs text-slate-500">
            Los pagos que hagan tus inquilinos por mail o enlace ingresan directo a esta cuenta.
          </p>
          <button
            type="button"
            onClick={desvincular}
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-400 transition-all hover:bg-white/5 hover:text-rose-300"
          >
            <Unplug size={14} /> Desvincular cuenta
          </button>
        </section>
      )}

      {!cargando && !error && !estado?.vinculada && (
        <section className="mt-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 text-center shadow-lg">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-500/10">
            <Wallet size={24} className="text-sky-400" />
          </span>
          <p className="mt-3 text-base font-semibold text-slate-100">Todavía no conectaste tu cuenta</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Conectala una sola vez y empezá a recibir los alquileres en tu Mercado Pago.
          </p>
          <button
            type="button"
            onClick={conectarCuenta}
            disabled={conectando}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#009ee3] px-6 py-3 text-base font-semibold text-white transition-all hover:bg-[#0089c7] disabled:opacity-60 sm:w-auto"
          >
            {conectando
              ? <span className="inline-flex items-center gap-2"><Loader2 size={18} className="animate-spin" /> Conectando...</span>
              : 'Conectar mi cuenta de Mercado Pago'}
          </button>

          <details className="mx-auto mt-5 max-w-md text-left">
            <summary className="cursor-pointer text-center text-xs text-slate-500 hover:text-slate-300">
              ¿Tenés credenciales manuales? (Avanzado)
            </summary>
            <form onSubmit={guardarManual} className="mt-3 rounded-xl border border-slate-800/60 bg-slate-950/40 p-3">
              <label className="block text-xs text-slate-400">
                Pegá tu credencial de Mercado Pago
                <input
                  type="password"
                  value={credencialManual}
                  onChange={(e) => setCredencialManual(e.target.value)}
                  autoComplete="off"
                  placeholder="Pegala aquí"
                  className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none focus:border-sky-500/60"
                />
              </label>
              <button
                type="submit"
                disabled={guardando || !credencialManual.trim()}
                className="mt-2 w-full rounded-xl bg-slate-700 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-slate-600 disabled:opacity-50"
              >
                {guardando ? <span className="inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Validando...</span> : 'Guardar'}
              </button>
            </form>
          </details>
        </section>
      )}
    </div>
  );
}
