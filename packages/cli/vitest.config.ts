import { defineConfig } from 'vitest/config';

// Construir un banco ilumina todas las familias: los tests tardan decenas de
// segundos, no los cinco que da vitest por defecto.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: 300000, hookTimeout: 300000 },
});
