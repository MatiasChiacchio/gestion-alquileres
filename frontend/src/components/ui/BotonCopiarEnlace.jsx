import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

// Botón con microinteracción de feedback al portapapeles (estilo React Bits):
// Copy -> Check verde + "¡Copiado!" durante 2s, con transición fluida de
// opacidad/escala, y retorno suave al estado original. Sin dependencias extra.
export default function BotonCopiarEnlace({
  textoACopiar = '',
  deshabilitado = false,
  etiquetaCopiar = 'Copiar enlace',
  etiquetaCopiado = '¡Copiado!',
  titulo = 'Copiar enlace público del recibo para WhatsApp',
  className = '',
}) {
  const [copiado, setCopiado] = useState(false);
  const temporizador = useRef(null);

  useEffect(() => () => {
    if (temporizador.current) clearTimeout(temporizador.current);
  }, []);

  const copiarAlPortapapeles = async () => {
    const texto = String(textoACopiar ?? '');
    if (!texto || deshabilitado || copiado) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(texto);
      } else {
        // Fallback para contextos sin Clipboard API (http no seguro).
        const area = document.createElement('textarea');
        area.value = texto;
        area.setAttribute('readonly', '');
        area.style.position = 'absolute';
        area.style.left = '-9999px';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
    } catch {
      return;
    }
    setCopiado(true);
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setCopiado(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={copiarAlPortapapeles}
      disabled={deshabilitado || !textoACopiar}
      title={titulo}
      aria-label={titulo}
      aria-live="polite"
      className={`inline-flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-all duration-300 ease-in-out active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
        copiado
          ? 'border-emerald-600/60 bg-emerald-950/50 text-emerald-300'
          : 'border-slate-800/80 bg-slate-900/60 text-slate-300 hover:bg-slate-800/80 hover:text-slate-100'
      } ${className}`}
    >
      <span aria-hidden="true" className="relative inline-flex h-4 w-4 shrink-0">
        <Copy
          size={16}
          className={`absolute inset-0 transition-all duration-300 ease-in-out ${
            copiado ? 'scale-50 opacity-0' : 'scale-100 opacity-100'
          }`}
        />
        <Check
          size={16}
          className={`absolute inset-0 text-emerald-400 transition-all duration-300 ease-in-out ${
            copiado ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
          }`}
        />
      </span>
      <span
        className={`transition-colors duration-300 ${copiado ? 'font-semibold text-emerald-300' : ''}`}
      >
        {copiado ? etiquetaCopiado : etiquetaCopiar}
      </span>
    </button>
  );
}
