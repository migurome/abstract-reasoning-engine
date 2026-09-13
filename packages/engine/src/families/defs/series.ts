/**
 * Familias de UN carril: `series` (doc 04, F1) y `missing_middle` (F2).
 *
 * `series` es la insignia del formato EPSO: cinco casillas visibles más la
 * incógnita, un solo carril, cinco transiciones. Es la familia con más evidencia
 * observable y, por eso, la de menor riesgo de ambigüedad: una hipótesis espuria
 * tiene que acertar cinco veces seguidas para sobrevivir.
 *
 * `missing_middle` es el MISMO carril con el hueco dentro: `[C1][C2][?][C4][C5]`.
 * Comparten fichero porque comparten todo salvo dónde está el hueco, y separarlas
 * habría duplicado el `build` para esconder esa única diferencia.
 *
 * **Por qué merece ser una familia y no una variante decorativa.** Con el hueco al
 * final, resolver es extrapolar: basta leer de izquierda a derecha y dar un paso
 * más. Con el hueco dentro, el candidato tiene que encajar con lo de antes Y con lo
 * de después a la vez, así que la extrapolación ciega deja de bastar. Sube la
 * dificultad sin subir la complejidad del programa — que es exactamente lo que hace
 * falta para producir ítems difíciles pero limpios (doc 04, F2).
 *
 * **Lo que no hizo falta.** El doc anticipaba que los operadores tendrían que ser
 * invertibles. No lo son ni hace falta que lo sean: el tablero se construye entero
 * hacia adelante desde la semilla y luego se TAPA una casilla, así que nunca hay
 * que despejar nada. La bidireccionalidad no es un requisito de la construcción
 * sino una propiedad del resultado, y se comprueba midiéndola (I56), no
 * presuponiéndola.
 */

import { ok, type Result } from '../../core/result.js';
import type { Scene } from '../../core/scene.js';
import { applyAxis } from '../../rules/apply.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family, FamilyId } from '../types.js';

/**
 * @param visibleCells casillas a la vista; el tablero tiene una más.
 * @param unknownAt índice de la incógnita. Por defecto la última: una serie.
 */
export function makeSeries(visibleCells = 5, unknownAt = visibleCells): Family {
  const cellCount = visibleCells + 1;
  const all = Array.from({ length: cellCount }, (_, i) => i);
  const interior = unknownAt < cellCount - 1;
  const id: FamilyId = interior ? 'missing_middle' : 'series';

  return {
    id,
    label: interior
      ? { es: 'Serie con hueco', en: 'Series with a gap' }
      : { es: 'Serie', en: 'Series' },
    cellCount,
    unknownIndex: unknownAt,
    axes: ['seq'],
    optionCount: 5,
    // Cuatro transiciones frente a las cinco de `series`, pero el hueco interior
    // las constriñe por los dos lados: una lectura rival tiene que cuadrar con el
    // vecino izquierdo y con el derecho. La evidencia efectiva no baja, así que el
    // margen se queda donde está.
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

    prompt: () => (interior
      ? { es: '¿Qué figura falta en la serie?', en: 'Which figure is missing from the series?' }
      : { es: '¿Qué figura continúa la serie?', en: 'Which figure continues the series?' }),
  };
}
