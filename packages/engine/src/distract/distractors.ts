/**
 * Generación de distractores (doc 07).
 *
 * Principio: un distractor NO es "una figura distinta de la solución", es el
 * resultado de EJECUTAR CORRECTAMENTE UN PROGRAMA EQUIVOCADO. De ahí salen de
 * golpe todas las propiedades que se quieren: plausibilidad, etiqueta de error
 * exacta, valor diagnóstico y falsedad demostrable.
 */

import { canonicalKey } from '../core/canonical.js';
import { channelSize, getChannel, isItemChannel, sceneCount, setChannel, type ItemChannel } from '../core/channels.js';
import { sceneDistance } from '../core/matching.js';
import type { Rng } from '../core/rng.js';
import type { Item, Scene } from '../core/scene.js';
import { getOperator } from '../rules/registry.js';
import { resolveSelector, type Binding, type ErrorLabel } from '../rules/types.js';
import type { RuleProgram } from '../rules/types.js';

export interface Candidate {
  readonly scene: Scene;
  readonly label: ErrorLabel;
  /** Índice del binding mal aplicado; -1 si la mutación no es de regla. */
  readonly bindingIndex: number;
  readonly plausibility: number;
  readonly distance: number;
}

/** Plausibilidad relativa de cada tipo de error (doc 07.2). */
const PLAUSIBILITY: Record<ErrorLabel, number> = {
  RULE_OMITTED: 5, RULE_INVERTED: 5, PHASE_OFF_BY_ONE: 5, ACCEL_AS_LINEAR: 5,
  RULE_MAGNITUDE: 4, LAST_CELL_REPEATED: 4, WRONG_SELECTOR: 4, WRONG_AXIS: 4,
  CHANNEL_SWAPPED: 3, CELL_COPIED: 3, LOCAL_PERTURBATION: 1,
};

/**
 * Aplica un binding de forma CIEGA a la última celda: coge la última casilla y le
 * aplica la regla tal cual, sin exigir que el pasado la cumpla. Es exactamente lo
 * que hace quien ha leído mal la lógica.
 */
function stepBinding(last: Scene, binding: Binding, index: number): Scene | null {
  const op = getOperator(binding.op);

  if (binding.channel === 'count') {
    const target = op.step(sceneCount(last), index, binding.params, 16);
    if (target === null) return null;
    const delta = target - sceneCount(last);
    if (delta === 0) return last;
    const r = op.applyStruct?.({ layout: last.layout, history: [last] }, {
      ...binding, params: { ...binding.params, delta },
    });
    return r !== undefined && r.ok ? r.value : null;
  }

  if (!isItemChannel(binding.channel)) return null;
  const ch: ItemChannel = binding.channel;
  const size = channelSize(ch, last.layout);
  const selected = new Set(resolveSelector(last, binding.selector));

  const items: Item[] = [];
  for (let i = 0; i < last.items.length; i++) {
    const item = last.items[i] as Item;
    if (!selected.has(i)) { items.push(item); continue; }
    const current = getChannel(item, ch);
    if (current === null) { items.push(item); continue; }
    const next = op.step(current, index, binding.params, size);
    if (next === null) return null;
    items.push(setChannel(item, ch, next));
  }
  // Dos elementos en el mismo slot se taparían: la escena deja de ser legible.
  if (new Set(items.map((i) => i.slot)).size !== items.length) return null;
  return { ...last, items };
}

/**
 * Aplica el programa completo a la última celda saltándose un binding
 * (mutación M1: "detecté una lógica pero no la otra").
 */
function applyProgramBlind(
  last: Scene, program: RuleProgram, index: number,
  override?: { at: number; binding: Binding | null },
): Scene | null {
  let current = last;
  for (let i = 0; i < program.bindings.length; i++) {
    let b = program.bindings[i] as Binding;
    if (override !== undefined && override.at === i) {
      if (override.binding === null) continue;   // omitida
      b = override.binding;
    }
    if (getOperator(b.op).kind === 'struct') continue;
    const next = stepBinding(current, b, index);
    if (next === null) return null;
    current = next;
  }
  for (let i = 0; i < program.bindings.length; i++) {
    let b = program.bindings[i] as Binding;
    if (override !== undefined && override.at === i) {
      if (override.binding === null) continue;
      b = override.binding;
    }
    if (getOperator(b.op).kind !== 'struct') continue;
    const next = stepBinding(current, b, index);
    if (next === null) return null;
    current = next;
  }
  return current;
}

/** Todos los candidatos a distractor derivados del programa. */
export function generateCandidates(
  cells: readonly Scene[], program: RuleProgram, key: Scene, rng: Rng,
): readonly Candidate[] {
  const last = cells[cells.length - 1] as Scene;
  const index = cells.length - 1;
  const keyKey = canonicalKey(key);
  const out: Candidate[] = [];

  const push = (scene: Scene | null, label: ErrorLabel, bindingIndex: number): void => {
    if (scene === null) return;
    if (canonicalKey(scene) === keyKey) return;      // sería doble solución
    out.push({
      scene, label, bindingIndex,
      plausibility: PLAUSIBILITY[label],
      distance: sceneDistance(key, scene),
    });
  };

  // M1 · Omisión: aplicar todas las reglas menos una.
  if (program.bindings.length > 1) {
    for (let i = 0; i < program.bindings.length; i++) {
      push(applyProgramBlind(last, program, index, { at: i, binding: null }), 'RULE_OMITTED', i);
    }
  }

  // M2-M4, M9 · Mutaciones de parámetros, provistas por cada operador.
  for (let i = 0; i < program.bindings.length; i++) {
    const b = program.bindings[i] as Binding;
    const op = getOperator(b.op);
    const size = b.channel === 'count' ? 16 : channelSize(b.channel as ItemChannel, last.layout);
    for (const p of op.perturb(b.params, rng, size)) {
      push(
        applyProgramBlind(last, program, index, { at: i, binding: { ...b, params: p.params } }),
        p.label, i,
      );
    }
  }

  // M5 · Inercia: repetir la última casilla tal cual.
  push(last, 'LAST_CELL_REPEATED', -1);

  // M10 · Copiar otra casilla del tablero.
  for (let t = 0; t + 1 < cells.length; t++) push(cells[t] as Scene, 'CELL_COPIED', -1);

  // M11 · Perturbación local de la clave (último recurso, poco plausible).
  for (const ch of ['size', 'tone', 'fill', 'slot'] as const) {
    const size = channelSize(ch, key.layout);
    const idx = rng.int(Math.max(1, key.items.length));
    const item = key.items[idx];
    if (item === undefined) continue;
    const cur = getChannel(item, ch);
    if (cur === null) continue;
    const delta = rng.chance() ? 1 : -1;
    const next = ((cur + delta) % size + size) % size;
    const items = key.items.map((it, i) => (i === idx ? setChannel(it, ch, next) : it));
    if (new Set(items.map((i) => i.slot)).size !== items.length) continue;
    push({ ...key, items }, 'LOCAL_PERTURBATION', -1);
  }

  // Deduplicar por clave canónica, conservando el más plausible.
  const byKey = new Map<string, Candidate>();
  for (const c of out) {
    const k = canonicalKey(c.scene);
    const prev = byKey.get(k);
    if (prev === undefined || c.plausibility > prev.plausibility) byKey.set(k, c);
  }
  return [...byKey.values()];
}
