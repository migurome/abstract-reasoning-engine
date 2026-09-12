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
import { getTernary, ternaryHolds } from '../rules/ternary.js';
import { applyMarker, subjectsOf, type MarkerBinding } from '../rules/marker.js';
import { readIntruders } from '../rules/invariant.js';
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

/**
 * Celda VECINA de la incógnita en el carril de la lógica `b`, y su posición.
 *
 * `side` dice de qué lado. `'before'` es la celda desde la que la lógica predice:
 * la que usa todo el motor. `'after'` sólo existe cuando el hueco es interior, y
 * sólo la usa la fabricación de distractores: es la celda que mira quien resuelve
 * un `missing_middle` desde el lado equivocado (doc 07.2, M17).
 *
 * `index` es la posición de la celda EN SU CARRIL, no en el tablero. La necesitan
 * los operadores cuyo paso depende del índice —`ACCEL_PROG` avanza `delta0 +
 * accel·i`—, y con un hueco interior deja de coincidir con `longitud − 2`.
 */
export function neighbourFor(
  cells: readonly Scene[], family: Family, b: Binding, side: 'before' | 'after',
): { source: Scene; index: number } | null {
  const found = laneToUnknown(family, b.axis);
  if (found === null) return null;
  const index = side === 'before' ? found.at - 1 : found.at + 1;
  if (index < 0 || index >= found.lane.length) return null;
  const source = cells[found.lane[index] as number];
  return source === undefined ? null : { source, index };
}

/** Celda desde la que predice la lógica `b`: la anterior a la incógnita. */
export function predecessorFor(
  cells: readonly Scene[], family: Family, b: Binding,
): { source: Scene; index: number } | null {
  return neighbourFor(cells, family, b, 'before');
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
  const found = laneToUnknown(family, t.axis);
  // La relación es posicional: los dos operandos son las celdas 0 y 1 del carril y
  // la consecuencia la 2. Con la incógnita en otra posición no está definida.
  if (found === null || found.lane.length !== 3 || found.at !== 2) return false;
  const a = cells[found.lane[0] as number];
  const b = cells[found.lane[1] as number];
  if (a === undefined || b === undefined) return false;
  return ternaryHolds(getTernary(t.op), a, b, option);
}

/**
 * ¿Obedece la opción a la instrucción de la casilla anterior? (O16)
 *
 * La orden que manda es la de la casilla ANTERIOR a la incógnita, no la que la
 * opción lleva dentro: una respuesta no se certifica a sí misma. El marcador de la
 * opción es enunciado, no respuesta, y por eso todas las opciones llevan el mismo.
 */
export function satisfiesMarker(
  cells: readonly Scene[], family: Family, option: Scene, m: MarkerBinding,
): boolean {
  const found = laneToUnknown(family, m.axis);
  if (found === null || found.at < 1) return false;
  const from = cells[found.lane[found.at - 1] as number];
  if (from === undefined) return false;

  const esperado = applyMarker(from, m, found.at, (cells[0] as Scene).layout);
  if (esperado === null) return false;

  // Se comparan sólo los SUJETOS: el estado del marcador en la casilla incógnita
  // es dato del enunciado y es idéntico en todas las opciones, así que incluirlo
  // no distinguiría nada y sí podría enmascarar una diferencia real.
  const proj = (sc: Scene): string => {
    const vals: number[] = [];
    for (const it of subjectsOf(sc, m)) {
      const v = getChannel(it, m.target);
      if (v !== null) vals.push(v);
    }
    return vals.sort((a, b) => a - b).join(',');
  };
  return proj(esperado) === proj(option);
}

export function buildElimination(
  cells: readonly Scene[], family: Family, options: readonly Scene[], program: RuleProgram,
): EliminationMatrix {
  // Un programa de INVARIANTE también tiene una sola lógica: el criterio que
  // separa al intruso. La columna dice, para cada opción, si el criterio DECLARADO
  // la descarta — es decir, si la opción lo cumple. Se usa el criterio del ADN y
  // no el más barato que se encuentre, porque esta matriz es la que comprueba que
  // el tablero construido dice lo que el programa afirma.
  if (program.invariant !== undefined) {
    const inv = program.invariant;
    const lectura = readIntruders(options).find((l) => l.feature === inv.feature);
    const irows = options.map((_, i) => [lectura === undefined || lectura.index !== i]);
    return {
      rows: irows,
      fullySatisfying: irows.flatMap((r, i) => (r[0] === false ? [i] : [])),
      decorativeBindings: irows.every((r) => r[0] !== true) ? [0] : [],
    };
  }

  // Un programa de instrucción tiene UNA lógica, igual que uno ternario, y el
  // requisito de no-decoración se le aplica igual: si la orden no descarta a nadie,
  // el ítem se resuelve sin leerla.
  if (program.marker !== undefined) {
    const m = program.marker;
    const mrows = options.map((o) => [!satisfiesMarker(cells, family, o, m)]);
    return {
      rows: mrows,
      fullySatisfying: mrows.flatMap((r, i) => (r[0] === false ? [i] : [])),
      decorativeBindings: mrows.every((r) => r[0] !== true) ? [0] : [],
    };
  }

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
