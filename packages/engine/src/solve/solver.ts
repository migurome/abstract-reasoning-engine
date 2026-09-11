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
 *  · El coste es O(opciones x canales x trazas x operadores): completamente tratable.
 *  · Comprobar la serie COMPLETA (tablero + opción) implica de golpe que la regla
 *    explica todas las transiciones, no sólo la última -- el requisito explícito del
 *    material EPSO.
 *  · La respuesta es exactamente la que define la unicidad en el doc 00.2:
 *    el conjunto de opciones defendibles con coste <= L_min + epsilon.
 */

import { canonicalKey } from '../core/canonical.js';
import { channelSize, ITEM_CHANNELS, sceneCount, type ItemChannel } from '../core/channels.js';
import type { Layout, Scene } from '../core/scene.js';
import { inferenceOperators } from '../rules/registry.js';
import type { Params, RuleOperator } from '../rules/types.js';
import { buildTracks, extendTracks, trackSeries, type TrackSet } from './tracks.js';

/** Explicación mínima hallada para un canal. */
export interface ChannelExplanation {
  readonly channel: ItemChannel | 'count';
  readonly opId: string;
  readonly params: Params;
  readonly cost: number;
  /** `true` si una sola regla explica todas las trazas (selector «todos»). */
  readonly shared: boolean;
}

export interface OptionExplanation {
  readonly explainable: boolean;
  /** Coste MDL total: TODOS los canales, constantes incluidas. Es la magnitud
   *  formalmente correcta para comparar lecturas rivales entre sí. */
  readonly cost: number;
  /**
   * Coste de la parte NO CONSTANTE. Es la que mide el esfuerzo real de resolver.
   *
   * Un ejercicio tiene ~10 canales y en uno típico sólo varían dos o tres; los
   * ocho restantes son constantes de coste 1 y aportan un suelo de ~10 idéntico en
   * todos los ítems. Usar el coste total para estimar la dificultad dejaría la
   * señal enterrada bajo ese suelo (medido: L_min oscilaba entre 12,6 y 14,1 para
   * ejercicios de dificultad genuinamente muy distinta).
   *
   * Los canales constantes son el FONDO del ejercicio, no la regla que hay que
   * descubrir: cuentan para comparar hipótesis, no para medir el esfuerzo.
   */
  readonly activeCost: number;
  readonly channels: readonly ChannelExplanation[];
  /** Canal que impide explicarla, si no es explicable. */
  readonly blockedBy?: ItemChannel | 'count';
}

/** Coste de selector cuando cada traza necesita su propia regla (doc 03.3). */
const PER_TRACK_SELECTOR_COST = 2;

/**
 * Explicación de menor coste para una serie concreta.
 * Recorre todos los operadores de inferencia y se queda con el más barato que la
 * sostenga por completo.
 */
function cheapestForSeries(
  series: readonly (number | null)[], size: number,
): { op: RuleOperator; params: Params; cost: number } | null {
  let best: { op: RuleOperator; params: Params; cost: number } | null = null;

  for (const op of inferenceOperators()) {
    for (const params of op.inferSeries(series, size)) {
      if (!op.holdsSeries(series, params, size)) continue;   // cinturón y tirantes
      const cost = op.cost(params);
      if (best === null || cost < best.cost) best = { op, params, cost };
    }
  }
  return best;
}

/** ¿Explica alguna regla compartida TODAS las trazas de este canal? */
function sharedExplanation(
  seriesList: readonly (readonly (number | null)[])[], size: number,
): { op: RuleOperator; params: Params; cost: number } | null {
  let best: { op: RuleOperator; params: Params; cost: number } | null = null;

  for (const op of inferenceOperators()) {
    // Los candidatos salen de la primera traza: si una regla común existe, tiene
    // que explicar también a ésa. Es una poda exacta, no heurística.
    const firstSeries = seriesList[0];
    if (firstSeries === undefined) continue;
    for (const params of op.inferSeries(firstSeries, size)) {
      if (!seriesList.every((s) => op.holdsSeries(s, params, size))) continue;
      const cost = op.cost(params);
      if (best === null || cost < best.cost) best = { op, params, cost };
    }
  }
  return best;
}

/**
 * ¿Es defendible esta opción como continuación del tablero? ¿A qué coste MDL?
 */
export function explainOption(
  cells: readonly Scene[], baseTracks: TrackSet, candidate: Scene, layout: Layout,
): OptionExplanation {
  const full = [...cells, candidate];
  const tracks = extendTracks(cells, baseTracks, candidate);
  const explanations: ChannelExplanation[] = [];
  let total = 0;
  let active = 0;

  // ── Canal de escena: número de elementos ──────────────────────────────────
  const counts = full.map(sceneCount);
  const countSize = Math.max(...counts) + 3;
  const countExp = cheapestForSeries(counts, countSize);
  if (countExp === null) {
    return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: 'count' };
  }
  total += countExp.cost;
  if (countExp.op.id !== 'CONST') active += countExp.cost;
  explanations.push({
    channel: 'count', opId: countExp.op.id, params: countExp.params,
    cost: countExp.cost, shared: true,
  });

  // ── Canales de ítem ───────────────────────────────────────────────────────
  for (const ch of ITEM_CHANNELS) {
    const size = channelSize(ch, layout);

    const seriesList = tracks.tracks
      .map((tr) => trackSeries(full, tr, ch))
      .filter((s) => s.some((v) => v !== null));
    if (seriesList.length === 0) continue;

    // 1 · ¿Basta una sola regla para todas las trazas? Es la lectura más barata.
    const shared = sharedExplanation(seriesList, size);
    if (shared !== null) {
      total += shared.cost;
      if (shared.op.id !== 'CONST') active += shared.cost;
      explanations.push({
        channel: ch, opId: shared.op.id, params: shared.params, cost: shared.cost, shared: true,
      });
      continue;
    }

    // 2 · Si no, cada traza necesita su propia regla (más cara en MDL).
    let sum = 0;
    for (const s of seriesList) {
      const exp = cheapestForSeries(s, size);
      if (exp === null) {
        return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: ch };
      }
      sum += exp.cost + PER_TRACK_SELECTOR_COST;
    }
    total += sum;
    active += sum;   // una regla por traza nunca es constante: siempre es trabajo
    explanations.push({
      channel: ch, opId: 'MIXED', params: {}, cost: sum, shared: false,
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
  /** MDL de la parte no constante de la lectura más simple: el esfuerzo real. */
  readonly mdlActiveMin: number;
  /** `true` si el seguimiento de elementos entre celdas era ambiguo. */
  readonly perceptuallyAmbiguous: boolean;
  readonly explanations: readonly OptionExplanation[];
}

/**
 * Veredicto de unicidad (puerta G5).
 *
 * `epsilon` es el margen de complejidad: una lectura alternativa sólo cuenta si no
 * es mucho más rebuscada que la más simple. Se ajusta por familia según la
 * evidencia disponible (doc 06.3): a menos transiciones observables, mayor margen
 * y por tanto criterio más estricto.
 */
export function solveBoard(
  cells: readonly Scene[], options: readonly Scene[], keyIndex: number, epsilon = 3,
): SolveReport {
  const layout = (cells[0] as Scene).layout;
  const baseTracks = buildTracks(cells);

  const explanations = options.map((o) => explainOption(cells, baseTracks, o, layout));
  const costs = explanations.map((e) => e.cost);

  const finite = costs.filter((c) => Number.isFinite(c));
  if (finite.length === 0) {
    return {
      verdict: 'UNSOLVABLE', defensible: [], costs, mdlMin: Infinity, mdlActiveMin: Infinity,
      perceptuallyAmbiguous: baseTracks.ambiguous, explanations,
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
    perceptuallyAmbiguous: baseTracks.ambiguous, explanations,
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
