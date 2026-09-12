import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/**
 * `node:sqlite` hay que declararlo externo a mano, igual que en los guiones: Vite
 * decide qué no empaquetar con una lista de módulos internos de Node anterior a
 * que `node:sqlite` existiera, así que trata de resolverlo como un paquete de npm
 * y falla con un mensaje que no menciona la causa.
 */
export default defineConfig({
  resolve: {
    alias: {
      'node:sqlite': fileURLToPath(new URL('../../scripts/sqlite-shim.mjs', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'], testTimeout: 120000 },
});
