import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    clearMocks: true,
  },
  build: {
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      // Vite 8 usa oxc (Rolldown) como minificador. `manualPureFunctions`
      // permite ser selectivo: se descartan las llamadas a console.log/debug/info
      // por tener resultado sin usar, pero SIN tocar console.warn/error (que el
      // equipo usa para reportar fallos y deben llegar a producción).
      // oxc ya elimina `debugger;` por defecto al minificar (dropDebugger=true).
      treeshake: {
        manualPureFunctions: ['console.log', 'console.debug', 'console.info'],
      },
      output: {
        // Vite 8 usa Rolldown: manualChunks debe ser función (el formato objeto está obsoleto).
        // Separa proveedores en vendor chunks livianos (<500 kB).
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              /[\\/]node_modules[\\/](react|react-dom|react-router-dom|react-router|scheduler|cookie|set-cookie-parser)([\\/]|$)/.test(
                id,
              )
            ) {
              return 'vendor-react';
            }
            if (/[\\/]node_modules[\\/]lucide-react([\\/]|$)/.test(id)) {
              return 'vendor-icons';
            }
            // NOTA (2026-10): axios NO se separa en un chunk propio. Rolldown
            // colocaba sus helpers de interop CJS (__export/__toESM) en el
            // chunk "client" (api/client.js) y axios aparte, creando una
            // dependencia circular entre chunks: client→axios y axios→client
            // (helper). Según el orden de evaluación, uno de los dos recibía el
            // binding sin inicializar: "TypeError: e is not a function" o
            // "Cannot read properties of undefined (reading 'create')". axios
            // viaja junto a su importador en el chunk "client": un solo orden
            // de evaluación, sin ciclo.
          }
          return undefined;
        },
      },
    },
  },
})
