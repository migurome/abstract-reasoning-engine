/**
 * Solver y comprobación de unicidad (doc 06) — el componente crítico.
 *
 * ESTRATEGIA: "explicar y contrastar", no "buscar y predecir".
 *
 * En vez de enumerar hipótesis y ver qué predicen (lo que hace explotar el espacio
 * de búsqueda), se pregunta para CADA opción ofrecida:
 *
 *     «Si la respuesta fuese ésta, ¿existiría una lectura consistente del tablero
 *      completo que la justifique, y cuánto costaría describirla?»
 *
 * Ventajas, todas decisivas:
 *  · Coste O(opciones x canales x ejes x carriles x trazas x operadores): tratable.
 *  · Comprobar los carriles COMPLETOS implica de golpe que la regla explica todas
 *    las transiciones, no sólo la última: el requisito explícito del material EPSO.
 *  · La respuesta es exactamente la que define la unicidad en el doc 00.2.
 *
 * GENERALIZACIÓN A FAMILIAS: el solver no sabe qué es una serie ni una matriz.
 * Trabaja sobre los CARRILES que declara la familia. Para cada canal prueba todos
 * los ejes y se queda con el más barato que explique todos los carriles de ese eje:
 * así una matriz cuyo tono varía por filas y cuyo tamaño varía por columnas se
 * resuelve sin ninguna lógica específica de matrices.
 */

import { canonicalKey } from '../core/canonical.js';
import { channelSize, ITEM_CHANNELS, sceneCount, type ItemChannel } from '../core/channels.js';
import type { Layout, Scene } from '../core/scene.js';
import { inferenceOperators } from '../rules/registry.js';
import type { Params, RuleOperator } from '../rules/types.js';
import type { Axis } from '../rules/types.js';
import type { Family } from '../families/types.js';
import { buildTracks, trackSeries } from './tracks.js';

export interface ChannelExplanation {
  readonly channel: ItemChannel | 'count';
  readonly axis: Axis;
  readonly opId: string;
  readonly params: Params;
  readonly cost: number;
  readonly shared: boolean;
}

export interface OptionExplanation {
  readonly explainable: boolean;
  /** Coste MDL total: todos los canales, constantes incluidas. Sirve para comparar
   *  lecturas rivales entre sí (puerta G5). */
  readonly cost: number;
  /**
   * Coste de la parte NO CONSTANTE: mide el esfuerzo real de resolver.
   *
   * Un ejercicio tiene ~10 canales y en uno típico varían dos o tres; los demás son
   * constantes de coste 1 y aportan un suelo idéntico en todos los ítems. Medido
   * sobre 400 ejercicios, usar el coste total comprimía la escala de dificultad
   * entre 7 y 9 y no producía ni un solo ejercicio fácil (doc 06.2).
   *
   * «Constante» se decide mirando los DATOS, no el operador elegido. La distinción
   * importa en cuanto hay más de un eje: en una matriz, un canal que varía por
   * columnas es constante a lo largo de cada fila, y el solver lo describe con
   * `CONST` porque es la lectura más barata. Descontarlo por llamarse `CONST`
   * borraba del cómputo justo los canales que dan estructura a la matriz: medido
   * sobre 400 matrices, el coste activo salía 0,0 y la dificultad se aplastaba
   * entre 1 y 3 en todos los niveles pedidos.
   */
  readonly activeCost: number;
  readonly channels: readonly ChannelExplanation[];
  readonly blockedBy?: ItemChannel | 'count';
}

/** Coste de selector cuando cada traza necesita su propia regla (doc 03.3). */
const PER_TRACK_SELECTOR_COST = 2;

/** ¿Toma este canal el mismo valor en TODO el tablero? Entonces es decorado. */
function isFlat(seriesList: readonly (readonly (number | null)[])[]): boolean {
  let seen: number | null = null;
  for (const s of seriesList) {
    for (const v of s) {
      if (v === null) continue;
      if (seen === null) seen = v;
      else if (v !== seen) return false;
    }
  }
  return true;
}

interface Found { op: RuleOperator; params: Params; cost: number }

/** Explicación más barata para UNA serie. */
function cheapestForSeries(series: readonly (number | null)[], size: number): Found | null {
  let best: Found | null = null;
  for (const op of inferenceOperators()) {
    for (const params of op.inferSeries(series, size)) {
      if (!op.holdsSeries(series, params, size)) continue;   // cinturón y tirantes
      const cost = op.cost(params);
      if (best === null || cost < best.cost) best = { op, params, cost };
    }
  }
  return best;
}

/** ¿Hay una sola regla que explique TODAS las series a la vez? */
function sharedExplanation(seriesList: readonly (readonly (number | null)[])[], size: number): Found | null {
  if (seriesList.length === 0) return null;
  let best: Found | null = null;

  for (const op of inferenceOperators()) {
    // Los candidatos salen de la primera serie: si existe una regla común, tiene que
    // explicar también a ésa. Es una poda exacta, no una heurística.
    for (const params of op.inferSeries(seriesList[0] as readonly (number | null)[], size)) {
      if (!seriesList.every((s) => op.holdsSeries(s, params, size))) continue;
      const cost = op.cost(params);
      if (best === null || cost < best.cost) best = { op, params, cost };
    }
  }
  return best;
}

/**
 * Series de un canal sobre todos los carriles de un eje.
 * Las trazas se reconstruyen POR CARRIL con `buildTracks`, sin mirar los
 * identificadores de elemento (principio P3).
 */
function seriesForAxis(
  cells: readonly Scene[], family: Family, axis: Axis, ch: ItemChannel,
): readonly (readonly (number | null)[])[] {
  const out: (readonly (number | null)[])[] = [];
  for (const lane of family.lanes(axis)) {
    const laneCells = lane.map((i) => cells[i] as Scene);
    const tracks = buildTracks(laneCells);
    for (const tr of tracks.tracks) {
      const s = trackSeries(laneCells, tr, ch);
      if (s.some((v) => v !== null)) out.push(s);
    }
  }
  return out;
}

/** Coste de explicar un canal sobre un eje: regla compartida o una por traza. */
function costForAxis(
  seriesList: readonly (readonly (number | null)[])[], size: number,
): { cost: number; opId: string; params: Params; shared: boolean } | null {
  if (seriesList.length === 0) return null;

  const shared = sharedExplanation(seriesList, size);
  if (shared !== null) {
    return { cost: shared.cost, opId: shared.op.id, params: shared.params, shared: true };
  }

  let sum = 0;
  for (const s of seriesList) {
    const exp = cheapestForSeries(s, size);
    if (exp === null) return null;
    sum += exp.cost + PER_TRACK_SELECTOR_COST;
  }
  return { cost: sum, opId: 'MIXED', params: {}, shared: false };
}

/** ¿Es defendible este tablero completo? ¿A qué coste MDL? */
export function explainBoard(cells: readonly Scene[], family: Family, layout: Layout): OptionExplanation {
  const explanations: ChannelExplanation[] = [];
  let total = 0;
  let active = 0;

  // ── Canal de escena: número de elementos ──────────────────────────────────
  {
    let best: { cost: number; opId: string; params: Params; axis: Axis; flat: boolean } | null = null;
    for (const axis of family.axes) {
      const seriesList = family.lanes(axis).map((lane) => lane.map((i) => sceneCount(cells[i] as Scene)));
      if (seriesList.length === 0) continue;
      const maxCount = Math.max(...seriesList.flat());
      const found = costForAxis(seriesList, maxCount + 3);
      if (found !== null && (best === null || found.cost < best.cost)) {
        best = { cost: found.cost, opId: found.opId, params: found.params, axis, flat: isFlat(seriesList) };
      }
    }
    if (best === null) {
      return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: 'count' };
    }
    total += best.cost;
    if (!best.flat) active += best.cost;
    explanations.push({
      channel: 'count', axis: best.axis, opId: best.opId, params: best.params,
      cost: best.cost, shared: true,
    });
  }

  // ── Canales de ítem ───────────────────────────────────────────────────────
  for (const ch of ITEM_CHANNELS) {
    const size = channelSize(ch, layout);

    // Cada canal elige SU eje: el más barato que explique todos sus carriles.
    // Es lo que permite que en una matriz el tono siga las filas y el tamaño las
    // columnas sin que el solver sepa nada de matrices.
    let best: { cost: number; opId: string; params: Params; shared: boolean; axis: Axis; flat: boolean } | null = null;
    let sawAnySeries = false;

    for (const axis of family.axes) {
      const seriesList = seriesForAxis(cells, family, axis, ch);
      if (seriesList.length === 0) continue;
      sawAnySeries = true;
      const found = costForAxis(seriesList, size);
      if (found !== null && (best === null || found.cost < best.cost)) {
        best = { ...found, axis, flat: isFlat(seriesList) };
      }
    }

    if (!sawAnySeries) continue;               // el canal no aplica a estos glifos
    if (best === null) {
      return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: ch };
    }

    total += best.cost;
    if (!best.flat) active += best.cost;
    explanations.push({
      channel: ch, axis: best.axis, opId: best.opId, params: best.params,
      cost: best.cost, shared: best.shared,
    });
  }

  return { explainable: true, cost: total, activeCost: active, channels: explanations };
}

export type Verdict = 'UNIQUE' | 'AMBIGUOUS' | 'UNSOLVABLE' | 'KEY_NOT_SIMPLEST';

export interface SolveReport {
  readonly verdict: Verdict;
  /** Índices de las opciones defendibles dentro del margen epsilon. */
  readonly defensible: readonly number[];
  readonly costs: readonly number[];
  readonly mdlMin: number;
  /** MDL de la parte no constante de la lectura de la clave: el esfuerzo real. */
  readonly mdlActiveMin: number;
  /** `true` si el seguimiento de elementos entre celdas era ambiguo. */
  readonly perceptuallyAmbiguous: boolean;
  readonly explanations: readonly OptionExplanation[];
}

/**
 * Veredicto de unicidad (puerta G5).
 *
 * `epsilon` es el margen de complejidad: una lectura alternativa sólo cuenta si no
 * es mucho más rebuscada que la más simple. Lo fija la familia según la evidencia
 * disponible (doc 06.3): a menos transiciones observables, mayor margen y por tanto
 * criterio más estricto.
 */
export function solveBoard(
  cells: readonly Scene[], family: Family, options: readonly Scene[], keyIndex: number,
  epsilon = family.epsilon,
): SolveReport {
  const layout = (cells[0] as Scene).layout;

  // Ambigüedad perceptual: ¿es única la correspondencia entre elementos?
  let perceptuallyAmbiguous = false;
  for (const axis of family.axes) {
    for (const lane of family.lanes(axis)) {
      const known = lane.filter((i) => i !== family.unknownIndex).map((i) => cells[i] as Scene);
      if (known.length >= 2 && buildTracks(known).ambiguous) perceptuallyAmbiguous = true;
    }
  }

  const explanations = options.map((opt) => {
    const full = cells.map((c, i) => (i === family.unknownIndex ? opt : c));
    return explainBoard(full, family, layout);
  });
  const costs = explanations.map((e) => e.cost);

  const finite = costs.filter((c) => Number.isFinite(c));
  if (finite.length === 0) {
    return {
      verdict: 'UNSOLVABLE', defensible: [], costs, mdlMin: Infinity, mdlActiveMin: Infinity,
      perceptuallyAmbiguous, explanations,
    };
  }

  const mdlMin = Math.min(...finite);
  const defensible = costs.flatMap((c, i) => (Number.isFinite(c) && c <= mdlMin + epsilon ? [i] : []));

  let verdict: Verdict;
  if (defensible.length > 1) verdict = 'AMBIGUOUS';
  else if (defensible.length === 0) verdict = 'UNSOLVABLE';
  else if (defensible[0] !== keyIndex) verdict = 'KEY_NOT_SIMPLEST';
  else verdict = 'UNIQUE';

  const activeOfKey = explanations[keyIndex]?.activeCost;

  return {
    verdict, defensible, costs, mdlMin,
    mdlActiveMin: Number.isFinite(activeOfKey) ? (activeOfKey as number) : mdlMin,
    perceptuallyAmbiguous, explanations,
  };
}

/** Opciones estructuralmente indistinguibles (puerta G4, nivel simbólico). */
export function duplicateOptions(options: readonly Scene[]): readonly [number, number][] {
  const keys = options.map(canonicalKey);
  const dups: [number, number][] = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      if (keys[i] === keys[j]) dups.push([i, j]);
    }
  }
  return dups;
}
