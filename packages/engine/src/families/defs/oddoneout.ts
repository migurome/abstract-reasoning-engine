/**
 * Familia `odd_one_out` — el intruso (doc 04, F5).
 *
 * ```
 * [ 1 ][ 2 ][ 3 ][ 4 ][ 5 ]   → ¿cuál no encaja?
 * ```
 *
 * La única familia con la **mecánica invertida**: no hay casilla tapada, y la
 * respuesta es una de las celdas a la vista. Eso no es una variante cosmética —
 * cambia qué son las opciones, cambia qué significa que la clave aparezca en el
 * tablero, y cambia la pregunta que el solver le hace a cada opción. La familia lo
 * declara con `questionKind: 'intruder'` y el generador se ramifica una sola vez.
 *
 * **El tablero visual va vacío a propósito.** Las cinco celdas SON las cinco
 * opciones, así que pintarlas dos veces sería repetir la pregunta. `visualRows`
 * devuelve una lista vacía y la vista sólo muestra las opciones, sin que ninguna
 * capa de la interfaz tenga que saber qué familia es ésta.
 *
 * El riesgo que tiene esta familia y no tienen las demás está en `invariant.ts`:
 * con cinco figuras y una docena de rasgos observables, que varias celdas sean
 * «la rara» por criterios distintos es lo normal y no la excepción.
 */

import { fail, ok, type Result } from '../../core/result.js';
import type { Scene } from '../../core/scene.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family } from '../types.js';

export const ODD_CELLS = 5;

export function makeOddOneOut(): Family {
  const all = Array.from({ length: ODD_CELLS }, (_, i) => i);

  return {
    id: 'odd_one_out',
    label: { es: 'El intruso', en: 'The odd one out' },
    cellCount: ODD_CELLS,
    // No hay incógnita. `-1` no es un hueco fuera de rango por descuido: es la
    // forma de decir que esta familia no tapa ninguna casilla, y todo lo que
    // pregunta por la incógnita —`laneToUnknown`, el render del «?»— devuelve
    // «ninguna» sin ramificar.
    unknownIndex: -1,
    axes: ['seq'],
    optionCount: ODD_CELLS,
    /**
     * El margen más estricto de todas las familias, y el doc 04 explica por qué:
     * el riesgo aquí no es que falte evidencia sino que SOBRE. Cada rasgo
     * observable es un criterio candidato, y basta que uno señale a otra celda
     * para que el ítem tenga dos respuestas defendibles. Con ε = 4, una lectura
     * rival sólo se descarta si es mucho más rebuscada que la intencionada.
     */
    epsilon: 4,
    programKind: 'invariant',
    questionKind: 'intruder',

    lanes: () => [all],

    build(program: RuleProgram): Result<readonly Scene[]> {
      const inv = program.invariant;
      if (inv === undefined) return fail('NO_PROGRAM_FOUND', 'falta el invariante');
      if (inv.cells.length !== ODD_CELLS) return fail('NO_PROGRAM_FOUND', 'no son cinco celdas');
      return ok(inv.cells);
    },

    // Vacío: las celdas son las opciones y no hay nada más que enseñar.
    visualRows: () => [],

    prompt: () => ({
      es: '¿Cuál de las cinco figuras no encaja con las demás?',
      en: 'Which of the five figures does not fit with the others?',
    }),
  };
}
