/**
 * Registro de familias. Añadir una familia es añadir una entrada aquí: el
 * generador, el solver, los distractores y el evaluador de calidad la recogen
 * automáticamente porque todos trabajan contra `Family` y sus carriles, nunca
 * contra "series" o "matriz".
 */

import type { Family, FamilyId } from './types.js';
import { makeSeries } from './defs/series.js';
import { makeGrid } from './defs/grid.js';
import { makeAnalogy } from './defs/analogy.js';
import { makeSetGrid } from './defs/setgrid.js';
import { makeCountGrid } from './defs/countgrid.js';
import { makeOddOneOut } from './defs/oddoneout.js';

const ALL: readonly Family[] = [
  makeSeries(5),
  // `[C1][C2][?][C4][C5]`: cuatro visibles y el hueco en el centro (doc 04, F2).
  makeSeries(4, 2),
  makeGrid(2, 2),
  makeGrid(3, 3),
  makeAnalogy(),
  makeSetGrid(),
  makeCountGrid(),
  makeOddOneOut(),
];

const BY_ID = new Map<FamilyId, Family>(ALL.map((f) => [f.id, f]));

export function getFamily(id: FamilyId): Family {
  const f = BY_ID.get(id);
  if (f === undefined) throw new Error(`Familia desconocida: ${id}`);
  return f;
}

export function allFamilies(): readonly Family[] {
  return ALL;
}

export { makeSeries, makeGrid, makeAnalogy, makeSetGrid, makeCountGrid, makeOddOneOut };
