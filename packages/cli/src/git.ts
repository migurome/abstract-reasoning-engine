/**
 * Estado del repositorio del motor en el momento de exportar.
 *
 * Un banco se commitea en OTRO repositorio y se usa durante meses. Sin el commit
 * exacto que lo generó no se puede reproducir, ni saber qué versión del motor
 * contiene un ítem defectuoso. Y un commit con cambios sin commitear encima no
 * identifica nada: por eso se registra `dirty` y el export se niega a escribir en
 * ese caso salvo que se pida explícitamente.
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { BankEngine } from './contract.js';

/** Raíz del repositorio: `packages/cli/src/` → tres niveles arriba. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function git(args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  });
}

export function engineState(version: string): BankEngine {
  try {
    const commit = git(['rev-parse', 'HEAD']).trim();
    const dirty = git(['status', '--porcelain']).trim().length > 0;
    return { version, commit, dirty };
  } catch {
    // Sin git no hay forma de saber si el árbol es el de algún commit: se trata
    // como sucio, que es la respuesta que no promete nada que no pueda cumplir.
    return { version, commit: null, dirty: true };
  }
}
