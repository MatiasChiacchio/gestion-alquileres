import { useEffect, useRef } from 'react';

/**
 * Diálogo modal nativo (`<dialog>`).
 *
 * Delega en el navegador la capa superior, el foco atrapado, el cierre con
 * Escape/gesto de retroceso y el retorno de foco al invocador. Por eso no se
 * agrega `role="dialog"`, `aria-modal`, trampas de foco ni bloqueo de scroll
 * del `body`.
 *
 * @param {boolean}  abierto            Controla `showModal()` / `close()`.
 * @param {Function} onCerrar           Se invoca ante cualquier cierre.
 * @param {string}   etiquetaId         id del título visible (`aria-labelledby`).
 * @param {string}   [descripcionId]    id del texto descriptivo.
 * @param {string}   [rol]              Rol alternativo (p. ej. `alertdialog`).
 * @param {boolean}  [bloquearCierre]   Impide cerrar mientras hay una acción en curso.
 * @param {boolean}  [cerrarAlClicFuera] Habilita light dismiss (`closedby="any"`).
 */
export default function DialogoNativo({
  abierto = false,
  onCerrar,
  etiquetaId,
  descripcionId,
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

  // Mientras la acción está en curso, Escape no debe cerrar el diálogo.
  useEffect(() => {
    const dialogo = referencia.current;
    if (!dialogo) return undefined;
    const alSolicitarCierre = (evento) => {
      if (bloquearCierre) evento.preventDefault();
    };
    dialogo.addEventListener('cancel', alSolicitarCierre);
    return () => dialogo.removeEventListener('cancel', alSolicitarCierre);
  }, [bloquearCierre]);

  // `closedby` todavía no es Baseline (Safari): replicamos el clic fuera solo
  // donde la plataforma no lo soporta, para conservar la paridad de UX.
  useEffect(() => {
    const dialogo = referencia.current;
    if (!dialogo || !abierto || !cerrarAlClicFuera || bloquearCierre) return undefined;
    if ('closedBy' in HTMLDialogElement.prototype) return undefined;

    let presionFuera = false;
    // Se compara la posición del puntero, no `event.target`: el propio <dialog>
    // también es target de sus márgenes internos.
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
        onCerrar?.();
      }
    };
    dialogo.addEventListener('pointerdown', alPresionar);
    dialogo.addEventListener('pointerup', alSoltar);
    return () => {
      dialogo.removeEventListener('pointerdown', alPresionar);
      dialogo.removeEventListener('pointerup', alSoltar);
    };
  }, [abierto, cerrarAlClicFuera, bloquearCierre, onCerrar]);

  return (
    <dialog
      ref={referencia}
      className={`dialogo-app ${className}`}
      aria-labelledby={etiquetaId}
      aria-describedby={descripcionId}
      role={rol}
      closedby={cerrarAlClicFuera && !bloquearCierre ? 'any' : 'closerequest'}
      onClose={() => {
        if (!bloquearCierre) onCerrar?.();
      }}
    >
      {children}
    </dialog>
  );
}
