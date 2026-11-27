import { useId, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import ConfirmModal from './ConfirmModal.jsx';
import DialogoNativo from './ui/DialogoNativo.jsx';
import { validarPropietario } from '../utils/propietarios.js';

const CLASE_INPUT_BASE =
  'mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition-all focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50';
const claseCampo = (hayError) =>
  hayError
    ? `${CLASE_INPUT_BASE} border-red-500 focus:border-red-500 focus:ring-red-500/30`
    : `${CLASE_INPUT_BASE} border-slate-800 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/50`;

function ContenidoPropietarioModal({
  abierto,
  titulo,
  valores,
  guardando,
  error,
  onCambiar,
  onGuardar,
  onCerrar,
}) {
  const idTitulo = useId();
  const [errores, setErrores] = useState({});
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);
  const [iniciales] = useState(() => ({ ...(valores ?? {}) }));

  const hayCambios = useMemo(() => {
    const claves = new Set([...Object.keys(iniciales), ...Object.keys(valores ?? {})]);
    return [...claves].some(
      (k) => String(valores?.[k] ?? '') !== String(iniciales?.[k] ?? ''),
    );
  }, [iniciales, valores]);

  const solicitarCerrar = () => {
    if (guardando) return;
    if (hayCambios) setConfirmarDescarte(true);
    else onCerrar?.();
  };

  const actualizar = (campo) => (evento) => {
    onCambiar?.({ ...valores, [campo]: evento.target.value });
    setErrores((previo) => {
      if (!previo[campo]) return previo;
      const copia = { ...previo };
      delete copia[campo];
      return copia;
    });
  };

  const manejarEnvio = (evento) => {
    evento.preventDefault();
    const fallos = validarPropietario(valores ?? {});
    setErrores(fallos);
    if (Object.keys(fallos).length > 0) return;
    onGuardar?.();
  };

  return (
    <>
      <DialogoNativo
        abierto={abierto}
        onCerrar={onCerrar}
        onSolicitudCierre={solicitarCerrar}
        etiquetaId={idTitulo}
        bloquearCierre={guardando}
      >
        <form
          onSubmit={manejarEnvio}
          className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/95 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 p-6">
            <h1 id={idTitulo} className="m-0 text-lg font-semibold tracking-tight text-slate-100">{titulo}</h1>
            <button
              type="button"
              onClick={solicitarCerrar}
              aria-label="Cerrar"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800/60 hover:text-slate-100"
            >
              <X size={18} />
            </button>
          </div>
          <div className="grid gap-3 overflow-y-auto p-6">
            <label>
              Nombre completo *
              <input
                type="text"
                value={valores?.nombre_completo ?? ''}
                onChange={actualizar('nombre_completo')}
                placeholder="Ej: Ana Pérez"
                maxLength={150}
                aria-invalid={!!errores.nombre_completo}
                className={claseCampo(!!errores.nombre_completo)}
              />
              {errores.nombre_completo && <p className="mt-1 text-xs text-rose-400">{errores.nombre_completo}</p>}
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label>
                DNI / CUIT
                <input
                  type="text"
                  value={valores?.dni_cuit ?? ''}
                  onChange={actualizar('dni_cuit')}
                  placeholder="Ej: 27-12345678-9"
                  maxLength={20}
                  aria-invalid={!!errores.dni_cuit}
                  className={claseCampo(!!errores.dni_cuit)}
                />
                {errores.dni_cuit && <p className="mt-1 text-xs text-rose-400">{errores.dni_cuit}</p>}
              </label>
              <label>
                Teléfono
                <input
                  type="text"
                  value={valores?.telefono ?? ''}
                  onChange={actualizar('telefono')}
                  placeholder="Ej: 370-1234567"
                  maxLength={50}
                  aria-invalid={!!errores.telefono}
                  className={claseCampo(!!errores.telefono)}
                />
                {errores.telefono && <p className="mt-1 text-xs text-rose-400">{errores.telefono}</p>}
              </label>
            </div>
            <label>
              Email
              <input
                type="email"
                value={valores?.email ?? ''}
                onChange={actualizar('email')}
                placeholder="Ej: ana@mail.com"
                maxLength={120}
                aria-invalid={!!errores.email}
                className={claseCampo(!!errores.email)}
              />
              {errores.email && <p className="mt-1 text-xs text-rose-400">{errores.email}</p>}
            </label>
            <label>
              CBU / Alias
              <input
                type="text"
                value={valores?.cbu_alias ?? ''}
                onChange={actualizar('cbu_alias')}
                placeholder="Ej: ana.perez.mp"
                maxLength={120}
                aria-invalid={!!errores.cbu_alias}
                className={claseCampo(!!errores.cbu_alias)}
              />
              {errores.cbu_alias && <p className="mt-1 text-xs text-rose-400">{errores.cbu_alias}</p>}
            </label>
            <label>
              Notas
              <textarea
                value={valores?.notas ?? ''}
                onChange={actualizar('notas')}
                placeholder="Observaciones operativas del beneficiario..."
                maxLength={500}
                rows={3}
                aria-invalid={!!errores.notas}
                aria-describedby="ayuda-notas-propietario"
                className={claseCampo(!!errores.notas)}
              />
              <p id="ayuda-notas-propietario" className="mt-1 text-xs text-slate-500">
                No incluir datos sensibles (salud, ideología, antecedentes o
                información ajena al contrato).
              </p>
              {errores.notas && <p className="mt-1 text-xs text-rose-400">{errores.notas}</p>}
            </label>
            {error && (
              <p role="alert" className="m-0 text-sm text-rose-400">{error}</p>
            )}
          </div>
          <div className="flex justify-end gap-3 border-t border-slate-800/80 p-6">
            <button
              type="button"
              onClick={solicitarCerrar}
              disabled={guardando}
              className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={guardando}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-wait disabled:opacity-50"
            >
              {guardando && (
                <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              )}
              {guardando ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </form>
      </DialogoNativo>

      <ConfirmModal
        isOpen={confirmarDescarte}
        title="¿Descartar cambios?"
        message="Modificaste campos del propietario. Si salís ahora, los cambios sin guardar se perderán."
        confirmText="Descartar cambios"
        cancelText="Seguir editando"
        variant="warning"
        onConfirm={() => { setConfirmarDescarte(false); onCerrar?.(); }}
        onClose={() => setConfirmarDescarte(false)}
      />
    </>
  );
}

export default function PropietarioModal({
  abierto,
  titulo = 'Nuevo propietario',
  valores,
  guardando = false,
  error = null,
  onCambiar,
  onGuardar,
  onCerrar,
}) {
  if (!abierto) return null;
  return (
    <ContenidoPropietarioModal
      abierto={abierto}
      titulo={titulo}
      valores={valores}
      guardando={guardando}
      error={error}
      onCambiar={onCambiar}
      onGuardar={onGuardar}
      onCerrar={onCerrar}
    />
  );
}
