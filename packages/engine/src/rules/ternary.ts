/**
 * Operadores TERNARIOS: conjuntistas (doc 03.4).
 *
 * Por qué tienen interfaz propia y no son unos `RuleOperator` más — la razón por
 * la que quedaron fuera de la fase 6 y merece dejarla escrita:
 *
 * Todo `RuleOperator` es una función de la forma `celda[i+1] = f(celda[i])`: se
 * aplica A LO LARGO de un carril, paso a paso, y su inferencia mira una serie de
 * valores. Un conjuntista no es eso. Es una relación **posicional y ternaria**:
 * las dos primeras casillas del carril son LIBRES y la tercera se DERIVA de ambas.
 *
 *   - No hay «valor siguiente»: `predict(serie)` no significa nada aquí.
 *   - No hay serie por elemento: la relación es sobre el CONJUNTO de posiciones
 *     ocupadas de la celda entera, no sobre el atributo de un elemento seguido.
 *   - La validación es distinta: hay que comprobar una relación entre tres celdas,
 *     no que una serie cumpla una recurrencia.
 *
 * Meterlos a la fuerza en `inferSeries`/`holdsSeries` habría producido un operador
 * que miente sobre su propia semántica. Tienen su interfaz, su vía de construcción
 * y su rama en el solver.
 *
 * QUÉ ES EL CONJUNTO: las posiciones ocupadas de la celda. Todos los elementos de
 * un ejercicio conjuntista son idénticos (mismo glifo, mismos atributos) porque lo
 * único que la lógica manipula es la PRESENCIA. Es exactamente como se ven estos
 * ítems en el material real: una rejilla de puntos donde lo que varía es cuáles
 * están y cuáles no.
 */

import type { Scene } from '../core/scene.js';

export type TernaryOperatorId = 'SET_UNION' | 'SET_INTERSECT' | 'SET_XOR' | 'SET_DIFF';

export interface TernaryOperator {
  readonly id: TernaryOperatorId;
  /**
   * Coste MDL. No son todos iguales y la diferencia es psicológica, no formal:
   * la unión es la lectura que primero se intenta, la intersección la segunda, y
   * el XOR («los que están en una pero no en las dos») exige mantener dos
   * condiciones a la vez. La diferencia además NO es conmutativa, lo que obliga a
   * fijarse en cuál de las dos celdas va primero: es la más cara.
   */
  readonly cost: number;
  combine(a: ReadonlySet<number>, b: ReadonlySet<number>): Set<number>;
  readonly text: string;
}

/** Posiciones ocupadas de una celda. El conjunto sobre el que opera la lógica. */
export function slotsOf(scene: Scene): Set<number> {
  return new Set(scene.items.map((i) => i.slot));
}

export function setsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

const UNION: TernaryOperator = {
  id: 'SET_UNION',
  cost: 4,
  combine: (a, b) => new Set([...a, ...b]),
  text: 'la tercera casilla reúne todas las posiciones de las dos primeras',
};

const INTERSECT: TernaryOperator = {
  id: 'SET_INTERSECT',
  cost: 5,
  combine: (a, b) => new Set([...a].filter((v) => b.has(v))),
  text: 'la tercera casilla conserva sólo las posiciones que aparecen en las dos primeras',
};

const XOR: TernaryOperator = {
  id: 'SET_XOR',
  cost: 6,
  combine: (a, b) => new Set([...[...a].filter((v) => !b.has(v)), ...[...b].filter((v) => !a.has(v))]),
  text: 'la tercera casilla conserva las posiciones que aparecen en una sola de las dos primeras',
};

const DIFF: TernaryOperator = {
  id: 'SET_DIFF',
  cost: 7,
  combine: (a, b) => new Set([...a].filter((v) => !b.has(v))),
  text: 'la tercera casilla conserva las posiciones de la primera que no están en la segunda',
};

const ALL: readonly TernaryOperator[] = [UNION, INTERSECT, XOR, DIFF];

const BY_ID = new Map<TernaryOperatorId, TernaryOperator>(ALL.map((o) => [o.id, o]));

export function getTernary(id: TernaryOperatorId): TernaryOperator {
  const o = BY_ID.get(id);
  if (o === undefined) throw new Error(`Operador ternario desconocido: ${id}`);
  return o;
}

export function ternaryOperators(): readonly TernaryOperator[] {
  return ALL;
}

/**
 * ¿Satisface este trío la relación? El carril tiene que ser exactamente de tres:
 * la relación es posicional, y sobre cuatro celdas no está definida.
 */
export function ternaryHolds(
  op: TernaryOperator, a: Scene, b: Scene, c: Scene,
): boolean {
  return setsEqual(op.combine(slotsOf(a), slotsOf(b)), slotsOf(c));
}
