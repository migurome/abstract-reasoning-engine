/**
 * Familia `series` — la insignia del formato EPSO (doc 04, F1).
 *
 * Cinco casillas visibles más la incógnita, un solo carril, cinco transiciones.
 * Es la familia con más evidencia observable y, por eso, la de menor riesgo de
 * ambigüedad: una hipótesis espuria tiene que acertar cinco veces seguidas para
 * sobrevivir.
 */

import { ok, type Result } from '../../core/result.js';
import type { Scene } from '../../core/scene.js';
import { applyAxis } from '../../rules/apply.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family } from '../types.js';

export function makeSeries(visibleCells = 5): Family {
  const cellCount = visibleCells + 1;
  const all = Array.from({ length: cellCount }, (_, i) => i);

  return {
    id: 'series',
    label: 'Serie',
    cellCount,
    unknownIndex: cellCount - 1,
    axes: ['seq'],
    optionCount: 5,
    epsilon: 3,

    lanes: () => [all],

    build(program: RuleProgram): Result<readonly Scene[]> {
      const cells: Scene[] = [program.seedScene];
      for (let i = 1; i < cellCount; i++) {
        const r = applyAxis({ layout: program.seedScene.layout, history: cells }, program, 'seq');
        if (!r.ok) return r;
        cells.push(r.value);
      }
      return ok(cells);
    },

    visualRows: () => [all],

    prompt: () => '¿Qué figura continúa la serie?',
  };
}
