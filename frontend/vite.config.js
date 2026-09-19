import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        // Vite 8 usa Rolldown: manualChunks debe ser función (el formato objeto está obsoleto).
        // Separa proveedores en vendor chunks livianos (<500 kB).
        // Nota: html2canvas/dompurify (deps de jspdf) se dejan al code-splitting
        // automático para no fusionarlos en un único chunk >500 kB.
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              /[\\/]node_modules[\\/](react|react-dom|react-router-dom|react-router|scheduler|cookie|set-cookie-parser)([\\/]|$)/.test(
                id,
              )
            ) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            if (
              /[\\/]node_modules[\\/](axios|jspdf|fflate|framer-motion|motion-dom|motion-utils|clsx|tailwind-merge)([\\/]|$)/.test(
                id,
              )
            ) {
              return 'vendor-ui';
            }
          }
          return undefined;
        },
      },
    },
  },
})
