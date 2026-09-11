/**
 * Familia `setgrid` — matriz 3x3 conjuntista (doc 04, F6).
 *
 * Cada FILA es un trío independiente `(A, B, A ⊕ B)`. Tres filas: las dos primeras
 * son ejemplos completos de la relación y la tercera lleva la incógnita.
 *
 * Por qué una familia propia y no una variante de `grid`:
 *
 *  1. **La construcción es otra.** `grid` deriva toda la matriz de una semilla
 *     aplicando reglas; aquí las dos primeras celdas de cada fila son LIBRES y sólo
 *     la tercera se deriva. No es la misma función con otros parámetros.
 *  2. **No hay eje de columnas.** Las filas son independientes por diseño: si las
 *     columnas tuvieran además su propia lógica, el ítem tendría dos sistemas
 *     compitiendo. El material real tampoco lo hace.
 *  3. **La evidencia es mucho mejor de lo que sugiere «una lógica».** Dos filas
 *     completas son dos demostraciones independientes de la relación, más que las
 *     cinco transiciones de una serie encadenada, donde un error de lectura se
 *     propaga.
 *
 * Todos los elementos son idénticos a propósito: lo único que la lógica manipula es
 * la PRESENCIA en cada posición. Un ejercicio conjuntista con figuras distintas
 * invita a buscar reglas de atributo que no existen.
 */

import { fail, ok, type Result } from '../../core/result.js';
import { makeItem, type Item, type Scene } from '../../core/scene.js';
import { canonicalKey } from '../../core/canonical.js';
import { getTernary, slotsOf } from '../../rules/ternary.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family } from '../types.js';

const ROWS = 3;
const COLS = 3;

const ROW_LANES: readonly (readonly number[])[] = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];

/** Reconstruye una celda a partir del conjunto de posiciones ocupadas. */
export function sceneFromSlots(model: Scene, slots: Iterable<number>, tag: string): Scene {
  const proto = model.items[0];
  const items: Item[] = [...slots]
    .sort((a, b) => a - b)
    .map((slot, i) =>
      proto === undefined
        ? makeItem(`${tag}-${i}`, { kind: 'dot' }, slot)
        : { ...proto, id: `${tag}-${i}`, slot },
    );
  return { ...model, items };
}

export function makeSetGrid(): Family {
  return {
    id: 'setgrid',
    label: 'Matriz conjuntista 3×3',
    cellCount: ROWS * COLS,
    unknownIndex: ROWS * COLS - 1,
    // Un solo eje: las filas. Las columnas no tienen lógica y declararlas sería
    // invitar al solver a buscar una que no existe.
    axes: ['row'],
    optionCount: 5,
    // Dos filas completas son dos demostraciones independientes de la relación:
    // se puede exigir un criterio comparable al de la serie.
    epsilon: 4,
    // Tres demostraciones independientes de la misma relación, no una estructura
    // que evoluciona: que una celda se repita entre filas no pierde información.
    independentLanes: true,

    lanes: (axis) => (axis === 'row' ? ROW_LANES : []),

    /**
     * El programa conjuntista no trae una semilla que se propaga, sino las seis
     * celdas libres ya muestreadas. Aquí sólo se derivan las terceras de cada
     * fila, que es la única parte que la relación determina.
     */
    build(program: RuleProgram): Result<readonly Scene[]> {
      const t = program.ternary;
      if (t === undefined) return fail('SEED_SCENE_UNSAT', 'setgrid exige un programa conjuntista');
      const op = getTernary(t.op);

      const free = t.freeCells;
      if (free.length !== ROWS * 2) {
        return fail('SEED_SCENE_UNSAT', `setgrid exige seis celdas libres, llegaron ${free.length}`);
      }

      const cells: Scene[] = [];
      for (let r = 0; r < ROWS; r++) {
        const a = free[r * 2] as Scene;
        const b = free[r * 2 + 1] as Scene;
        const c = op.combine(slotsOf(a), slotsOf(b));

        // Una celda vacía no es una figura: no hay nada que mirar y el distractor
        // «vacío» se vuelve indistinguible de la clave.
        if (c.size === 0) return fail('DEGENERATE_BOARD', `fila ${r} produce una celda vacía`);

        cells.push(a, b, sceneFromSlots(a, c, `r${r}c2`));
      }

      // Dos filas idénticas no aportan una segunda demostración: la aportan una
      // sola vez y ocupan el sitio de la que faltaba.
      const keys = cells.map(canonicalKey);
      for (let r = 0; r < ROWS; r++) {
        for (let q = r + 1; q < ROWS; q++) {
          const same = [0, 1, 2].every((k) => keys[r * 3 + k] === keys[q * 3 + k]);
          if (same) return fail('DEGENERATE_BOARD', `las filas ${r} y ${q} son idénticas`);
        }
      }

      return ok(cells);
    },

    visualRows: () => ROW_LANES,

    prompt: () => '¿Qué figura completa la tercera fila?',
  };
}
