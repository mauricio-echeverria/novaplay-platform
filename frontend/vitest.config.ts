import { defineConfig } from 'vitest/config';

// Pruebas de lógica pura del frontend (sin DOM real): entorno node + shim mínimo de localStorage/window.
export default defineConfig({
  test: { environment: 'node', include: ['test/**/*.test.ts'], setupFiles: ['test/setup.ts'] },
});
