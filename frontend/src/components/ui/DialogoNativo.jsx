import { useEffect, useRef } from 'react';

/**
 * Diálogo modal nativo (`<dialog>`).
 *
 * Delega en el navegador la capa superior, el foco atrapado, el cierre con
 * Escape/gesto de retroceso y el retorno de foco al invocador. Nunca agrega
 * `role="dialog"` ni `aria-modal` al nodo nativo.
 */
export default function DialogoNativo({
  abierto = false,
  onCerrar,
  onSolicitudCierre,
  etiquetaId,
  descripcionId,
  etiquetaAria,
  rol,
  bloquearCierre = false,
  cerrarAlClicFuera = true,
  className = '',
  children,
}) {
  const referencia = useRef(null);

  useEffect(() => {
    const dialogo = referencia.current;
    if (!dialogo) return;
    if (abierto && !dialogo.open) {
      dialogo.showModal();
    } else if (!abierto && dialogo.open) {
      dialogo.close();
    }
  }, [abierto]);

  // Intercepta Escape/cancel para bloquear cierre en curso o pedir confirmación de descarte.
  useEffect(() => {
    const dialogo = referencia.current;
    if (!dialogo) return undefined;
    const alSolicitarCierre = (evento) => {
      if (bloquearCierre) {
        evento.preventDefault();
        return;
      }
      if (typeof onSolicitudCierre === 'function') {
        evento.preventDefault();
        onSolicitudCierre();
      }
    };
    dialogo.addEventListener('cancel', alSolicitarCierre);
    return () => dialogo.removeEventListener('cancel', alSolicitarCierre);
  }, [bloquearCierre, onSolicitudCierre]);

  // `closedby` aún no es Baseline en Safari: replicamos light dismiss midiendo
  // puntero fuera del rectángulo cuando no está soportado nativamente.
  useEffect(() => {
    const dialogo = referencia.current;
    if (!dialogo || !abierto || !cerrarAlClicFuera || bloquearCierre) return undefined;
    const soportaClosedBy = 'closedBy' in HTMLDialogElement.prototype;
    if (soportaClosedBy && typeof onSolicitudCierre !== 'function') return undefined;

    let presionFuera = false;
    const fueraDelDialogo = (evento) => {
      const rect = dialogo.getBoundingClientRect();
      return (
        evento.clientX < rect.left ||
        evento.clientX > rect.right ||
        evento.clientY < rect.top ||
        evento.clientY > rect.bottom
      );
    };
    const alPresionar = (evento) => {
      presionFuera = fueraDelDialogo(evento);
    };
    const alSoltar = (evento) => {
      if (presionFuera && fueraDelDialogo(evento)) {
        presionFuera = false;
        if (typeof onSolicitudCierre === 'function') onSolicitudCierre();
        else onCerrar?.();
      }
    };
    dialogo.addEventListener('pointerdown', alPresionar);
    dialogo.addEventListener('pointerup', alSoltar);
    return () => {
      dialogo.removeEventListener('pointerdown', alPresionar);
      dialogo.removeEventListener('pointerup', alSoltar);
    };
  }, [abierto, cerrarAlClicFuera, bloquearCierre, onCerrar, onSolicitudCierre]);

  const usarClosedByNone = bloquearCierre || !cerrarAlClicFuera || typeof onSolicitudCierre === 'function';

  return (
    <dialog
      ref={referencia}
      className={`dialogo-app ${className}`}
      aria-labelledby={etiquetaId}
      aria-describedby={descripcionId}
      aria-label={etiquetaId ? undefined : etiquetaAria}
      role={rol}
      closedby={usarClosedByNone ? 'none' : 'any'}
      onClose={() => {
        const dialogo = referencia.current;
        if (dialogo) dialogo.returnValue = '';
        if (!bloquearCierre) onCerrar?.();
      }}
    >
      {children}
    </dialog>
  );
}
