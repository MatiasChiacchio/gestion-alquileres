import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { vincularConCodigo } from '../api/mercadopagoService.js';

// Retorno de Mercado Pago tras autorizar (redirect_uri OAuth): canjea el
// código por única vez y vuelve a la configuración con el resultado.
export default function MpCallbackPage() {
  const [parametros] = useSearchParams();
  const navegar = useNavigate();
  const [mensaje, setMensaje] = useState('Conectando tu cuenta...');

  useEffect(() => {
    let vigente = true;
    const completar = async () => {
      const denegado = parametros.get('error');
      if (denegado) {
        navegar('/configuracion/pagos', {
          replace: true,
          state: { avisoMercadoPago: { tipo: 'error', mensaje: 'Cancelaste la autorización en Mercado Pago. Probá de nuevo cuando quieras.' } },
        });
        return;
      }
      const codigo = (parametros.get('code') || '').trim();
      if (!codigo) {
        navegar('/configuracion/pagos', {
          replace: true,
          state: { avisoMercadoPago: { tipo: 'error', mensaje: 'Volvimos sin autorización de Mercado Pago. Probá de nuevo.' } },
        });
        return;
      }
      try {
        await vincularConCodigo(codigo);
        if (!vigente) return;
        setMensaje('¡Listo! Volviendo...');
        navegar('/configuracion/pagos', {
          replace: true,
          state: { avisoMercadoPago: { tipo: 'exito', mensaje: 'Tu cuenta de Mercado Pago quedó conectada.' } },
        });
      } catch (err) {
        if (!vigente) return;
        navegar('/configuracion/pagos', {
          replace: true,
          state: { avisoMercadoPago: { tipo: 'error', mensaje: err.response?.data?.error || 'No pudimos completar la conexión. Probá de nuevo.' } },
        });
      }
    };
    completar();
    return () => { vigente = false; };
  }, [parametros, navegar]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-slate-950" style={{ fontFamily: 'sans-serif' }}>
      <p role="status" className="inline-flex items-center gap-2 text-sm text-slate-300">
        <Loader2 size={16} className="animate-spin" /> {mensaje}
      </p>
    </div>
  );
}
