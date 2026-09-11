/**
 * Matriz de eliminación (doc 06.2, puerta G3).
 *
 * `E[i][j] = true` si la lógica `j` descarta la opción `i`.
 *
 * Traduce a código una mecánica descrita literalmente en el material EPSO:
 * «al identificar correctamente una lógica, al menos una de las soluciones
 * potenciales se va». De ahí salen dos requisitos formales:
 *
 *   · toda fila de distractor debe tener al menos un `true`
 *     -> si no, ese distractor satisface TODAS las lógicas: doble solución;
 *   · toda columna debe tener al menos un `true`
 *     -> si no, esa lógica es DECORATIVA: se puede resolver el ítem sin descubrirla,
 *        así que infla la dificultad aparente sin aportar nada.
 *
 * El segundo requisito es el que casi ningún generador comprueba, y es el que hace
 * que el ejercicio se pueda resolver por razonamiento parcial en vez de ser un
 * todo-o-nada.
 *
 * En familias con varios ejes cada lógica se comprueba contra SU eje: en una matriz,
 * una regla de fila predice a partir de la celda de la izquierda y una de columna a
 * partir de la de arriba.
 */

import { COUNT_SIZE, channelSize, getChannel, isItemChannel, sceneCount, type ItemChannel } from '../core/channels.js';
import { getOperator } from '../rules/registry.js';
import type { Binding, RuleProgram, TernaryBinding } from '../rules/types.js';
import { getTernary, setsEqual, slotsOf } from '../rules/ternary.js';
import { resolveSelector } from '../rules/types.js';
import type { Item, Scene } from '../core/scene.js';
import type { Family } from '../families/types.js';
import { laneToUnknown } from '../families/types.js';

/** Multiconjunto ordenado de valores de un canal: comparable sin identificadores. */
function projection(scene: Scene, ch: ItemChannel): string {
  const vals: number[] = [];
  for (const it of scene.items) {
    const v = getChannel(it, ch);
    if (v !== null) vals.push(v);
  }
  return vals.sort((a, b) => a - b).join(',');
}

/** Celda desde la que predice la lógica `b`, y su posición en el carril. */
export function predecessorFor(
  cells: readonly Scene[], family: Family, b: Binding,
): { source: Scene; index: number } | null {
  const lane = laneToUnknown(family, b.axis);
  if (lane === null || lane.length < 2) return null;
  const prevIdx = lane[lane.length - 2] as number;
  const source = cells[prevIdx];
  return source === undefined ? null : { source, index: lane.length - 2 };
}

/** Valor que la lógica `b` exige en la celda incógnita. */
function expectedProjection(source: Scene, b: Binding, index: number): string | null {
  const op = getOperator(b.op);

  if (b.channel === 'count') {
    const next = op.step(sceneCount(source), index, b.params, COUNT_SIZE);
    return next === null ? null : String(next);
  }
  if (!isItemChannel(b.channel)) return null;

  const ch = b.channel;
  const size = channelSize(ch, source.layout);
  const selected = new Set(resolveSelector(source, b.selector));
  const vals: number[] = [];

  for (let i = 0; i < source.items.length; i++) {
    const item = source.items[i] as Item;
    const cur = getChannel(item, ch);
    if (cur === null) continue;
    if (!selected.has(i)) { vals.push(cur); continue; }
    const next = op.step(cur, index, b.params, size);
    if (next === null) return null;
    vals.push(next);
  }
  return vals.sort((a, b2) => a - b2).join(',');
}

/** ¿Satisface la opción la lógica `b`? */
export function satisfiesBinding(
  cells: readonly Scene[], family: Family, option: Scene, b: Binding,
): boolean {
  const pred = predecessorFor(cells, family, b);
  if (pred === null) return false;

  const expected = expectedProjection(pred.source, b, pred.index);
  if (expected === null) return false;

  if (b.channel === 'count') return String(sceneCount(option)) === expected;
  if (!isItemChannel(b.channel)) return false;
  return projection(option, b.channel) === expected;
}

export interface EliminationMatrix {
  /** `rows[i][j]` = la lógica j descarta la opción i. */
  readonly rows: readonly (readonly boolean[])[];
  /** Opciones que satisfacen TODAS las lógicas (debería ser sólo la clave). */
  readonly fullySatisfying: readonly number[];
  /** Lógicas que no descartan ninguna opción: decorativas. */
  readonly decorativeBindings: readonly number[];
}

/**
 * ¿Satisface la opción la relación conjuntista?
 *
 * Se comprueba sobre el carril que lleva a la incógnita: las dos primeras celdas
 * son visibles y la opción ocupa la tercera.
 */
export function satisfiesTernary(
  cells: readonly Scene[], family: Family, option: Scene, t: TernaryBinding,
): boolean {
  const lane = laneToUnknown(family, t.axis);
  if (lane === null || lane.length !== 3) return false;
  const a = cells[lane[0] as number];
  const b = cells[lane[1] as number];
  if (a === undefined || b === undefined) return false;
  return setsEqual(getTernary(t.op).combine(slotsOf(a), slotsOf(b)), slotsOf(option));
}

export function buildElimination(
  cells: readonly Scene[], family: Family, options: readonly Scene[], program: RuleProgram,
): EliminationMatrix {
  // Un programa conjuntista tiene UNA lógica, y la columna de la matriz es ella.
  // El requisito de no-decoración sigue aplicándose igual: si no descarta a nadie,
  // el ítem se resuelve sin entenderla.
  if (program.ternary !== undefined) {
    const t = program.ternary;
    const trows = options.map((o) => [!satisfiesTernary(cells, family, o, t)]);
    return {
      rows: trows,
      fullySatisfying: trows.flatMap((r, i) => (r[0] === false ? [i] : [])),
      decorativeBindings: trows.every((r) => r[0] !== true) ? [0] : [],
    };
  }

  const rows = options.map((o) => program.bindings.map((b) => !satisfiesBinding(cells, family, o, b)));

  const fullySatisfying = rows.flatMap((r, i) => (r.every((x) => !x) ? [i] : []));

  const decorativeBindings = program.bindings.flatMap((_, j) =>
    rows.every((r) => r[j] !== true) ? [j] : [],
  );

  return { rows, fullySatisfying, decorativeBindings };
}
