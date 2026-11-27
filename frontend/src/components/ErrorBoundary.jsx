import { Component } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';

// Detecta fallos al descargar un chunk lazy (ej. tras un nuevo deploy en Vercel).
const esErrorDeChunk = (error) => {
  const mensaje = String(error?.message ?? error ?? '');
  return (
    error?.name === 'ChunkLoadError' ||
    mensaje.includes('Failed to fetch dynamically imported module') ||
    mensaje.includes('Importing a module script failed') ||
    mensaje.includes('Loading chunk')
  );
};

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { tieneError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { tieneError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary capturó un fallo de renderizado:', error, info);
  }

  render() {
    if (!this.state.tieneError) return this.props.children;

    const esChunk = esErrorDeChunk(this.state.error);
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-950 px-4 py-8 text-slate-100">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6 text-center shadow-2xl backdrop-blur-xl"
        >
          <span
            aria-hidden="true"
            className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-400"
          >
            <AlertTriangle size={22} />
          </span>
          <h1 className="text-lg font-bold tracking-tight text-slate-100">
            {esChunk ? 'Hay una versión más reciente disponible' : 'Ocurrió un error inesperado'}
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            {esChunk
              ? 'La aplicación se actualizó mientras estabas conectado. Recargá la página para continuar sin perder datos.'
              : 'No pudimos mostrar esta sección correctamente. Podés recargar la página o volver al panel principal.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500"
            >
              <RotateCcw size={16} aria-hidden="true" />
              Recargar página
            </button>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-slate-800/80"
            >
              <Home size={16} aria-hidden="true" />
              Ir al inicio
            </button>
          </div>
        </div>
      </div>
    );
  }
}
