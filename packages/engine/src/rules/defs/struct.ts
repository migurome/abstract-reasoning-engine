/**
 * Operador estructural: COUNT_DELTA (doc 03.4, O12).
 *
 * Cubre la lógica "suma o resta de elementos", una de las más frecuentes del
 * material EPSO.
 *
 * Detalle de diseño que merece atención: la ARITMÉTICA de este operador es
 * exactamente la de PROGRESSION aplicada al canal `count`. En vez de duplicarla,
 * se delega. Lo único propio de COUNT_DELTA es MATERIALIZAR un conteo en una
 * escena concreta (qué elemento añadir y en qué hueco), que es una decisión
 * geométrica, no aritmética.
 *
 * Esa separación evita el fallo clásico de que inferir y aplicar diverjan.
 */

import { ok, fail } from '../../core/result.js';
import { sceneCount } from '../../core/channels.js';
import { makeItem, occupiedSlots, slotCount } from '../../core/scene.js';
import type { Item, Scene } from '../../core/scene.js';
import type { Binding, Ctx, Params, RuleOperator } from '../types.js';
import { selectorText, sentence } from '../types.js';
import { localized } from '../../core/i18n.js';
import { PROGRESSION } from './arith.js';

/** Huecos libres del layout, en orden determinista. */
function freeSlots(scene: Scene): number[] {
  const used = occupiedSlots(scene);
  const out: number[] = [];
  for (let s = 0; s < slotCount(scene.layout); s++) if (!used.has(s)) out.push(s);
  return out;
}

/**
 * Elemento plantilla para los que se añaden: se clona el que ocupa el slot menor.
 * Determinista y visualmente coherente (el elemento nuevo pertenece a la familia
 * de los que ya están, en lugar de aparecer como un cuerpo extraño).
 */
function template(scene: Scene): Item | null {
  const sorted = [...scene.items].sort((a, b) => a.slot - b.slot);
  return sorted[0] ?? null;
}

export const COUNT_DELTA: RuleOperator = {
  id: 'COUNT_DELTA',
  category: 'struct',
  baseCost: 3,
  kind: 'struct',
  channels: ['count'],

  applyStruct(ctx: Ctx, binding: Binding) {
    const last = ctx.history[ctx.history.length - 1];
    if (last === undefined) return fail('RULE_FAILED', 'historial vacío');

    const delta = typeof binding.params['delta'] === 'number' ? binding.params['delta'] : 0;
    if (delta === 0) return ok(last);

    if (delta > 0) {
      const free = freeSlots(last);
      if (free.length < delta) return fail('RULE_FAILED', 'no hay huecos libres para añadir');
      const tpl = template(last);
      if (tpl === null) return fail('RULE_FAILED', 'no hay elemento plantilla');
      const added: Item[] = [];
      for (let k = 0; k < delta; k++) {
        added.push(makeItem(`gen-${ctx.history.length}-${k}`, tpl.glyph, free[k] as number, tpl.attrs));
      }
      return ok({ ...last, items: [...last.items, ...added] });
    }

    // delta < 0: se eliminan los de slot mayor, de forma determinista.
    const n = -delta;
    if (last.items.length - n < 1) return fail('RULE_FAILED', 'la celda se quedaría vacía');
    const sorted = [...last.items].sort((a, b) => b.slot - a.slot);
    const doomed = new Set(sorted.slice(0, n).map((i) => i.id));
    return ok({ ...last, items: last.items.filter((i) => !doomed.has(i.id)) });
  },

  // La aritmética se delega íntegramente en PROGRESSION sobre la serie de conteos.
  inferSeries(values, size) { return PROGRESSION.inferSeries(values, size); },
  holdsSeries(values, params, size) { return PROGRESSION.holdsSeries(values, params, size); },
  predict(values, params, size) { return PROGRESSION.predict(values, params, size); },
  step(lastValue, index, params, size) { return PROGRESSION.step(lastValue, index, params, size); },
  perturb(params, rng, size) { return PROGRESSION.perturb(params, rng, size); },

  cost(params: Params) { return 1 + PROGRESSION.cost(params); },

  describe(params, _channel, selector) {
    const d = typeof params['delta'] === 'number' ? params['delta'] : 0;
    const n = Math.abs(d);
    return localized((t, L) => {
      const verb = t(`${d > 0 ? 'aparece' : 'desaparece'}${n > 1 ? 'n' : ''}`,
                     d > 0 ? (n > 1 ? 'appear' : 'appears') : (n > 1 ? 'disappear' : 'disappears'));
      const noun = t(`elemento${n > 1 ? 's' : ''}`, `element${n > 1 ? 's' : ''}`);
      return sentence(L === 'es'
        ? `en cada casilla ${verb} ${n} ${noun} (${selectorText(selector, L)}).`
        : `in each cell ${n} ${noun} ${verb} (${selectorText(selector, L)}).`);
    });
  },
};
