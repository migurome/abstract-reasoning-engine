/**
 * Familia `analogy` — A : B :: C : ? (doc 04, F4).
 *
 * En la descomposición por carriles resulta ser, simplemente, **dos carriles de dos
 * celdas**: `[A,B]` y `[C,?]`. No necesita nada especial en el solver, en los
 * distractores ni en la calidad; es la mejor prueba de que la abstracción de
 * carriles está en el sitio correcto.
 *
 * Es la familia de MAYOR riesgo: una sola transición observable, así que muchas
 * transformaciones distintas explican `A -> B`. Dos mitigaciones:
 *
 *  1. `epsilon` alto: el criterio de unicidad es mucho más estricto.
 *  2. `C` se construye variando SÓLO canales que el programa no usa. Así la
 *     transformación sigue siendo aplicable y observable sobre `C`, y el ítem mide
 *     la regla y no una coincidencia entre dos objetos sin relación.
 */

import { ok, fail, type Result } from '../../core/result.js';
import { canonicalKey } from '../../core/canonical.js';
import { channelSize, getChannel, setChannel, type ItemChannel } from '../../core/channels.js';
import type { Item, Scene } from '../../core/scene.js';
import { applyAxis } from '../../rules/apply.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family } from '../types.js';

/**
 * Canales candidatos para diferenciar `C` de `A`, por orden de preferencia.
 * `slot` y `size` son los más visibles sin alterar la naturaleza del objeto;
 * `glyph` y `sides` quedan fuera a propósito porque cambiar la forma puede
 * invalidar las precondiciones de la regla (una rotación sobre un círculo es
 * invisible, y `sides` no existe fuera de polígonos).
 */
const VARIATION_CHANNELS: readonly ItemChannel[] = ['slot', 'size', 'tone', 'fill', 'stroke'];

function variantOf(seed: Scene, usedChannels: ReadonlySet<string>): Scene | null {
  for (const ch of VARIATION_CHANNELS) {
    if (usedChannels.has(ch)) continue;
    const size = channelSize(ch, seed.layout);
    if (size < 2) continue;

    const delta = ch === 'slot' ? 3 : 2;
    const items: Item[] = seed.items.map((it) => {
      const v = getChannel(it, ch);
      if (v === null) return it;
      return setChannel(it, ch, (v + delta) % size);
    });

    // Dos elementos en el mismo hueco se taparían.
    if (new Set(items.map((i) => i.slot)).size !== items.length) continue;

    const candidate: Scene = { ...seed, items };
    if (canonicalKey(candidate) !== canonicalKey(seed)) return candidate;
  }
  return null;
}

export function makeAnalogy(): Family {
  return {
    id: 'analogy',
    label: { es: 'Analogía A:B :: C:?', en: 'Analogy A:B :: C:?' },
    cellCount: 4,
    unknownIndex: 3,
    axes: ['seq'],
    optionCount: 5,
    // Una sola transición observable: el criterio más estricto del catálogo.
    epsilon: 6,

    lanes: () => [[0, 1], [2, 3]],

    build(program: RuleProgram): Result<readonly Scene[]> {
      const layout = program.seedScene.layout;
      const used = new Set(program.bindings.map((b) => String(b.channel)));

      const a = program.seedScene;
      const b = applyAxis({ layout, history: [a] }, program, 'seq');
      if (!b.ok) return b;

      const c = variantOf(a, used);
      if (c === null) {
        return fail('SEED_SCENE_UNSAT', 'no queda ningún canal libre para diferenciar C de A');
      }

      const d = applyAxis({ layout, history: [c] }, program, 'seq');
      if (!d.ok) return d;

      return ok([a, b.value, c, d.value]);
    },

    visualRows: () => [[0, 1], [2, 3]],

    prompt: () => ({ es: 'A es a B como C es a… ¿cuál?', en: 'A is to B as C is to… which one?' }),
  };
}
