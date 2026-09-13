/**
 * O08 · DISTRIBUTE — el "cuadrado latino" (doc 03.4).
 *
 * Los k valores de un canal aparecen EXACTAMENTE UNA VEZ en cada carril. En una
 * matriz 3x3 con carriles de fila y de columna, eso es literalmente un cuadrado
 * latino, y es el operador más característico de las matrices de Raven.
 *
 * Detalle de diseño que conviene subrayar: NO necesita una interfaz nueva. La
 * propiedad "los valores de este carril son una permutación de V" es una propiedad
 * de la serie de valores del carril, así que encaja en `RuleOperator` tal cual.
 * Un operador que parecía exigir razonamiento matricial resulta ser una regla de
 * serie más, igual que pasó con la analogía y los carriles.
 *
 * La diferencia con `CYCLE` es real y no cosmética: un ciclo fija el ORDEN de los
 * valores; una distribución sólo fija el CONJUNTO. `[a,b,c]` y `[b,c,a]` son el
 * mismo `DISTRIBUTE` y dos `CYCLE` distintos. Por eso cuesta más en MDL: describe
 * menos y, por tanto, deja más lecturas abiertas.
 */

import type { Params, Perturbation, RuleOperator } from '../types.js';
import { channelText, ofSelector, sentence } from '../types.js';
import { localized } from '../../core/i18n.js';

function defined(values: readonly (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null);
}

function list(p: Params, k: string): readonly number[] {
  const v = p[k];
  return Array.isArray(v) ? (v as readonly number[]) : [];
}

export const DISTRIBUTE: RuleOperator = {
  id: 'DISTRIBUTE',
  category: 'attr',
  baseCost: 4,
  kind: 'attr',
  channels: '*',

  // El conjunto de valores sale del propio carril, así que sobre UNO solo la
  // hipótesis no puede ser falsa: cualquier permutación la cumple. Hace falta otro
  // carril que repita el mismo conjunto — que es justo lo que dice `describe`,
  // «una vez en cada fila y en cada columna», y lo que no se estaba exigiendo.
  needsSeveralLanes: true,

  /**
   * Sólo tiene sentido cuando la serie está completa: de un carril entero se lee el
   * conjunto de valores. Con la serie incompleta habría infinitos conjuntos
   * compatibles, así que no se propone nada y otro operador se encargará.
   */
  inferSeries(values) {
    const vs = defined(values);
    if (vs.length < 3) return [];
    if (new Set(vs).size !== vs.length) return [];      // repetidos: no es permutación
    return [{ values: [...vs].sort((a, b) => a - b) }];
  },

  holdsSeries(values, params) {
    const vs = defined(values);
    const allowed = list(params, 'values');
    if (allowed.length === 0) return false;
    if (vs.some((v) => !allowed.includes(v))) return false;
    // Dentro de cada bloque de |V| posiciones, ningún valor puede repetirse.
    for (let start = 0; start < vs.length; start += allowed.length) {
      const block = vs.slice(start, start + allowed.length);
      if (new Set(block).size !== block.length) return false;
    }
    return true;
  },

  /** El valor que falta para completar la permutación. */
  predict(values, params) {
    const vs = defined(values);
    const allowed = list(params, 'values');
    if (allowed.length === 0) return null;

    const block = vs.slice(Math.floor(vs.length / allowed.length) * allowed.length);
    const missing = allowed.filter((v) => !block.includes(v));
    // Sólo es determinista si falta exactamente uno.
    return missing.length === 1 ? (missing[0] as number) : null;
  },

  /**
   * Aplicación ciega para distractores: se lee como si fuese un ciclo. Es
   * precisamente el error que comete quien confunde "aparecen los tres valores"
   * con "los tres valores van en este orden".
   */
  step(_lastValue, index, params) {
    const allowed = list(params, 'values');
    if (allowed.length === 0) return null;
    return allowed[(index + 1) % allowed.length] as number;
  },

  perturb(params) {
    const allowed = list(params, 'values');
    if (allowed.length < 2) return [];
    const out: Perturbation[] = [
      { params: { values: [...allowed.slice(1), allowed[0] as number] }, label: 'PHASE_OFF_BY_ONE' },
      { params: { values: [...allowed].reverse() }, label: 'RULE_INVERTED' },
    ];
    return out;
  },

  cost(params) {
    // Más caro que un ciclo del mismo tamaño: fija el conjunto pero no el orden,
    // así que describe menos y deja más lecturas abiertas.
    return Math.max(4, list(params, 'values').length + 1);
  },

  describe(params, channel, selector) {
    const n = list(params, 'values').length;
    return localized((t, L) => sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} `
      + t(`toma ${n} valores distintos, y cada uno aparece exactamente una vez en cada fila y en cada columna.`,
          `takes ${n} distinct values, and each appears exactly once in every row and every column.`)));
  },
};
