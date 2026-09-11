/**
 * Muestreo de programas de reglas y construcción de la escena semilla (doc 05.3).
 *
 * La escena semilla no se sortea al azar y luego se comprueba: se CONSTRUYE para
 * satisfacer las precondiciones de las reglas elegidas (un CSP resuelto de forma
 * constructiva). Sortear y rezar daría una tasa de aceptación ínfima.
 *
 * Precondiciones que importan de verdad, y que son la diferencia entre un ejercicio
 * legible y uno roto:
 *   · `rot` sobre un círculo es INVISIBLE -> el canal exige un glifo con orientación
 *     observable. Es el mismo fallo que detecta la canonicalización (riesgo R3),
 *     pero atajado en el origen.
 *   · `sides` sólo existe en polígonos y estrellas.
 *   · una progresión con saturación necesita recorrido suficiente para todos los pasos.
 *   · un ciclo exige que la semilla arranque en la fase correcta.
 */

import { ROT_STEPS, SIDES_MIN } from '../core/lattices.js';
import { channelSize, type ItemChannel } from '../core/channels.js';
import type { Rng } from '../core/rng.js';
import { makeItem, slotCount, type Glyph, type Item, type Layout, type Scene } from '../core/scene.js';
import type { Binding, OperatorId, Params, RuleProgram } from '../rules/types.js';
import { rotationOrder } from '../core/canonical.js';

export interface SampleConfig {
  readonly nCells: number;          // celdas totales, incluida la incógnita
  readonly targetDifficulty: number; // 1..10
  readonly maxItems: number;
}

/** Glifos cuya orientación es observable (orden de rotación finito y > 1). */
const ROTATABLE: readonly Glyph[] = [
  { kind: 'triangle' }, { kind: 'square' }, { kind: 'arrow' }, { kind: 'line' },
  { kind: 'cross' }, { kind: 'polygon', n: 5 }, { kind: 'star', n: 5 }, { kind: 'arc' },
];

const NEUTRAL: readonly Glyph[] = [
  { kind: 'dot' }, { kind: 'circle' }, { kind: 'square' }, { kind: 'triangle' },
  { kind: 'polygon', n: 5 }, { kind: 'star', n: 5 },
];

/** Un canal candidato junto con la forma de instanciarlo. */
interface ChannelSpec {
  readonly channel: ItemChannel | 'count';
  readonly weight: number;
  /** Restricción que impone al glifo de los elementos seleccionados. */
  readonly glyphNeed: 'rotatable' | 'polygon' | 'none';
  sample(rng: Rng, nCells: number, layout: Layout): { op: OperatorId; params: Params; seedValue: number } | null;
}

function gcd(a: number, b: number): number {
  return b === 0 ? Math.abs(a) : gcd(b, a % b);
}

/**
 * Periodo de una regla: cada cuántos pasos vuelve a repetirse un valor.
 *
 * Importa porque con UNA sola regla el periodo no puede ser menor o igual que el
 * número de casillas, o el tablero repite casillas y es degenerado. Con seis
 * casillas: una alternancia repite la 1, la 3 y la 5; un ciclo de tres repite la 1
 * y la 4; un giro de 90 grados tiene periodo 4 y repite también.
 *
 * Comprobarlo por anticipado evitó que dos de cada tres seeds de dificultad baja
 * se descartasen por `DEGENERATE_BOARD`.
 */
function periodOf(op: OperatorId, params: Params, size: number): number {
  if (op === 'ALTERNATE') return 2;
  if (op === 'CYCLE') {
    const v = params['values'];
    return Array.isArray(v) ? v.length : 3;
  }
  if (op === 'PROGRESSION') {
    const delta = typeof params['delta'] === 'number' ? params['delta'] : 1;
    if (delta === 0) return 1;
    // Con saturación o fallo la serie es monótona: nunca se repite un valor.
    if (params['boundary'] !== 'wrap') return Infinity;
    return size / gcd(size, Math.abs(delta));
  }
  return Infinity;
}

/** Valor inicial que permite `steps` pasos de `delta` sin salirse del retículo. */
function startForProgression(rng: Rng, size: number, delta: number, steps: number): number | null {
  const span = Math.abs(delta) * steps;
  if (span > size - 1) return null;
  return delta > 0 ? rng.range(0, size - 1 - span) : rng.range(span, size - 1);
}

const CHANNELS: readonly ChannelSpec[] = [
  {
    channel: 'slot', weight: 5, glyphNeed: 'none',
    sample(rng, _n, layout) {
      const n = slotCount(layout);
      const delta = rng.pick([1, -1, 2, -2, 3].filter((d) => Math.abs(d) < n / 2 + 1));
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(n) };
    },
  },
  {
    channel: 'rot', weight: 4, glyphNeed: 'rotatable',
    sample(rng) {
      // Múltiplos de 45 y 90 grados: los giros que aparecen en el material real.
      const delta = rng.pick([6, -6, 3, -3, 8, -8, 12]);
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(ROT_STEPS) };
    },
  },
  {
    channel: 'tone', weight: 4, glyphNeed: 'none',
    sample(rng) {
      if (rng.chance(1, 2)) {
        const values = rng.pick([[2, 1, 0], [0, 1, 2], [2, 0, 1]]);
        return { op: 'CYCLE', params: { values }, seedValue: values[0] as number };
      }
      const values = rng.pick([[2, 0], [0, 2], [2, 1]]);
      return { op: 'ALTERNATE', params: { values }, seedValue: values[0] as number };
    },
  },
  {
    channel: 'fill', weight: 3, glyphNeed: 'none',
    sample(rng, nCells) {
      if (rng.chance(1, 2)) {
        const values = rng.pick([[0, 4], [4, 0], [4, 2]]);
        return { op: 'ALTERNATE', params: { values }, seedValue: values[0] as number };
      }
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 5, delta, nCells - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
  },
  {
    channel: 'size', weight: 3, glyphNeed: 'none',
    sample(rng, nCells) {
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 6, delta, nCells - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
  },
  {
    channel: 'sides', weight: 3, glyphNeed: 'polygon',
    sample(rng, nCells) {
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 6, delta, nCells - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
  },
  {
    channel: 'count', weight: 2, glyphNeed: 'none',
    sample(rng) {
      return { op: 'COUNT_DELTA', params: { delta: rng.pick([1, -1]), boundary: 'fail' }, seedValue: 0 };
    },
  },
];

/**
 * Número de reglas según la dificultad objetivo.
 *
 * Es la palanca más fuerte sobre la dificultad, así que conviene que sea nítida:
 * con rangos solapados, medir la correlación entre objetivo y dificultad real daba
 * apenas r = 0,62 y ningún ejercicio por debajo de 5.
 */
function ruleCountFor(difficulty: number, rng: Rng): number {
  if (difficulty <= 2) return 1;
  if (difficulty <= 4) return rng.chance(3, 4) ? 1 : 2;
  if (difficulty <= 6) return 2;
  if (difficulty <= 8) return rng.chance(1, 2) ? 2 : 3;
  return 3;
}

/**
 * ¿Se usa un operador acelerado en este ejercicio?
 *
 * `ACCEL_PROG` es el operador con más poder discriminativo del catálogo (el patrón
 * "+1, +2, +3" del material EPSO): quien va con prisa lo lee como progresión lineal.
 * Estaba implementado y en el catálogo, pero el muestreador no lo emitía nunca, así
 * que el término "regla cara" de la fórmula de dificultad jamás se activaba y el
 * tramo alto de la escala era inalcanzable.
 */
function wantsAccel(difficulty: number, rng: Rng): boolean {
  if (difficulty <= 5) return false;
  return rng.chance(difficulty - 5, 6);
}

export interface SampledProgram {
  readonly program: RuleProgram;
  /** Canales usados, para el evaluador de calidad. */
  readonly channels: readonly string[];
}

export function sampleProgram(rng: Rng, cfg: SampleConfig): SampledProgram | null {
  const layout: Layout = rng.chance(3, 4) ? { kind: 'ring', n: 8 } : { kind: 'row', n: 5 };
  const nRules = Math.min(ruleCountFor(cfg.targetDifficulty, rng), CHANNELS.length);

  // ── 1 · Elegir canales DISTINTOS (invariante de independencia, doc 03.3) ──
  const pool: ChannelSpec[] = [];
  for (const c of CHANNELS) for (let k = 0; k < c.weight; k++) pool.push(c);

  const chosen: ChannelSpec[] = [];
  for (let guard = 0; guard < 40 && chosen.length < nRules; guard++) {
    const c = rng.pick(pool);
    if (chosen.some((x) => x.channel === c.channel)) continue;
    // `count` y `slot` interfieren: añadir elementos cambia qué slots están libres.
    if (c.channel === 'count' && chosen.some((x) => x.channel === 'slot')) continue;
    if (c.channel === 'slot' && chosen.some((x) => x.channel === 'count')) continue;
    chosen.push(c);
  }
  if (chosen.length === 0) return null;

  // ── 2 · Elegir el glifo compatible con TODAS las restricciones ────────────
  const needsPolygon = chosen.some((c) => c.glyphNeed === 'polygon');
  const needsRotatable = chosen.some((c) => c.glyphNeed === 'rotatable');

  let glyph: Glyph;
  if (needsPolygon) {
    glyph = { kind: rng.chance(2, 3) ? 'polygon' : 'star', n: SIDES_MIN };
  } else if (needsRotatable) {
    glyph = rng.pick(ROTATABLE);
  } else {
    glyph = rng.pick(NEUTRAL);
  }
  // Comprobación explícita: un giro sobre un glifo sin orientación observable
  // produciría celdas idénticas y un ejercicio insoluble.
  if (needsRotatable && !Number.isFinite(rotationOrder(glyph))) return null;

  // ── 3 · Instanciar las reglas ────────────────────────────────────────────
  const bindings: Binding[] = [];
  const seedValues = new Map<ItemChannel, number>();

  let accelBudget = wantsAccel(cfg.targetDifficulty, rng) ? 1 : 0;
  const soleRule = chosen.length === 1;

  for (const spec of chosen) {
    // Se reintenta el muestreo de parámetros en lugar de abandonar el programa
    // entero: la restricción de periodo descarta parámetros concretos, no la
    // combinación de canales. Sin el reintento, el rechazo sólo cambia de nombre
    // (se medió: DEGENERATE_BOARD pasaba a NO_PROGRAM_FOUND con la misma tasa).
    let s: { op: OperatorId; params: Params; seedValue: number } | null = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const cand = spec.sample(rng, cfg.nCells, layout);
      if (cand === null) continue;
      if (soleRule && spec.channel !== 'count') {
        const size = channelSize(spec.channel, layout);
        if (periodOf(cand.op, cand.params, size) <= cfg.nCells) continue;
      }
      s = cand;
      break;
    }
    if (s === null) return null;

    // Sólo los canales cíclicos admiten aceleración sin desbordar: en `size` o
    // `sides` una progresión acelerada agota el retículo en dos pasos.
    const cyclic = spec.channel === 'slot' || spec.channel === 'rot';
    if (accelBudget > 0 && cyclic && s.op === 'PROGRESSION') {
      const delta0 = typeof s.params['delta'] === 'number' ? s.params['delta'] : 1;
      bindings.push({
        op: 'ACCEL_PROG', channel: spec.channel, selector: { kind: 'all' }, axis: 'seq',
        params: { delta0, accel: rng.chance() ? 1 : -1, boundary: 'wrap' },
      });
      accelBudget -= 1;
    } else {
      bindings.push({
        op: s.op, channel: spec.channel, selector: { kind: 'all' }, axis: 'seq', params: s.params,
      });
    }
    if (spec.channel !== 'count') seedValues.set(spec.channel, s.seedValue);
  }

  // ── 4 · Construir la escena semilla que satisface las precondiciones ─────
  const nSlots = slotCount(layout);
  const nItems = Math.min(
    rng.range(1, chosen.some((c) => c.channel === 'count') ? 2 : 3),
    cfg.maxItems, nSlots - 2,
  );
  if (nItems < 1) return null;

  const slots = rng.shuffle(Array.from({ length: nSlots }, (_, i) => i)).slice(0, nItems);
  const baseSlot = seedValues.get('slot');

  const items: Item[] = slots.map((slot, i) => {
    const g: Glyph = glyph.kind === 'polygon' || glyph.kind === 'star'
      ? { ...glyph, n: (seedValues.get('sides') ?? 0) + SIDES_MIN }
      : glyph;

    return makeItem(`e${i}`, g, baseSlot !== undefined ? (baseSlot + i * 2) % nSlots : slot, {
      size: seedValues.get('size') ?? 2,
      rot: seedValues.get('rot') ?? 0,
      fill: seedValues.get('fill') ?? 4,
      tone: seedValues.get('tone') ?? 2,
      // Trazo siempre visible: así un relleno vacío sigue viéndose como contorno y
      // el número de elementos nunca cambia por accidente al variar el relleno.
      stroke: 2,
      hatch: 0,
      flip: 0,
    });
  });

  // Slots duplicados harían que dos elementos se tapasen: se descarta.
  if (new Set(items.map((i) => i.slot)).size !== items.length) return null;

  return {
    program: { seedScene: { layout, items }, bindings },
    channels: chosen.map((c) => c.channel),
  };
}

export { channelSize };
