import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * BeatScribe — ChankArts product frontend.
 *
 * `base: './'` keeps every generated asset URL relative, so the same build works at the
 * production subpath https://chankarts.com/beatscribe/ (and on any nested route, which uses
 * hash routing) as well as when the FastAPI backend serves it at the root.
 *
 * API base URL (see src/services/api.ts):
 *   dev            -> '/api', proxied to the FastAPI backend on localhost:8000
 *   production     -> set VITE_API_BASE_URL at build time. With no value the build is an
 *                     honest "no processing backend connected" preview, because static
 *                     hosting cannot execute the Python audio pipeline.
 */
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
});
