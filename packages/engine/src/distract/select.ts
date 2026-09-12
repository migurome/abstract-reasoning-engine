/**
 * Selección del conjunto de distractores (doc 07.3).
 *
 * Generar candidatos es fácil; ELEGIR CUATRO es el problema real, y es de
 * optimización con restricciones duras:
 *
 *   COBERTURA      cada lógica debe descartar al menos una opción
 *   VALIDEZ        cada distractor debe violar al menos una lógica
 *   ANTI-PISTA     la clave no puede destacar por ningún rasgo superficial
 *   DIVERSIDAD     cuatro veces el mismo tipo de error no enseña nada
 *   ESCALONADO     las distancias a la clave deben cubrir un rango, no agolparse
 *
 * Con ~20 candidatos y k=4 hay 4845 combinaciones: fuerza bruta con poda es
 * instantánea y encuentra el óptimo exacto. No hace falta nada más sofisticado.
 */

import { canonicalKey } from '../core/canonical.js';
import type { Scene } from '../core/scene.js';
import type { RuleProgram } from '../rules/types.js';
import type { Family } from '../families/types.js';
import { buildElimination, type EliminationMatrix } from '../quality/elimination.js';
import { checkAnticues, governedFeatures } from '../quality/anticue.js';
import type { Candidate } from './distractors.js';

const MAX_POOL = 18;

export interface Selection {
  readonly chosen: readonly Candidate[];
  readonly elimination: EliminationMatrix;
  readonly score: number;
}

function* combinations<T>(xs: readonly T[], k: number): Generator<T[]> {
  const idx = Array.from({ length: k }, (_, i) => i);
  if (xs.length < k) return;
  for (;;) {
    yield idx.map((i) => xs[i] as T);
    let i = k - 1;
    while (i >= 0 && (idx[i] as number) === xs.length - k + i) i--;
    if (i < 0) return;
    idx[i] = (idx[i] as number) + 1;
    for (let j = i + 1; j < k; j++) idx[j] = (idx[j - 1] as number) + 1;
  }
}

export function selectDistractors(
  cells: readonly Scene[], family: Family, program: RuleProgram, key: Scene,
  candidates: readonly Candidate[], k = 4,
): Selection | null {
  // Se prioriza por plausibilidad, pero conservando variedad de etiquetas para
  // que el conjunto no quede dominado por un solo tipo de error.
  const pool = [...candidates]
    .sort((a, b) => b.plausibility - a.plausibility || a.distance - b.distance)
    .slice(0, MAX_POOL);

  if (pool.length < k) return null;

  let best: Selection | null = null;

  // Los rasgos que la propia lógica gobierna no son pistas superficiales (doc 07.5).

  const governed = governedFeatures(program);

  for (const combo of combinations(pool, k)) {
    // Todas las opciones distintas entre sí (puerta G4, nivel simbólico).
    const keys = new Set([canonicalKey(key), ...combo.map((c) => canonicalKey(c.scene))]);
    if (keys.size !== k + 1) continue;

    const options = [key, ...combo.map((c) => c.scene)];
    const elim = buildElimination(cells, family, options, program);

    // VALIDEZ: la clave (índice 0) debe ser la única que satisface todo.
    if (elim.fullySatisfying.length !== 1 || elim.fullySatisfying[0] !== 0) continue;

    // COBERTURA: ninguna lógica puede quedar decorativa.
    if (elim.decorativeBindings.length > 0) continue;

    // ANTI-PISTA.
    const anticue = checkAnticues(options, 0, governed);
    if (!anticue.ok) continue;

    // DIVERSIDAD DE ERRORES (restricción dura, doc 07.3): dos distractores con la
    // misma etiqueta cuentan como un solo error para el candidato y dan pie a dos
    // explicaciones idénticas. Reducen las opciones efectivas sin aportar
    // información de diagnóstico.
    const labelSet = new Set(combo.map((c) => c.label));
    if (labelSet.size !== combo.length) continue;

    // ── Puntuación ────────────────────────────────────────────────────────
    //
    // La variedad de etiquetas NO entra aquí, y no por olvido: la restricción dura
    // de arriba ya exige que las cuatro sean distintas, así que su recuento vale
    // `k` en todas las combinaciones que llegan hasta este punto. Estaba sumado
    // como `3,0 · etiquetas` y era una constante: no cambiaba ningún orden y hacía
    // creer que la diversidad se estaba optimizando cuando ya estaba garantizada.
    const plaus = combo.reduce((a, c) => a + c.plausibility, 0);
    const dists = combo.map((c) => c.distance).sort((a, b) => a - b);
    const spread = (dists[dists.length - 1] as number) - (dists[0] as number);
    const randomFoils = combo.filter((c) => c.label === 'LOCAL_PERTURBATION').length;

    const score =
      1.0 * plaus +
      0.8 * Math.min(spread, 12) -
      4.0 * randomFoils -
      2.0 * anticue.distractorSingletons.length;

    if (best === null || score > best.score) {
      best = { chosen: combo, elimination: elim, score };
    }
  }

  return best;
}
