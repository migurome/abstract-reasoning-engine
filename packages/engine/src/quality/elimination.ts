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
 *     -> si no, esa lógica es DECORATIVA: se puede resolver el ejercicio sin
 *        descubrirla, así que infla la dificultad aparente sin aportar nada.
 *
 * El segundo requisito es el que casi ningún generador comprueba, y es el que
 * hace que el ejercicio se pueda resolver por razonamiento parcial en vez de
 * ser un todo-o-nada.
 */

import { channelSize, getChannel, isItemChannel, sceneCount, type ItemChannel } from '../core/channels.js';
import { getOperator } from '../rules/registry.js';
import type { Binding, RuleProgram } from '../rules/types.js';
import type { Item, Scene } from '../core/scene.js';
import { resolveSelector } from '../rules/types.js';

/** Multiconjunto ordenado de valores de un canal: comparable sin identificadores. */
function projection(scene: Scene, ch: ItemChannel): string {
  const vals: number[] = [];
  for (const it of scene.items) {
    const v = getChannel(it, ch);
    if (v !== null) vals.push(v);
  }
  return vals.sort((a, b) => a - b).join(',');
}

/** Valor que la lógica `b` exige en la celda siguiente. */
function expectedProjection(last: Scene, b: Binding, index: number): string | null {
  const op = getOperator(b.op);

  if (b.channel === 'count') {
    const next = op.step(sceneCount(last), index, b.params, 16);
    return next === null ? null : String(next);
  }
  if (!isItemChannel(b.channel)) return null;

  const ch = b.channel;
  const size = channelSize(ch, last.layout);
  const selected = new Set(resolveSelector(last, b.selector));
  const vals: number[] = [];

  for (let i = 0; i < last.items.length; i++) {
    const item = last.items[i] as Item;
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
export function satisfiesBinding(cells: readonly Scene[], option: Scene, b: Binding): boolean {
  const last = cells[cells.length - 1] as Scene;
  const expected = expectedProjection(last, b, cells.length - 1);
  if (expected === null) return false;

  if (b.channel === 'count') return String(sceneCount(option)) === expected;
  if (!isItemChannel(b.channel)) return false;
  return projection(option, b.channel) === expected;
}

export interface EliminationMatrix {
  /** `rows[i][j]` = la lógica j descarta la opción i. */
  readonly rows: readonly (readonly boolean[])[];
  /** Opciones que satisfacen TODAS las lógicas (deberían ser sólo la clave). */
  readonly fullySatisfying: readonly number[];
  /** Lógicas que no descartan ninguna opción: decorativas. */
  readonly decorativeBindings: readonly number[];
}

export function buildElimination(
  cells: readonly Scene[], options: readonly Scene[], program: RuleProgram,
): EliminationMatrix {
  const rows = options.map((o) => program.bindings.map((b) => !satisfiesBinding(cells, o, b)));

  const fullySatisfying = rows.flatMap((r, i) => (r.every((x) => !x) ? [i] : []));

  const decorativeBindings = program.bindings.flatMap((_, j) =>
    rows.every((r) => r[j] !== true) ? [j] : [],
  );

  return { rows, fullySatisfying, decorativeBindings };
}
