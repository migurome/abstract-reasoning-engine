/**
 * Punto de entrada: conecta la CLI con Node. Toda la lógica está en `run.ts`.
 *
 *   npm run -s are -- <orden> [opciones]
 *
 * `-s` importa: sin él, npm escribe su propia cabecera en stdout y el JSON deja
 * de ser el único documento de la salida.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { ENGINE_VERSION } from '@are/engine';

import { engineState } from './git.js';
import { EXIT, run, type Io } from './run.js';

// npm lanza los scripts desde la raíz del paquete, no desde donde se escribió la
// orden; el directorio original lo deja en INIT_CWD. Sin esto, `--out ./banco`
// escrito desde otro proyecto acabaría dentro de éste.
const base = process.env['INIT_CWD'] ?? process.cwd();

const io: Io = {
  out: (text) => { process.stdout.write(text); },
  err: (line) => { process.stderr.write(`${line}\n`); },
  resolvePath: (path) => resolve(base, path),
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, data) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, 'utf8');
  },
  engine: () => engineState(ENGINE_VERSION),
};

try {
  process.exitCode = run(process.argv.slice(2), io);
} catch (err) {
  // Incluso un fallo inesperado sale como JSON: quien llama es un programa.
  process.stdout.write(`${JSON.stringify({
    ok: false,
    error: { code: 'INTERNAL', message: err instanceof Error ? (err.stack ?? err.message) : String(err) },
  }, null, 2)}\n`);
  process.exitCode = EXIT.INTERNAL;
}
