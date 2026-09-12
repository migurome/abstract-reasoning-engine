/**
 * Aplicación de programas de reglas (doc 03.3).
 *
 * Punto clave del diseño: los operadores de atributo NO implementan `apply`.
 * Su aplicación se deriva genéricamente de `predict`, de modo que la aritmética
 * de cada operador existe en UN solo sitio y se usa igual para generar, para
 * verificar y para inferir. Es imposible que esas tres vías diverjan, que es el
 * fallo más difícil de detectar en un motor de este tipo.
 *
 * Orden de aplicación: primero los atributos, después la estructura. Como los
 * canales son disjuntos por invariante (doc 03.3), el resultado no depende del
 * orden dentro de cada grupo.
 */

import { channelSize, getChannel, isItemChannel, sceneCount, setChannel } from '../core/channels.js';
import type { ItemChannel } from '../core/channels.js';
import { fail, ok } from '../core/result.js';
import type { Result } from '../core/result.js';
import type { Item, Scene } from '../core/scene.js';
import { getOperator } from './registry.js';
import { getTernary } from './ternary.js';
import { applyMarker, markerCost, markerHolds } from './marker.js';
import { CELL_FEATURES } from './invariant.js';
import type { Axis, Binding, Ctx, RuleProgram } from './types.js';
import { bindingCost, resolveSelector } from './types.js';

/**
 * Serie de valores de un canal para UN elemento, seguido por identidad a lo largo
 * del historial.
 *
 * Usar `id` aquí es legítimo: es la vía del GENERADOR, que sabe qué objeto es cuál.
 * El solver tiene prohibido este atajo y reconstruye la correspondencia con
 * `matchScenes` (principio P3). La separación es deliberada y está en
 * `solve/tracks.ts`.
 */
function seriesById(
  history: readonly Scene[], id: string, ch: ItemChannel,
): readonly (number | null)[] {
  return history.map((s) => {
    const it = s.items.find((x) => x.id === id);
    return it === undefined ? null : getChannel(it, ch);
  });
}

/** Aplica un binding de atributo, produciendo la celda siguiente. */
function applyAttrBinding(ctx: Ctx, binding: Binding): Result<Scene> {
  const last = ctx.history[ctx.history.length - 1];
  if (last === undefined) return fail('RULE_FAILED', 'historial vacío');
  if (!isItemChannel(binding.channel)) return ok(last);

  const ch = binding.channel;
  const op = getOperator(binding.op);
  const size = channelSize(ch, ctx.layout);
  const selected = new Set(resolveSelector(last, binding.selector));
  if (selected.size === 0) return fail('RULE_FAILED', 'el selector no alcanza ningún elemento');

  const items: Item[] = [];
  for (let i = 0; i < last.items.length; i++) {
    const item = last.items[i] as Item;
    if (!selected.has(i)) { items.push(item); continue; }

    const series = seriesById(ctx.history, item.id, ch);
    if (series[series.length - 1] === null) { items.push(item); continue; }

    const next = op.predict(series, binding.params, size);
    if (next === null) return fail('RULE_FAILED', `${binding.op} desbordó el canal ${ch}`);
    items.push(setChannel(item, ch, next));
  }
  return ok({ ...last, items });
}

/**
 * Aplica un conjunto de bindings a la historia y devuelve la celda siguiente.
 *
 * Se separa de `applyProgram` porque las familias con varios ejes necesitan aplicar
 * sólo los bindings de UN eje: en una matriz, avanzar por la fila aplica las reglas
 * de fila, no las de columna.
 */
export function applyBindings(ctx: Ctx, bindings: readonly Binding[]): Result<Scene> {
  const last = ctx.history[ctx.history.length - 1];
  if (last === undefined) return fail('RULE_FAILED', 'historial vacío');

  let current = last;
  // 1 · Atributos.
  for (const b of bindings) {
    if (getOperator(b.op).kind !== 'attr') continue;
    const r = applyAttrBinding({ ...ctx, history: [...ctx.history.slice(0, -1), current] }, b);
    if (!r.ok) return r;
    current = r.value;
  }
  // 2 · Estructura.
  for (const b of bindings) {
    const op = getOperator(b.op);
    if (op.kind !== 'struct' || op.applyStruct === undefined) continue;
    const r = op.applyStruct({ ...ctx, history: [...ctx.history.slice(0, -1), current] }, b);
    if (!r.ok) return r;
    current = r.value;
  }
  return ok(current);
}

/** Aplica el programa completo (todos los ejes). */
export function applyProgram(ctx: Ctx, program: RuleProgram): Result<Scene> {
  return applyBindings(ctx, program.bindings);
}

/**
 * Aplica sólo las lógicas de un eje concreto.
 *
 * La instrucción de un programa de marcador (O16) se aplica aquí y no en la
 * familia, y ésa es la razón de que añadir esta tercera clase de programa no haya
 * tocado ni una línea de `families/`: `build` sigue llamando a `applyAxis` sin
 * saber qué clase de lógica hay dentro.
 */
export function applyAxis(ctx: Ctx, program: RuleProgram, axis: Axis): Result<Scene> {
  if (program.marker !== undefined && program.marker.axis === axis) {
    const last = ctx.history[ctx.history.length - 1];
    if (last === undefined) return fail('RULE_FAILED', 'historial vacío');
    const next = applyMarker(last, program.marker, ctx.history.length, ctx.layout);
    return next === null
      ? fail('RULE_FAILED', 'la instrucción desbordó el canal que gobierna')
      : ok(next);
  }
  return applyBindings(ctx, program.bindings.filter((b) => b.axis === axis));
}

/**
 * G1 (doc 06.2): ¿explica el programa TODAS las transiciones de TODOS los carriles?
 *
 * Formaliza la advertencia del manual EPSO: una lógica que no explica las cinco
 * casillas y la solución no vale. Con varios ejes, cada lógica se comprueba contra
 * todos los carriles de SU eje: una regla de fila debe cumplirse en las tres filas,
 * no sólo en la que lleva a la incógnita.
 */
export function programExplainsAll(
  program: RuleProgram,
  cells: readonly Scene[],
  lanesOf: (axis: Axis) => readonly (readonly number[])[],
): boolean {
  if (cells.length < 2) return false;

  // Un programa de instrucción tiene UNA lógica y cero bindings: la orden debe
  // cumplirse en todas las transiciones de todos los carriles de su eje.
  if (program.marker !== undefined) {
    const m = program.marker;
    const layout = program.seedScene.layout;
    return lanesOf(m.axis).every((lane) => markerHolds(cells, lane, m, layout));
  }

  for (const b of program.bindings) {
    const op = getOperator(b.op);

    for (const lane of lanesOf(b.axis)) {
      const laneCells = lane.map((i) => cells[i]).filter((c): c is Scene => c !== undefined);
      if (laneCells.length < 2) continue;

      if (b.channel === 'count') {
        const counts = laneCells.map(sceneCount);
        if (!op.holdsSeries(counts, b.params, Math.max(...counts) + 2)) return false;
        continue;
      }
      if (!isItemChannel(b.channel)) continue;

      const ch = b.channel;
      const size = channelSize(ch, program.seedScene.layout);
      const first = laneCells[0] as Scene;
      for (const i of resolveSelector(first, b.selector)) {
        const item = first.items[i] as Item;
        const series = seriesById(laneCells, item.id, ch);
        if (!op.holdsSeries(series, b.params, size)) return false;
      }
    }
  }
  return true;
}

/**
 * Longitud de descripción (MDL) del programa completo (doc 03.3).
 *
 * CUIDADO AL COMPARARLO con `mdlMin` del solver: **no están en la misma escala**, y
 * durante un tiempo la interfaz los mostró uno al lado del otro invitando a
 * hacerlo. El solver cobra TODOS los canales, incluidos los ~8 constantes que
 * forman el fondo; aquí sólo se cobran las reglas que el generador escribió, más
 * la escena semilla. Medido sobre 30 ejercicios por familia, `programCost` daba
 * 7,8 frente a 13,8 del solver en `series`, y 2,3 frente a 13,4 en `setgrid`: la
 * comparación que un lector haría de forma natural salía mal en el 100 % de los
 * casos, y no porque nada fallase.
 *
 * La magnitud comparable es `programRuleCost` contra `mdlActiveMin`: las dos miden
 * las reglas y ninguna el fondo.
 */
export function programCost(program: RuleProgram): number {
  const glyphKinds = new Set(program.seedScene.items.map((i) => i.glyph.kind)).size;
  return programRuleCost(program) + 0.5 * program.seedScene.items.length + 0.25 * glyphKinds;
}

/**
 * Coste de las REGLAS del programa, sin la escena semilla.
 *
 * Es la magnitud homóloga de `mdlActiveMin` (doc 06.2): las dos describen lo que
 * hay que descubrir, ninguna el decorado. Comparar estas dos sí responde a la
 * pregunta que importa — ¿existe una lectura más simple que la que se construyó?
 */
export function programRuleCost(program: RuleProgram): number {
  if (program.ternary !== undefined) return getTernary(program.ternary.op).cost;
  if (program.marker !== undefined) return markerCost(program.marker);
  if (program.invariant !== undefined) {
    // El coste del criterio declarado. Sin esta rama salía 0 —`bindings` está
    // vacío— y `mdlIntendedRules` decía que un intruso no tiene lógica ninguna,
    // que es exactamente el fallo silencioso que ya se coló con los ternarios.
    const f = CELL_FEATURES.find((x) => x.id === program.invariant?.feature);
    return f?.cost ?? 0;
  }
  return program.bindings.reduce((acc, b) => acc + bindingCost(getOperator(b.op), b), 0);
}
