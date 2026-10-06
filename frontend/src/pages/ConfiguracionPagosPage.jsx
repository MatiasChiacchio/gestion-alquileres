import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Link2, Loader2, PlugZap, Unplug, X } from 'lucide-react';
import {
  desvincularMercadoPago,
  getEstadoMercadoPago,
  getOAuthUrl,
  vincularManual,
} from '../api/mercadopagoService.js';

// Configuración de cobros (solo ADMIN): vincula la cuenta de Mercado Pago
// del tenant vía OAuth o carga manual de access_token (fallback).
export default function ConfiguracionPagosPage() {
  const [estado, setEstado] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [tokenManual, setTokenManual] = useState('');
  const [guardando, setGuardando] = useState(false);
  // Aviso inicial perezoso: si el frontend es el redirect_uri de MP y vuelve
  // con ?code=, se informa sin un efecto con setState (evita renders en cascada).
  const [aviso, setAviso] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('code')) {
        return { tipo: 'info', mensaje: 'Código OAuth detectado. Completá la vinculación desde el botón "Vincular con Mercado Pago".' };
      }
    } catch {
      // Sin URL disponible (SSR/tests): sin aviso inicial.
    }
    return null;
  });

  const cargar = useCallback(async () => {
    try {
      setCargando(true);
      setError(null);
      const datos = await getEstadoMercadoPago();
      setEstado(datos);
    } catch (err) {
      setError(err.response?.data?.error || 'No se pudo cargar el estado de Mercado Pago.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const iniciarOAuth = async () => {
    try {
      setAviso(null);
      const { url } = await getOAuthUrl();
      window.location.href = url;
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No se pudo iniciar OAuth.' });
    }
  };

  const guardarManual = async (evento) => {
    evento.preventDefault();
    if (!tokenManual.trim() || guardando) return;
    try {
      setGuardando(true);
      setAviso(null);
      await vincularManual(tokenManual.trim());
      setTokenManual('');
      await cargar();
      setAviso({ tipo: 'exito', mensaje: 'Cuenta de Mercado Pago vinculada correctamente.' });
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No se pudo vincular el token.' });
    } finally {
      setGuardando(false);
    }
  };

  const desvincular = async () => {
    try {
      setAviso(null);
      await desvincularMercadoPago();
      await cargar();
      setAviso({ tipo: 'exito', mensaje: 'Vinculación eliminada. Los enlaces pendientes dejan de conciliar.' });
    } catch (err) {
      setAviso({ tipo: 'error', mensaje: err.response?.data?.error || 'No se pudo desvincular.' });
    }
  };

  return (
    <div className="w-full max-w-2xl px-4 py-6 sm:px-6" style={{ fontFamily: 'sans-serif' }}>
      <h1 className="text-2xl font-bold tracking-tight text-slate-100">Configuración de Cobros</h1>
      <p className="mt-1 text-sm text-slate-400">
        Vinculá la cuenta de Mercado Pago de tu inmobiliaria para generar enlaces de cobro por contrato y período.
      </p>

      {cargando && <p className="mt-4 text-sm text-slate-300">Cargando estado...</p>}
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

      {!cargando && !error && (
        <section className="mt-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 shadow-lg">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {estado?.vinculada
              ? <><CheckCircle2 size={18} className="text-emerald-400" /> Mercado Pago vinculado</>
              : <><PlugZap size={18} className="text-slate-400" /> Sin vinculación</>}
          </p>
          {estado?.vinculada && (
            <p className="mt-1 text-xs text-slate-500">
              Usuario MP: {estado?.mp_user_id ?? '—'}
              {estado?.expira_en ? ` · Expira: ${estado.expira_en}` : ''}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={iniciarOAuth}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-sky-500"
            >
              <Link2 size={16} /> Vincular con Mercado Pago
            </button>
            {estado?.vinculada && (
              <button
                type="button"
                onClick={desvincular}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-800/60 bg-rose-950/40 px-4 py-2 text-sm font-medium text-rose-300 transition-all hover:bg-rose-900/50"
              >
                <Unplug size={16} /> Desvincular
              </button>
            )}
          </div>
          <form onSubmit={guardarManual} className="mt-4 border-t border-slate-800/60 pt-4">
            <label className="block text-sm text-slate-200">
              O pegá un access_token (fallback sin OAuth)
              <input
                type="password"
                value={tokenManual}
                onChange={(e) => setTokenManual(e.target.value)}
                placeholder="APP_USR-..."
                autoComplete="off"
                className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none focus:border-emerald-500/60"
              />
            </label>
            <button
              type="submit"
              disabled={guardando || !tokenManual.trim()}
              className="mt-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-emerald-500 disabled:opacity-50"
            >
              {guardando ? <span className="inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Validando...</span> : 'Guardar token'}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
