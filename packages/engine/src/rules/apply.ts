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
import type { Binding, Ctx, RuleProgram } from './types.js';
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

/** Aplica el programa completo a la historia y devuelve la celda siguiente. */
export function applyProgram(ctx: Ctx, program: RuleProgram): Result<Scene> {
  const last = ctx.history[ctx.history.length - 1];
  if (last === undefined) return fail('RULE_FAILED', 'historial vacío');

  let current = last;
  // 1 · Atributos.
  for (const b of program.bindings) {
    if (getOperator(b.op).kind !== 'attr') continue;
    const r = applyAttrBinding({ ...ctx, history: [...ctx.history.slice(0, -1), current] }, b);
    if (!r.ok) return r;
    current = r.value;
  }
  // 2 · Estructura.
  for (const b of program.bindings) {
    const op = getOperator(b.op);
    if (op.kind !== 'struct' || op.applyStruct === undefined) continue;
    const r = op.applyStruct({ ...ctx, history: [...ctx.history.slice(0, -1), current] }, b);
    if (!r.ok) return r;
    current = r.value;
  }
  return ok(current);
}

/** Construye `nCells` celdas a partir de la escena semilla del programa. */
export function buildSeries(program: RuleProgram, nCells: number): Result<readonly Scene[]> {
  const cells: Scene[] = [program.seedScene];
  for (let i = 1; i < nCells; i++) {
    const r = applyProgram({ layout: program.seedScene.layout, history: cells }, program);
    if (!r.ok) return r;
    cells.push(r.value);
  }
  return ok(cells);
}

/**
 * G1 (doc 06.2): ¿explica el programa TODAS las transiciones?
 * Formaliza la advertencia del manual EPSO: una lógica que no explica las cinco
 * casillas y la solución no vale.
 */
export function programExplainsAll(program: RuleProgram, cells: readonly Scene[]): boolean {
  if (cells.length < 2) return false;

  for (const b of program.bindings) {
    const op = getOperator(b.op);

    if (b.channel === 'count') {
      const counts = cells.map(sceneCount);
      if (!op.holdsSeries(counts, b.params, Math.max(...counts) + 2)) return false;
      continue;
    }
    if (!isItemChannel(b.channel)) continue;

    const ch = b.channel;
    const size = channelSize(ch, program.seedScene.layout);
    const first = cells[0] as Scene;
    for (const i of resolveSelector(first, b.selector)) {
      const item = first.items[i] as Item;
      const series = seriesById(cells, item.id, ch);
      if (!op.holdsSeries(series, b.params, size)) return false;
    }
  }
  return true;
}

/** Longitud de descripción (MDL) del programa completo (doc 03.3). */
export function programCost(program: RuleProgram): number {
  const bindings = program.bindings.reduce((acc, b) => acc + bindingCost(getOperator(b.op), b), 0);
  const glyphKinds = new Set(program.seedScene.items.map((i) => i.glyph.kind)).size;
  return bindings + 0.5 * program.seedScene.items.length + 0.25 * glyphKinds;
}
