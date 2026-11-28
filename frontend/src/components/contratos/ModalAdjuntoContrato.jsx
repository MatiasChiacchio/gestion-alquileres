import { useId } from 'react';
import { Paperclip } from 'lucide-react';
import DialogoNativo from '../ui/DialogoNativo.jsx';

const ACEPTAR_ADJUNTO = '.pdf,.png,.jpg,.jpeg,.webp';

export default function ModalAdjuntoContrato({
  contrato,
  nombreInquilino,
  direccionPropiedad,
  archivoAdjunto,
  subiendoAdjunto,
  errorAdjunto,
  onElegirArchivo,
  onGuardar,
  onCerrar,
}) {
  const idTitulo = useId();
  if (!contrato) return null;

  return (
    <DialogoNativo
      abierto={Boolean(contrato)}
      onCerrar={onCerrar}
      etiquetaId={idTitulo}
      bloquearCierre={subiendoAdjunto}
    >
      <form
        onSubmit={onGuardar}
        className="grid w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/95 p-6 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
      >
        <h1 id={idTitulo} className="m-0 text-base font-bold tracking-tight text-slate-100">
          {contrato.archivo_adjunto ? 'Reemplazar documento' : 'Adjuntar contrato'} · #{contrato.numero ?? contrato.id}
        </h1>
        <p className="m-0 text-xs text-slate-400">
          {nombreInquilino} · {direccionPropiedad}
        </p>
        {contrato.archivo_adjunto && (
          <p className="m-0 text-xs text-slate-400">
            Ya posee un documento digitalizado: al guardar, el archivo anterior se reemplaza.
          </p>
        )}
        <label>
          Archivo (PDF o imagen, máx. 10 MB)
          <input
            type="file"
            accept={ACEPTAR_ADJUNTO}
            onChange={onElegirArchivo}
            disabled={subiendoAdjunto}
            aria-invalid={!!errorAdjunto && !archivoAdjunto}
            className={`mt-1 block w-full rounded-xl border bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition-all file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-200 hover:file:bg-slate-700 ${
              errorAdjunto && !archivoAdjunto ? 'border-red-500' : 'border-slate-800'
            }`}
          />
        </label>
        {archivoAdjunto && (
          <p className="m-0 text-xs text-slate-400">
            Seleccionado: <span className="font-medium text-slate-200">{archivoAdjunto.name}</span>
            {' '}· {(archivoAdjunto.size / 1024 / 1024).toFixed(2)} MB
          </p>
        )}
        {subiendoAdjunto && (
          <p role="status" className="m-0 text-xs text-sky-300">Subiendo documento...</p>
        )}
        {errorAdjunto && (
          <p role="alert" className="m-0 text-sm text-rose-400">{errorAdjunto}</p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCerrar}
            disabled={subiendoAdjunto}
            className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!archivoAdjunto || subiendoAdjunto}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-violet-600/20 transition-all hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Paperclip size={16} />
            {subiendoAdjunto ? 'Subiendo...' : 'Guardar documento'}
          </button>
        </div>
      </form>
    </DialogoNativo>
  );
}
