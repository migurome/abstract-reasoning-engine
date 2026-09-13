/**
 * Operadores aritméticos y de periodicidad (doc 03.4, O01-O05).
 *
 * Todos operan sobre SERIES DE ENTEROS sin saber si esos enteros son tamaños,
 * tonos o sectores: es la factorización operador/canal del doc 03.1.
 */

import { applyBoundary, type Boundary } from '../../core/lattices.js';
import type { Rng } from '../../core/rng.js';
import type { Params, Perturbation, RuleOperator, Selector } from '../types.js';
import { agree, channelText, ofSelector, selectorText, sentence } from '../types.js';
import { localized } from '../../core/i18n.js';
import type { Channel } from '../../core/channels.js';

/** Valores no nulos de la serie, en orden. */
function defined(values: readonly (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null);
}

function num(p: Params, k: string, d = 0): number {
  const v = p[k];
  return typeof v === 'number' ? v : d;
}

function list(p: Params, k: string): readonly number[] {
  const v = p[k];
  return Array.isArray(v) ? (v as readonly number[]) : [];
}

function boundaryOf(p: Params): Boundary {
  const v = p['boundary'];
  return v === 'clamp' || v === 'wrap' || v === 'fail' ? v : 'fail';
}

/** Diferencia cíclica mínima o exacta según la semántica de borde. */
function step(from: number, to: number, size: number, boundary: Boundary): number | null {
  if (boundary === 'wrap') {
    return ((to - from) % size + size) % size;
  }
  return to - from;
}

// ─── O01 · CONST ────────────────────────────────────────────────────────────

export const CONST: RuleOperator = {
  id: 'CONST',
  category: 'const',
  baseCost: 1,
  kind: 'attr',
  channels: '*',

  inferSeries(values) {
    const vs = defined(values);
    if (vs.length < 2) return [];
    return vs.every((v) => v === vs[0]) ? [{}] : [];
  },

  holdsSeries(values) {
    const vs = defined(values);
    return vs.length < 2 || vs.every((v) => v === vs[0]);
  },

  predict(values) {
    const vs = defined(values);
    if (vs.length === 0) return null;
    if (!vs.every((v) => v === vs[0])) return null;   // guarda de coherencia (I14)
    return vs[vs.length - 1] as number;
  },

  step(lastValue) { return lastValue; },

  perturb() {
    // Una constante no admite mutaciones interesantes: alterarla produce un
    // distractor arbitrario, que se genera aparte como LOCAL_PERTURBATION.
    return [];
  },

  cost() { return 1; },

  describe(_p, channel, selector) {
    return localized((t, L) =>
      sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} ${t('no cambia', 'does not change')}.`));
  },
};

// ─── O04 · PROGRESSION ──────────────────────────────────────────────────────
// Cubre SIZE_PROG, SIDES_PROG, STROKE_PROG, FILL_PROG, ROT_* y ORBIT_*:
// una rotación es una progresión sobre `rot` con borde cíclico, y una órbita es
// una progresión sobre `slot`. Unificarlas no es una simplificación: es reconocer
// que son la misma operación (doc 03.6).

export const PROGRESSION: RuleOperator = {
  id: 'PROGRESSION',
  category: 'arith',
  baseCost: 2,
  kind: 'attr',
  channels: '*',

  /**
   * Devuelve TODAS las semánticas de borde consistentes, no sólo la primera.
   *
   * Importa más de lo que parece: la serie 0,1,2,3,4 en un retículo de 5 valores
   * es genuinamente ambigua -- con reentrada cíclica el siguiente valor es 0, con
   * saturación es 4. Devolver sólo una lectura ocultaría la ambigüedad y
   * publicaría un ejercicio injusto. Que las dos hipótesis salgan a la luz es
   * precisamente lo que permite a la puerta G5 rechazarlo (doc 06.2).
   *
   * Cuando la serie no toca ningún borde, ambas lecturas predicen lo mismo y se
   * colapsan solas al comparar predicciones, sin coste alguno.
   */
  inferSeries(values, size) {
    const vs = defined(values);
    if (vs.length < 2) return [];
    const out: Params[] = [];

    for (const boundary of ['wrap', 'clamp'] as const) {
      const d0 = step(vs[0] as number, vs[1] as number, size, boundary);
      if (d0 === null || d0 === 0) continue;
      // En un canal cíclico, +d y -(size-d) describen la misma serie: se toma el
      // desplazamiento de menor magnitud, que es la lectura humana natural.
      const delta = boundary === 'wrap' && d0 > size / 2 ? d0 - size : d0;
      const params: Params = { delta, boundary };
      if (PROGRESSION.holdsSeries(vs, params, size)) out.push(params);
    }
    return out;
  },

  holdsSeries(values, params, size) {
    const vs = defined(values);
    if (vs.length < 2) return true;
    const delta = num(params, 'delta');
    const boundary = boundaryOf(params);
    for (let i = 0; i + 1 < vs.length; i++) {
      const next = applyBoundary((vs[i] as number) + delta, size, boundary);
      if (next === null || next !== vs[i + 1]) return false;
    }
    return true;
  },

  predict(values, params, size) {
    const vs = defined(values);
    if (vs.length === 0) return null;
    // Un operador sólo extiende series que él mismo explica. Sin esta guarda,
    // `predict` podría producir una serie que su propio `holdsSeries` rechaza
    // (invariante I14), y el ejercicio quedaría con la clave equivocada.
    if (!PROGRESSION.holdsSeries(vs, params, size)) return null;
    return applyBoundary((vs[vs.length - 1] as number) + num(params, 'delta'), size, boundaryOf(params));
  },

  step(lastValue, _index, params, size) {
    return applyBoundary(lastValue + num(params, 'delta'), size, boundaryOf(params));
  },

  perturb(params, _rng, size) {
    const delta = num(params, 'delta');
    const boundary = boundaryOf(params);
    const out: Perturbation[] = [
      { params: { delta: -delta, boundary }, label: 'RULE_INVERTED' },
      { params: { delta: 0, boundary }, label: 'RULE_OMITTED' },
      { params: { delta: delta + Math.sign(delta), boundary }, label: 'RULE_MAGNITUDE' },
      { params: { delta: delta * 2, boundary }, label: 'PHASE_OFF_BY_ONE' },
    ];
    if (Math.abs(delta) > 1) {
      out.push({ params: { delta: Math.sign(delta), boundary }, label: 'RULE_MAGNITUDE' });
    }
    return out.filter((p) => {
      const d = num(p.params, 'delta');
      return Math.abs(d) < size;
    });
  },

  cost(params) {
    const d = Math.abs(num(params, 'delta'));
    return 2 + (d === 1 ? 0 : d <= 3 ? 1 : 2);
  },

  describe(params, channel, selector) {
    const d = num(params, 'delta');
    const mag = Math.abs(d);
    return localized((t, L) => {
      const sense = t(d > 0 ? 'en sentido horario' : 'en sentido antihorario', d > 0 ? 'clockwise' : 'anticlockwise');
      if (channel === 'rot') {
        return sentence(`${selectorText(selector, L)} ${agree(selector, t('gira', 'rotates'), t('giran', 'rotate'))}`
          + ` ${mag * 15}° ${sense} ${t('en cada paso', 'at each step')}.`);
      }
      if (channel === 'slot') {
        const unit = t(mag === 1 ? 'posición' : 'posiciones', mag === 1 ? 'position' : 'positions');
        return sentence(`${selectorText(selector, L)} ${agree(selector, t('avanza', 'advances'), t('avanzan', 'advance'))}`
          + ` ${mag} ${unit} ${sense} ${t('en cada paso', 'at each step')}.`);
      }
      const dir = t(d > 0 ? 'aumenta' : 'disminuye', d > 0 ? 'increases by' : 'decreases by');
      const step = t(`paso${mag > 1 ? 's' : ''}`, `step${mag > 1 ? 's' : ''}`);
      return sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} ${dir} ${mag} ${step}`
        + ` ${t('en cada casilla', 'in each cell')}.`);
    });
  },
};

// ─── O05 · ACCEL_PROG ───────────────────────────────────────────────────────
// El patrón "+1, +2, +3" del material EPSO. Es el operador con mayor poder
// discriminativo: quien va con prisa lo lee como progresión lineal (doc 07.2, M9).

export const ACCEL_PROG: RuleOperator = {
  id: 'ACCEL_PROG',
  category: 'arith',
  baseCost: 4,
  kind: 'attr',
  channels: '*',

  /**
   * Enumeración acotada y verificada, en lugar de deducir la aceleración de las
   * diferencias observadas.
   *
   * Motivo: en un canal cíclico cada diferencia es ambigua módulo el tamaño del
   * retículo, así que normalizar cada una por separado destruye la progresión.
   * Con size=5, la serie 0,1,3,1,0 tiene saltos +1,+2,+3,+4 (aceleración 1), pero
   * normalizados a magnitud mínima quedan 1,2,-2,-1 y la aceleración desaparece.
   *
   * Enumerar dentro de un espacio declarado y comprobar cada candidato con
   * `holdsSeries` es exacto por construcción, y coherente con la definición de H
   * como espacio explícito y acotado (doc 00.2).
   */
  inferSeries(values, size) {
    const vs = defined(values);
    if (vs.length < 3) return [];
    const boundary: Boundary = 'wrap';
    const out: Params[] = [];

    for (let accel = -3; accel <= 3; accel++) {
      if (accel === 0) continue;                 // sería una progresión lineal: más simple
      for (let delta0 = -(size - 1); delta0 <= size - 1; delta0++) {
        const params: Params = { delta0, accel, boundary };
        if (ACCEL_PROG.holdsSeries(vs, params, size)) out.push(params);
      }
    }
    return out;
  },

  holdsSeries(values, params, size) {
    const vs = defined(values);
    if (vs.length < 2) return true;
    const d0 = num(params, 'delta0');
    const accel = num(params, 'accel');
    const boundary = boundaryOf(params);
    for (let i = 0; i + 1 < vs.length; i++) {
      const next = applyBoundary((vs[i] as number) + d0 + accel * i, size, boundary);
      if (next === null || next !== vs[i + 1]) return false;
    }
    return true;
  },

  predict(values, params, size) {
    const vs = defined(values);
    if (vs.length === 0) return null;
    if (!ACCEL_PROG.holdsSeries(vs, params, size)) return null;   // guarda de coherencia (I14)
    const i = vs.length - 1;
    return applyBoundary(
      (vs[i] as number) + num(params, 'delta0') + num(params, 'accel') * i,
      size, boundaryOf(params),
    );
  },

  step(lastValue, index, params, size) {
    return applyBoundary(
      lastValue + num(params, 'delta0') + num(params, 'accel') * index,
      size, boundaryOf(params),
    );
  },

  perturb(params) {
    const d0 = num(params, 'delta0');
    const accel = num(params, 'accel');
    const boundary = boundaryOf(params);
    return [
      // El distractor estrella: tratar la aceleración como progresión lineal.
      { params: { delta0: d0, accel: 0, boundary }, label: 'ACCEL_AS_LINEAR' as const },
      { params: { delta0: -d0, accel: -accel, boundary }, label: 'RULE_INVERTED' as const },
      { params: { delta0: d0 + accel, accel, boundary }, label: 'PHASE_OFF_BY_ONE' as const },
    ];
  },

  cost() { return 5; },

  describe(params, channel, selector) {
    const accel = Math.abs(num(params, 'accel'));
    return localized((t, L) => sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} `
      + t(`cambia cada vez ${accel} más que en el paso anterior (progresión acelerada).`,
          `changes ${accel} more each time than in the previous step (accelerating progression).`)));
  },
};

// ─── O02 · ALTERNATE y O03 · CYCLE ──────────────────────────────────────────

function cycleOps(id: 'ALTERNATE' | 'CYCLE', periods: readonly number[], base: number): RuleOperator {
  return {
    id,
    category: 'attr',
    baseCost: base,
    kind: 'attr',
    channels: '*',

    inferSeries(values) {
      const vs = defined(values);
      const out: Params[] = [];
      for (const k of periods) {
        if (vs.length < k + 1) continue;
        const pattern = vs.slice(0, k);
        if (new Set(pattern).size < k) continue;           // valores repetidos: no es un ciclo de k
        if (vs.every((v, i) => v === pattern[i % k])) out.push({ values: pattern });
      }
      return out;
    },

    holdsSeries(values, params) {
      const vs = defined(values);
      const pattern = list(params, 'values');
      if (pattern.length === 0) return false;
      return vs.every((v, i) => v === pattern[i % pattern.length]);
    },

    predict(values, params) {
      const vs = defined(values);
      const pattern = list(params, 'values');
      if (pattern.length === 0) return null;
      // Guarda de coherencia (I14): si la serie observada no encaja con la fase
      // del ciclo, este operador no la explica y no puede extenderla.
      if (!vs.every((v, i) => v === pattern[i % pattern.length])) return null;
      return pattern[vs.length % pattern.length] as number;
    },

    step(_lastValue, index, params) {
      const pattern = list(params, 'values');
      if (pattern.length === 0) return null;
      return pattern[(index + 1) % pattern.length] as number;
    },

    perturb(params) {
      const pattern = list(params, 'values');
      if (pattern.length < 2) return [];
      const out: Perturbation[] = [
        // Desfase: devolver el término anterior del ciclo. Muy plausible.
        { params: { values: [...pattern.slice(1), pattern[0] as number] }, label: 'PHASE_OFF_BY_ONE' },
        { params: { values: [...pattern].reverse() }, label: 'RULE_INVERTED' },
      ];
      return out;
    },

    cost(params) {
      const k = list(params, 'values').length;
      return Math.max(base, k);
    },

    describe(params, channel, selector) {
      const n = list(params, 'values').length;
      return localized((t, L) => sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} `
        + (n === 2
          ? t('alterna entre dos valores.', 'alternates between two values.')
          : t(`sigue un ciclo de ${n} valores.`, `follows a cycle of ${n} values.`))));
    },
  };
}

export const ALTERNATE = cycleOps('ALTERNATE', [2], 2);
export const CYCLE = cycleOps('CYCLE', [3, 4], 3);

export type { Channel, Selector, Rng };
