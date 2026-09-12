import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/**
 * Configuración raíz para los guiones de `scripts/`.
 *
 * `node:sqlite` hay que declararlo externo a mano. Vite decide qué no empaquetar
 * consultando una lista de módulos internos de Node que es anterior a que
 * `node:sqlite` existiera, así que intenta resolverlo como si fuera un paquete
 * de npm y falla con un mensaje que no menciona la causa. No es un problema del
 * proyecto ni de la versión de Node: es una lista que se quedó corta.
 */
export default defineConfig({
  resolve: {
    alias: {
      'node:sqlite': fileURLToPath(new URL('./scripts/sqlite-shim.mjs', import.meta.url)),
      // `server-only` es un marcador de Next.js sin equivalente fuera de Next.
      // Sin este puente, ningún guion puede ejercitar la siembra del banco.
      'server-only': fileURLToPath(new URL('./scripts/server-only-shim.mjs', import.meta.url)),
    },
  },
  test: {
    include: ['scripts/**/*.test.ts'],
    testTimeout: 600000,
  },
});
