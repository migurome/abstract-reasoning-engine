// Puente para `node:sqlite` bajo Vite. Ver el comentario de `vitest.config.ts`:
// Vite no reconoce el módulo como interno de Node y trata de resolverlo como un
// paquete. Pedirlo por `createRequire` lo saca del camino de resolución de Vite
// y lo deja en manos de Node, que sí sabe lo que es.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const { DatabaseSync } = require('node:sqlite');
