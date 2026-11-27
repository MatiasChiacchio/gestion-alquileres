import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { vincularConCodigo } from '../api/mercadopagoService.js';

// Retorno de Mercado Pago tras autorizar (redirect_uri OAuth): canjea el
// código junto con el state firmado anti-CSRF por única vez.
export default function MpCallbackPage() {
  const [parametros] = useSearchParams();
  const navegar = useNavigate();
  const [mensaje, setMensaje] = useState('Conectando tu cuenta...');
  const ejecutadoRef = useRef(false);

  useEffect(() => {
    if (ejecutadoRef.current) return;
    ejecutadoRef.current = true;
    let vigente = true;

    const completar = async () => {
      const denegado = parametros.get('error');
      if (denegado) {
        navegar('/pagos', {
          replace: true,
          state: { avisoCobro: { tipo: 'error', mensaje: 'Cancelaste la autorización en Mercado Pago. Probá de nuevo cuando quieras.' } },
        });
        return;
      }
      const codigo = (parametros.get('code') || '').trim();
      const state = (parametros.get('state') || '').trim();
      if (!codigo || !state) {
        navegar('/pagos', {
          replace: true,
          state: { avisoCobro: { tipo: 'error', mensaje: 'La autorización de Mercado Pago está incompleta o expiró. Probá de nuevo.' } },
        });
        return;
      }
      try {
        await vincularConCodigo(codigo, state);
        if (!vigente) return;
        setMensaje('¡Listo! Volviendo...');
        navegar('/pagos', {
          replace: true,
          state: { avisoCobro: { tipo: 'exito', mensaje: 'Tu cuenta de Mercado Pago quedó conectada.' } },
        });
      } catch (err) {
        if (!vigente) return;
        navegar('/pagos', {
          replace: true,
          state: { avisoCobro: { tipo: 'error', mensaje: err.response?.data?.error || 'No pudimos completar la conexión. Probá de nuevo.' } },
        });
      }
    };
    completar();
    return () => { vigente = false; };
  }, [parametros, navegar]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-slate-950">
      <p role="status" className="inline-flex items-center gap-2 text-sm text-slate-300">
        <LoaderCircle size={16} className="animate-spin" /> {mensaje}
      </p>
    </div>
  );
}
