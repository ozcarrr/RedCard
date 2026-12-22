import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: Vite on 127.0.0.1:5173, /api and /s/ (share links) proxied to the API on 127.0.0.1:3001.
// Production: `vite build` -> dist/, served by the Express app.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false },
      // Share links (/s/:code) are a server-side redirect. A regex, so /scout, /squads… stay in the SPA.
      '^/s/': { target: 'http://127.0.0.1:3001', changeOrigin: false },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
