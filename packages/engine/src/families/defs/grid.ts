/**
 * Familia `grid` — matrices r x c (doc 04, F3). Cubre 2x2 y 3x3 con el mismo código.
 *
 * CONSTRUCCIÓN: `celda(r,c) = reglasFila^c ( reglasColumna^r ( semilla ) )`.
 *
 * Que esto sea correcto depende de la invariante de independencia de canales
 * (doc 03.3): como las reglas de fila y las de columna escriben en canales
 * distintos, conmutan, y da igual recorrer primero la fila o la columna. Sin esa
 * invariante habría que fijar un orden arbitrario y la matriz dejaría de tener una
 * lectura única.
 *
 * Nota sobre 2x2: con sólo dos transiciones por eje es una familia *frágil*, no
 * fácil. Su margen MDL es mayor precisamente por eso: hace falta un criterio más
 * estricto para descartar lecturas rivales cuando hay poca evidencia.
 */

import { ok, fail, type Result } from '../../core/result.js';
import type { Scene } from '../../core/scene.js';
import { applyAxis } from '../../rules/apply.js';
import type { RuleProgram } from '../../rules/types.js';
import type { Family, FamilyId } from '../types.js';

export function makeGrid(rows: number, cols: number): Family {
  const cellCount = rows * cols;
  const id: FamilyId = rows === 2 && cols === 2 ? 'grid2x2' : 'grid3x3';

  const rowLanes = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => r * cols + c),
  );
  const colLanes = Array.from({ length: cols }, (_, c) =>
    Array.from({ length: rows }, (_, r) => r * cols + c),
  );

  return {
    id,
    label: { es: `Matriz ${rows}×${cols}`, en: `${rows}×${cols} matrix` },
    cellCount,
    unknownIndex: cellCount - 1,
    axes: ['row', 'col'],
    optionCount: 5,
    // Menos transiciones observables por eje -> margen mayor (doc 06.3).
    epsilon: rows === 2 ? 5 : 3,

    lanes(axis) {
      if (axis === 'row') return rowLanes;
      if (axis === 'col') return colLanes;
      return [];
    },

    build(program: RuleProgram): Result<readonly Scene[]> {
      const layout = program.seedScene.layout;
      const cells = new Array<Scene | undefined>(cellCount).fill(undefined);
      cells[0] = program.seedScene;

      // 1 · Primera columna: se baja aplicando las reglas de columna.
      const colHistory: Scene[] = [program.seedScene];
      for (let r = 1; r < rows; r++) {
        const step = applyAxis({ layout, history: colHistory }, program, 'col');
        if (!step.ok) return step;
        colHistory.push(step.value);
        cells[r * cols] = step.value;
      }

      // 2 · Cada fila: se avanza aplicando las reglas de fila desde su primera celda.
      for (let r = 0; r < rows; r++) {
        const start = cells[r * cols];
        if (start === undefined) return fail('RULE_FAILED', 'celda inicial de fila ausente');
        const rowHistory: Scene[] = [start];
        for (let c = 1; c < cols; c++) {
          const step = applyAxis({ layout, history: rowHistory }, program, 'row');
          if (!step.ok) return step;
          rowHistory.push(step.value);
          cells[r * cols + c] = step.value;
        }
      }

      if (cells.some((c) => c === undefined)) return fail('RULE_FAILED', 'matriz incompleta');
      return ok(cells as Scene[]);
    },

    visualRows: () => rowLanes,

    prompt: () => ({ es: '¿Qué figura completa la matriz?', en: 'Which figure completes the matrix?' }),
  };
}
