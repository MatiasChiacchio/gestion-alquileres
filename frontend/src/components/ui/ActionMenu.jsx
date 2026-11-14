import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EllipsisVertical } from 'lucide-react';

const ANCHO_MENU = 224;
const SEPARACION = 6;
const MARGEN_VIEWPORT = 8;
const EVENTO_APERTURA = 'actionmenu:abierto';

// Reposiciona el menú flotante anclado al trigger, con volteo vertical
// y ajuste horizontal para no salir del viewport.
function calcularPosicion(rectTrigger, altoMenu, alineacion) {
  const ancho = Math.min(ANCHO_MENU, window.innerWidth - MARGEN_VIEWPORT * 2);
  let izquierda;
  if (alineacion === 'izquierda') {
    izquierda = rectTrigger.left;
  } else {
    izquierda = rectTrigger.right - ancho;
  }
  izquierda = Math.max(MARGEN_VIEWPORT, Math.min(izquierda, window.innerWidth - ancho - MARGEN_VIEWPORT));

  let arriba = rectTrigger.bottom + SEPARACION;
  if (arriba + altoMenu > window.innerHeight - MARGEN_VIEWPORT) {
    arriba = rectTrigger.top - altoMenu - SEPARACION;
  }
  arriba = Math.max(MARGEN_VIEWPORT, Math.min(arriba, window.innerHeight - altoMenu - MARGEN_VIEWPORT));
  return { arriba, izquierda, ancho };
}

// Menú contextual de fila (kebab): agrupa las acciones de una tabla bajo
// el botón de tres puntos verticales. Renderiza en un portal con
// posicionamiento fijo para que `overflow-x: auto` de la tabla no lo recorte.
export default function ActionMenu({
  acciones = [],
  etiquetaAria = 'Abrir menú de acciones',
  alineacion = 'derecha',
  claseTrigger = '',
  deshabilitado = false,
}) {
  const [abierto, setAbierto] = useState(false);
  const [posicion, setPosicion] = useState(null);
  const [indiceFoco, setIndiceFoco] = useState(0);
  const referenciaTrigger = useRef(null);
  const referenciaMenu = useRef(null);
  const idMenu = useId();
  const idTrigger = useId();

  const visibles = (Array.isArray(acciones) ? acciones : []).filter(
    (accion) => accion && !accion.hidden,
  );

  const cerrar = useCallback(() => {
    setAbierto(false);
    setPosicion(null);
  }, []);

  const abrir = useCallback((evento) => {
    evento?.stopPropagation();
    if (deshabilitado) return;
    // Solo un menú abierto por vista: avisa al resto para que se cierre.
    window.dispatchEvent(new CustomEvent(EVENTO_APERTURA));
    setIndiceFoco(0);
    setAbierto(true);
  }, [deshabilitado]);

  // Cierra este menú cuando otro ActionMenu se abre en la misma vista.
  useEffect(() => {
    const alAbrirOtro = () => setAbierto(false);
    window.addEventListener(EVENTO_APERTURA, alAbrirOtro);
    return () => window.removeEventListener(EVENTO_APERTURA, alAbrirOtro);
  }, []);

  // Posiciona el menú al abrir y lo recalcula tras el primer pintado
  // (cuando ya se conoce su alto real).
  useLayoutEffect(() => {
    if (!abierto) return;
    const trigger = referenciaTrigger.current;
    const menu = referenciaMenu.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const alto = menu?.offsetHeight ?? 200;
    setPosicion(calcularPosicion(rect, alto, alineacion));
  }, [abierto, alineacion, visibles.length]);

  // Cierre por clic afuera, Escape, scroll o resize. El scroll de la tabla
  // reposicionaría mal un flotante fijo: se cierra en su lugar.
  useEffect(() => {
    if (!abierto) return;
    const alPunteroAbajo = (evento) => {
      const dentroMenu = referenciaMenu.current?.contains(evento.target);
      const dentroTrigger = referenciaTrigger.current?.contains(evento.target);
      if (!dentroMenu && !dentroTrigger) cerrar();
    };
    const alTeclado = (evento) => {
      if (evento.key === 'Escape') {
        evento.stopPropagation();
        cerrar();
        referenciaTrigger.current?.focus();
      }
    };
    const alScrollResize = (evento) => {
      // Permite scrollear dentro del propio menú sin cerrarlo.
      if (evento.target && referenciaMenu.current?.contains(evento.target)) return;
      cerrar();
    };
    document.addEventListener('pointerdown', alPunteroAbajo, true);
    document.addEventListener('keydown', alTeclado, true);
    window.addEventListener('scroll', alScrollResize, true);
    window.addEventListener('resize', cerrar);
    return () => {
      document.removeEventListener('pointerdown', alPunteroAbajo, true);
      document.removeEventListener('keydown', alTeclado, true);
      window.removeEventListener('scroll', alScrollResize, true);
      window.removeEventListener('resize', cerrar);
    };
  }, [abierto, cerrar]);

  // Al abrir, lleva el foco a la primera opción habilitada.
  useEffect(() => {
    if (!abierto || !posicion) return;
    const botones = referenciaMenu.current?.querySelectorAll('button[data-opcion]:not(:disabled)');
    botones?.[indiceFoco]?.focus();
  }, [abierto, posicion]); // eslint-disable-line react-hooks/exhaustive-deps

  const manejarTecladoMenu = (evento) => {
    const botones = Array.from(
      referenciaMenu.current?.querySelectorAll('button[data-opcion]:not(:disabled)') ?? [],
    );
    if (botones.length === 0) return;
    const actual = botones.indexOf(document.activeElement);
    if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      const siguiente = (actual + 1 + botones.length) % botones.length;
      setIndiceFoco(siguiente);
      botones[siguiente]?.focus();
    } else if (evento.key === 'ArrowUp') {
      evento.preventDefault();
      const anterior = (actual - 1 + botones.length) % botones.length;
      setIndiceFoco(anterior);
      botones[anterior]?.focus();
    } else if (evento.key === 'Home') {
      evento.preventDefault();
      setIndiceFoco(0);
      botones[0]?.focus();
    } else if (evento.key === 'End') {
      evento.preventDefault();
      setIndiceFoco(botones.length - 1);
      botones[botones.length - 1]?.focus();
    } else if (evento.key === 'Tab') {
      cerrar();
    }
  };

  const ejecutarAccion = (accion) => (evento) => {
    // No propaga al <tr> si la tabla navega al hacer clic en la fila.
    evento.stopPropagation();
    if (accion.disabled) return;
    cerrar();
    accion.onClick?.();
  };

  if (visibles.length === 0) return null;

  return (
    <>
      <button
        ref={referenciaTrigger}
        type="button"
        onClick={abierto ? (e) => { e.stopPropagation(); cerrar(); } : abrir}
        disabled={deshabilitado}
        title={etiquetaAria}
        aria-label={etiquetaAria}
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={idMenu}
        id={idTrigger}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-50 ${claseTrigger}`}
      >
        <EllipsisVertical size={18} aria-hidden="true" />
      </button>
      {abierto && posicion && createPortal(
        <div
          ref={referenciaMenu}
          id={idMenu}
          role="menu"
          aria-labelledby={idTrigger}
          onKeyDown={manejarTecladoMenu}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: posicion.arriba,
            left: posicion.izquierda,
            width: posicion.ancho,
            zIndex: 100,
          }}
          className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900 py-1.5 shadow-2xl shadow-black/50"
        >
          {visibles.map((accion, indice) => {
            const esPeligrosa = accion.variant === 'danger';
            return (
              <button
                key={accion.clave ?? `${accion.label}-${indice}`}
                type="button"
                data-opcion
                role="menuitem"
                disabled={!!accion.disabled}
                title={accion.titulo ?? accion.label}
                aria-label={accion.label}
                onClick={ejecutarAccion(accion)}
                className={`flex min-h-[40px] w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-40 ${
                  esPeligrosa
                    ? 'text-red-400 hover:bg-red-500/10 hover:text-red-300'
                    : 'text-slate-200 hover:bg-slate-800/80 hover:text-slate-100'
                }`}
              >
                {accion.icon && <span aria-hidden="true" className="shrink-0">{accion.icon}</span>}
                <span className="truncate">{accion.label}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}

// Alias exigido por la consigna: RowActionsMenu === ActionMenu.
export { ActionMenu as RowActionsMenu };
