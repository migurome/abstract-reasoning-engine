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
import { channelSize, getChannel, isCyclicChannel, ITEM_CHANNELS, sceneCount, type ItemChannel } from '../core/channels.js';
import type { Layout, Scene } from '../core/scene.js';
import { getOperator, inferenceOperators } from '../rules/registry.js';
import type { Params, RuleOperator } from '../rules/types.js';
import type { Axis } from '../rules/types.js';
import type { Family } from '../families/types.js';
import { buildTracks, trackSeries } from './tracks.js';
import { ternaryHolds, ternaryOperators, type TernaryOperator } from '../rules/ternary.js';
import { inferMarkers, markerCost, withoutMarker } from '../rules/marker.js';
import { readIntruders } from '../rules/invariant.js';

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
  /**
   * Qué clase de hipótesis explica el tablero. Importa fuera del MDL: la
   * correspondencia entre elementos sólo es un requisito de la lectura serial.
   */
  readonly mode: 'serial' | 'ternary' | 'marker' | 'invariant';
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

/**
 * ¿Es ésta una lectura ADMISIBLE, o una que no dice nada?
 *
 * Dos condiciones, y las dos descartan hipótesis que encajan con los datos sin
 * afirmar nada sobre ellos. Es el filtro que separa «explicar» de «no contradecir»,
 * y sin él la puerta de unicidad cuenta como rivales lecturas que ninguna persona
 * haría y que ninguna respuesta podría desmentir.
 *
 * **1 · El retículo.** Una hipótesis que reentra por el extremo opuesto sólo es
 * legible si el retículo es un ciclo. Sobre una magnitud —el tamaño, el número de
 * lados— «crece hasta desbordar y reaparece por abajo» no es una regla: es un error
 * de dibujo (ver `isCyclicChannel`).
 *
 * **2 · La evidencia.** Un operador que lee sus parámetros de la serie que explica
 * necesita más de un CARRIL para poder equivocarse (ver `needsSeveralLanes`): el
 * carril de la incógnita no puede desmentir una hipótesis ajustada a él mismo.
 *
 * El operador no tiene por qué saber sobre qué canal corre, y sigue sin saberlo: lo
 * que se mira aquí es el RETÍCULO y el número de carriles, no el nombre del canal.
 */
function admissible(
  op: RuleOperator, params: Params, cyclic: boolean, nLanes: number,
): boolean {
  if (!cyclic && params['boundary'] === 'wrap') return false;
  if (op.needsSeveralLanes === true && nLanes < 2) return false;
  return true;
}

/** Explicación más barata para UNA serie. */
function cheapestForSeries(
  series: readonly (number | null)[], size: number, cyclic: boolean, nLanes: number,
): Found | null {
  let best: Found | null = null;
  for (const op of inferenceOperators()) {
    for (const params of op.inferSeries(series, size)) {
      if (!admissible(op, params, cyclic, nLanes)) continue;
      if (!op.holdsSeries(series, params, size)) continue;   // cinturón y tirantes
      const cost = op.cost(params);
      if (best === null || cost < best.cost) best = { op, params, cost };
    }
  }
  return best;
}

/** ¿Hay una sola regla que explique TODAS las series a la vez? */
function sharedExplanation(
  seriesList: readonly (readonly (number | null)[])[], size: number, cyclic: boolean,
  nLanes: number,
): Found | null {
  if (seriesList.length === 0) return null;
  let best: Found | null = null;

  for (const op of inferenceOperators()) {
    // Los candidatos salen de la primera serie: si existe una regla común, tiene que
    // explicar también a ésa. Es una poda exacta, no una heurística.
    for (const params of op.inferSeries(seriesList[0] as readonly (number | null)[], size)) {
      if (!admissible(op, params, cyclic, nLanes)) continue;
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

/** Observaciones no nulas de una serie. */
function observed(s: readonly (number | null)[]): number {
  let n = 0;
  for (const v of s) if (v !== null) n += 1;
  return n;
}

/**
 * Coste de explicar un canal sobre un eje: regla compartida o una por traza.
 *
 * Dos casos que hay que tratar aparte, y los dos se descubrieron al añadir la
 * familia conjuntista, donde los elementos aparecen y desaparecen:
 *
 * **(a) Constante global.** Si todos los valores observados del canal en todo el
 * eje coinciden, la lectura es «este canal vale siempre lo mismo», coste 1. Hay
 * que comprobarlo ANTES de mirar traza por traza, porque la fragmentación en
 * trazas puede impedir ver lo evidente: `CONST.inferSeries` se niega —con razón— a
 * inferir constancia de una sola observación, así que una traza que sólo aparece
 * en una celda bloqueaba una lectura que es trivialmente cierta.
 *
 * **(b) Series sin evidencia.** Una traza con menos de dos observaciones no
 * sostiene ninguna hipótesis, pero tampoco refuta ninguna. Tratar «ningún operador
 * propone parámetros» como «el tablero es inexplicable» era un error de lógica:
 * `holdsSeries` ya dice lo contrario (una sola observación es vacíamente
 * consistente). Ahora no bloquean; se cobran como DATO, que es lo que son: su valor
 * en la incógnita no lo predice nada, hay que enunciarlo, y enunciar un valor de un
 * retículo de `size` cuesta log2(size) bits. Cobrarlas cero habría abierto un
 * agujero peor: bastaría inventar un elemento por casilla para «explicar» cualquier
 * tablero a coste 1.
 */
function costForAxis(
  seriesList: readonly (readonly (number | null)[])[], size: number, cyclic: boolean,
  nLanes: number,
): { cost: number; opId: string; params: Params; shared: boolean } | null {
  if (seriesList.length === 0) return null;

  // (a) Constante global.
  if (isFlat(seriesList)) return { cost: 1, opId: 'CONST', params: {}, shared: true };

  // (b) Separar lo que es evidencia de lo que es dato suelto.
  const evidential = seriesList.filter((s) => observed(s) >= 2);
  const dataCost = (seriesList.length - evidential.length) * Math.log2(Math.max(2, size));

  if (evidential.length === 0) {
    return { cost: dataCost, opId: 'DATA', params: {}, shared: false };
  }

  const shared = sharedExplanation(evidential, size, cyclic, nLanes);
  if (shared !== null) {
    return {
      cost: shared.cost + dataCost, opId: shared.op.id, params: shared.params,
      shared: true,
    };
  }

  let sum = dataCost;
  for (const s of evidential) {
    const exp = cheapestForSeries(s, size, cyclic, nLanes);
    if (exp === null) return null;
    sum += exp.cost + PER_TRACK_SELECTOR_COST;
  }
  return { cost: sum, opId: 'MIXED', params: {}, shared: false };
}

/**
 * Lectura SERIAL: cada canal sigue una regla a lo largo de un eje.
 *
 * `skip` excluye canales que otra lectura ya explica. Lo usa la rama conjuntista:
 * si una relación de conjuntos da cuenta de qué posiciones están ocupadas, volver
 * a cobrar `slot` y `count` sería contar dos veces la misma información.
 */
function explainSerial(
  cells: readonly Scene[], family: Family, layout: Layout,
  skip: ReadonlySet<string> = new Set(),
): OptionExplanation {
  const explanations: ChannelExplanation[] = [];
  let total = 0;
  let active = 0;

  // ── Canal de escena: número de elementos ──────────────────────────────────
  if (!skip.has('count')) {
    let best: { cost: number; opId: string; params: Params; axis: Axis; flat: boolean } | null = null;
    for (const axis of family.axes) {
      const seriesList = family.lanes(axis).map((lane) => lane.map((i) => sceneCount(cells[i] as Scene)));
      if (seriesList.length === 0) continue;
      const maxCount = Math.max(...seriesList.flat());
      // El número de elementos es una magnitud: no reentra por el otro extremo.
      const found = costForAxis(seriesList, maxCount + 3, isCyclicChannel('count'), seriesList.length);
      if (found !== null && (best === null || found.cost < best.cost)) {
        best = { cost: found.cost, opId: found.opId, params: found.params, axis, flat: isFlat(seriesList) };
      }
    }
    if (best === null) {
      return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: 'count', mode: 'serial' };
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
    if (skip.has(ch)) continue;
    const size = channelSize(ch, layout);
    const cyclic = isCyclicChannel(ch);

    // Cada canal elige SU eje: el más barato que explique todos sus carriles.
    // Es lo que permite que en una matriz el tono siga las filas y el tamaño las
    // columnas sin que el solver sepa nada de matrices.
    let best: { cost: number; opId: string; params: Params; shared: boolean; axis: Axis; flat: boolean } | null = null;
    let sawAnySeries = false;

    for (const axis of family.axes) {
      const seriesList = seriesForAxis(cells, family, axis, ch);
      if (seriesList.length === 0) continue;
      sawAnySeries = true;

      const found = costForAxis(seriesList, size, cyclic, family.lanes(axis).length);
      if (found !== null && (best === null || found.cost < best.cost)) {
        best = { ...found, axis, flat: isFlat(seriesList) };
      }

      // La lectura de CONJUNTO compite en la misma escala: si describir el
      // movimiento del conjunto sale más barato que seguir cada elemento, ésa es
      // la lectura más simple y es la que una persona hace. Sólo tiene sentido en
      // un retículo cíclico, como decía su propia cabecera desde el principio: con
      // extremos, los elementos no se adelantan unos a otros y el emparejamiento de
      // coste mínimo no falla, así que no hay nada que arreglar y sí una lectura
      // ilegible que ofrecer.
      const shift = cyclic ? uniformShiftForAxis(cells, family, axis, ch, size) : null;
      if (shift !== null && (best === null || shift.cost < best.cost)) {
        best = {
          cost: shift.cost, opId: 'PROGRESSION', params: shift.params,
          shared: true, axis, flat: isFlat(seriesList),
        };
      }
    }

    if (!sawAnySeries) continue;               // el canal no aplica a estos glifos
    if (best === null) {
      return { explainable: false, cost: Infinity, activeCost: Infinity, channels: [], blockedBy: ch, mode: 'serial' };
    }

    total += best.cost;
    if (!best.flat) active += best.cost;
    explanations.push({
      channel: ch, axis: best.axis, opId: best.opId, params: best.params,
      cost: best.cost, shared: best.shared,
    });
  }

  return { explainable: true, cost: total, activeCost: active, channels: explanations, mode: 'serial' };
}

/**
 * Lectura CONJUNTISTA: las posiciones ocupadas de la tercera celda de cada carril
 * son función de las dos primeras (doc 03.4).
 *
 * Se cobra el operador y se marcan `slot` y `count` como ya explicados; los demás
 * canales se leen en serie como siempre, porque en un ítem conjuntista son
 * constantes y deben seguir contando como constantes.
 */
function explainTernaryReading(
  cells: readonly Scene[], family: Family, layout: Layout,
): OptionExplanation | null {
  let best: { op: TernaryOperator; axis: Axis } | null = null;

  for (const axis of family.axes) {
    const lanes = family.lanes(axis);
    // La relación es posicional y ternaria: sobre carriles de otra longitud
    // sencillamente no está definida.
    if (lanes.length === 0 || lanes.some((l) => l.length !== 3)) continue;

    for (const op of ternaryOperators()) {
      const holds = lanes.every((l) => {
        const a = cells[l[0] as number];
        const b = cells[l[1] as number];
        const c = cells[l[2] as number];
        return a !== undefined && b !== undefined && c !== undefined && ternaryHolds(op, a, b, c);
      });
      if (holds && (best === null || op.cost < best.op.cost)) best = { op, axis };
    }
  }
  if (best === null) return null;

  const rest = explainSerial(cells, family, layout, new Set(['slot', 'count']));
  if (!rest.explainable) return null;

  const entry: ChannelExplanation = {
    channel: 'slot', axis: best.axis, opId: best.op.id, params: {},
    cost: best.op.cost, shared: true,
  };
  return {
    explainable: true,
    cost: rest.cost + best.op.cost,
    // La relación conjuntista es siempre la parte activa: es justo lo que hay que
    // descubrir. Nunca es «fondo».
    activeCost: rest.activeCost + best.op.cost,
    channels: [entry, ...rest.channels],
    mode: 'ternary',
  };
}

/**
 * Lectura por INSTRUCCIÓN: un símbolo de la casilla dice qué le pasa al resto (O16).
 *
 * Se cobra la indirección y se lee el tablero SIN EL MARCADOR para todo lo demás,
 * saltando el canal que la orden gobierna. Quitar el marcador antes de la lectura
 * serial no es una comodidad: su secuencia de estados es arbitraria por diseño, así
 * que ningún operador la explica y dejarlo dentro haría fracasar la lectura entera
 * de un tablero perfectamente legible.
 *
 * Que la instrucción compita en la misma escala que las otras dos clases es lo que
 * impide el fallo simétrico: un tablero con marcador cuyo canal gobernado además
 * admita una progresión simple NO es un ejercicio de instrucción, es uno fácil
 * disfrazado, y sólo se detecta si las dos lecturas se comparan.
 */
function explainMarkerReading(
  cells: readonly Scene[], family: Family, layout: Layout,
): OptionExplanation | null {
  let best: OptionExplanation | null = null;

  for (const axis of family.axes) {
    const lanes = family.lanes(axis);
    if (lanes.length === 0) continue;

    for (const b of inferMarkers(cells, lanes, layout)) {
      const desnudo = cells.map((c) => withoutMarker(c, b));
      const rest = explainSerial(desnudo, family, layout, new Set([b.target]));
      if (!rest.explainable) continue;

      const cost = markerCost(b);
      const entry: ChannelExplanation = {
        channel: b.target, axis, opId: 'MARKER_OP',
        params: { signal: b.signal, states: b.states, steps: b.steps },
        cost, shared: true,
      };
      const total = rest.cost + cost;
      if (best !== null && best.cost <= total) continue;

      best = {
        explainable: true,
        cost: total,
        // La instrucción es siempre la parte activa: es justo lo que hay que
        // descubrir, y nunca es fondo.
        activeCost: rest.activeCost + cost,
        channels: [entry, ...rest.channels],
        mode: 'marker',
      };
    }
  }
  return best;
}

/**
 * ¿Es defendible este tablero completo? ¿A qué coste MDL?
 *
 * `H` contiene tres clases de hipótesis —seriales, conjuntistas y de instrucción— y
 * el solver las prueba todas y se queda con la más barata. Eso no es una comodidad
 * de implementación: es lo que hace que la comprobación de unicidad siga
 * significando algo. Un tablero conjuntista que además admitiera una lectura serial
 * barata sería ambiguo, y sólo se detecta si compiten en la misma escala.
 */
export function explainBoard(cells: readonly Scene[], family: Family, layout: Layout): OptionExplanation {
  const candidates = [
    explainSerial(cells, family, layout),
    explainTernaryReading(cells, family, layout),
    explainMarkerReading(cells, family, layout),
  ].filter((e): e is OptionExplanation => e !== null && e.explainable);

  if (candidates.length === 0) return explainSerial(cells, family, layout);
  return candidates.reduce((a, b) => (b.cost < a.cost ? b : a));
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

  const explanations = options.map((opt) => {
    const full = cells.map((c, i) => (i === family.unknownIndex ? opt : c));
    return explainBoard(full, family, layout);
  });

  /**
   * Ambigüedad perceptual: ¿es única la correspondencia entre elementos?
   *
   * Sólo se pregunta si la lectura de la clave es SERIAL. Una lectura conjuntista
   * no sigue elementos: habla de qué posiciones están ocupadas, y los elementos son
   * idénticos e intercambiables por construcción. Penalizar ahí la correspondencia
   * es penalizar la ausencia de algo que la lógica no usa — y como en estos
   * tableros los elementos aparecen y desaparecen, el emparejamiento casi nunca es
   * único: era el rechazo dominante de la familia.
   */
  let perceptuallyAmbiguous = false;
  if (explanations[keyIndex]?.mode === 'serial') {
    for (const axis of family.axes) {
      for (const lane of family.lanes(axis)) {
        const known = lane.filter((i) => i !== family.unknownIndex).map((i) => cells[i] as Scene);
        if (known.length >= 2 && buildTracks(known).ambiguous) perceptuallyAmbiguous = true;
      }
    }
  }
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

/**
 * Veredicto de unicidad para un ítem de INTRUSO (doc 04, F5; puerta G5).
 *
 * Misma estrategia y misma escala que `solveBoard`; distinta construcción. Allí se
 * SUSTITUYE la incógnita por la opción y se pregunta si el tablero se explica;
 * aquí se QUITA la opción del conjunto y se pregunta qué comparten las otras
 * cuatro y cuánto cuesta decirlo.
 *
 * La condición de unicidad es la misma —una sola lectura defendible dentro del
 * margen— pero muerde muchísimo más, y ésa es la razón de que esta familia
 * estuviera aplazada. En una serie, las lecturas rivales hay que buscarlas; aquí
 * cada rasgo observable es una candidata, y el modo de fallo dominante no es que
 * no haya lectura sino que haya DOS señalando a celdas distintas.
 */
export function solveIntruder(
  cells: readonly Scene[], family: Family, options: readonly Scene[], keyIndex: number,
  epsilon = family.epsilon,
): SolveReport {
  const lecturas = readIntruders(options);

  // Coste de señalar a cada opción: la lectura más barata que la acuse.
  const costs = options.map((_, i) => {
    const suyas = lecturas.filter((l) => l.index === i);
    return suyas.length === 0 ? Infinity : Math.min(...suyas.map((l) => l.cost));
  });

  const explanations: OptionExplanation[] = options.map((_, i) => {
    const suya = lecturas.find((l) => l.index === i);
    return {
      explainable: suya !== undefined,
      cost: costs[i] as number,
      activeCost: costs[i] as number,
      channels: suya === undefined ? [] : [{
        channel: 'count', axis: 'seq', opId: `INVARIANT:${suya.feature}`,
        params: {}, cost: suya.cost, shared: true,
      }],
      mode: 'invariant',
    };
  });

  void cells;
  const finite = costs.filter((c) => Number.isFinite(c));
  if (finite.length === 0) {
    return {
      verdict: 'UNSOLVABLE', defensible: [], costs, mdlMin: Infinity, mdlActiveMin: Infinity,
      perceptuallyAmbiguous: false, explanations,
    };
  }

  const mdlMin = Math.min(...finite);
  const defensible = costs.flatMap((c, i) => (Number.isFinite(c) && c <= mdlMin + epsilon ? [i] : []));

  let verdict: Verdict;
  if (defensible.length > 1) verdict = 'AMBIGUOUS';
  else if (defensible.length === 0) verdict = 'UNSOLVABLE';
  else if (defensible[0] !== keyIndex) verdict = 'KEY_NOT_SIMPLEST';
  else verdict = 'UNIQUE';

  return {
    verdict, defensible, costs, mdlMin,
    mdlActiveMin: Number.isFinite(costs[keyIndex]) ? (costs[keyIndex] as number) : mdlMin,
    // No hay correspondencia entre celdas que seguir: las cinco son independientes.
    perceptuallyAmbiguous: false,
    explanations,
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

// ─── Lectura de conjunto: cuando los elementos son indistinguibles ──────────

/**
 * ¿Son intercambiables entre sí los elementos DENTRO DE CADA CELDA, salvo por el
 * canal `ch`?
 *
 * La comprobación es POR CELDA, no sobre el tablero entero, y la diferencia
 * importa: entre celdas los elementos cambian —eso es precisamente la regla que se
 * busca—, así que exigir que todos se parezcan a lo largo de la serie descartaba
 * casi todos los tableros. Lo que hace ambigua la correspondencia es que dentro de
 * UNA celda no haya nada que distinga un elemento de otro; entonces ninguna
 * asignación con la siguiente es preferible a las demás.
 *
 * Si dos elementos de la misma celda difieren en la forma o en el tono, el ojo sí
 * sabe cuál es cuál y seguirlos es legítimo.
 */
function interchangeable(cells: readonly Scene[], ch: ItemChannel): boolean {
  let any = false;
  for (const c of cells) {
    let sig: string | null = null;
    for (const it of c.items) {
      const parts: string[] = [it.glyph.kind, String(it.glyph.n ?? 0)];
      for (const other of ITEM_CHANNELS) {
        if (other === ch) continue;
        parts.push(String(getChannel(it, other)));
      }
      const k = parts.join(',');
      if (sig === null) { sig = k; any = true; }
      else if (sig !== k) return false;
    }
  }
  return any;
}

/** Multiconjunto ordenado de los valores del canal en una celda. */
function valuesOf(scene: Scene, ch: ItemChannel): number[] | null {
  const out: number[] = [];
  for (const it of scene.items) {
    const v = getChannel(it, ch);
    if (v === null) return null;
    out.push(v);
  }
  return out.sort((a, b) => a - b);
}

function sameMultiset(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * DESPLAZAMIENTO UNIFORME: «todos los elementos avanzan d posiciones», comprobado
 * sobre el CONJUNTO y sin seguir a ninguno.
 *
 * Resuelve una pérdida de recall medida y documentada (doc 06.3). El solver tiene
 * prohibido usar identificadores (principio P3) y reconstruye la correspondencia
 * por coste mínimo, como el ojo. Pero cuando dos elementos IDÉNTICOS avanzan con el
 * mismo desplazamiento cíclico llega un momento en que uno aterriza donde estaba el
 * otro, y el emparejamiento de menor movimiento los cruza: es una asignación válida,
 * con mínimo único —el detector de ambigüedad perceptual no salta— y NO es la que
 * generó el tablero. Las trazas resultantes no las explica ningún operador y el
 * ejercicio se rechazaba con `UNSOLVABLE`: el 10 % de los intentos en `series`.
 *
 * La solución no es buscar mejores correspondencias sino darse cuenta de que ahí NO
 * HAY NINGUNA QUE ENCONTRAR. Con elementos indistinguibles, lo que una persona lee
 * no es el recorrido de cada punto sino el movimiento del conjunto entero. Esta
 * hipótesis dice exactamente eso, y se enumera de forma acotada y explícita —los
 * `size` desplazamientos posibles— como exige la declaración de `H` del doc 00.2.
 *
 * Sólo se aplica con semántica cíclica: con saturación los elementos no se
 * adelantan unos a otros y el emparejamiento de coste mínimo no falla.
 */
function uniformShiftForAxis(
  cells: readonly Scene[], family: Family, axis: Axis, ch: ItemChannel, size: number,
): { cost: number; params: Params } | null {
  if (size < 2) return null;

  const lanes = family.lanes(axis);
  if (lanes.length === 0) return null;

  const laneValues: number[][][] = [];
  for (const lane of lanes) {
    const laneCells = lane.map((i) => cells[i] as Scene);
    if (!interchangeable(laneCells, ch)) return null;
    const vals: number[][] = [];
    for (const c of laneCells) {
      const v = valuesOf(c, ch);
      if (v === null || v.length === 0) return null;
      vals.push(v);
    }
    laneValues.push(vals);
  }

  const op = getOperator('PROGRESSION');
  let best: { cost: number; params: Params } | null = null;

  for (let d = 0; d < size; d++) {
    const holds = laneValues.every((vals) =>
      vals.every((cur, i) => {
        if (i === 0) return true;
        const prev = vals[i - 1] as number[];
        const moved = prev.map((v) => (v + d) % size).sort((a, b) => a - b);
        return sameMultiset(moved, cur);
      }),
    );
    if (!holds) continue;

    // Se describe con el desplazamiento de menor magnitud: +7 sobre 8 huecos es
    // «uno hacia atrás», y así lo lee cualquiera.
    const signed = d > size / 2 ? d - size : d;
    const params: Params = { delta: signed, boundary: 'wrap' };
    const cost = op.cost(params);
    if (best === null || cost < best.cost) best = { cost, params };
  }

  return best;
}
