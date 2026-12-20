import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo, Vite (5173) reenvía /api al backend (3000). En producción el backend sirve dist/ en un solo puerto.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // accesible desde el Smart TV también en modo dev
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } },
  },
  build: {
    // Navegadores de Smart TV suelen ir por detrás de Chrome: transpilamos a una base conservadora.
    target: ['es2019', 'chrome80', 'safari13'],
    cssTarget: 'chrome80',
  },
});
