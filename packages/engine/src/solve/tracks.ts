/**
 * Seguimiento de elementos a lo largo del tablero (doc 02.6, principio P3).
 *
 * El generador sabe qué elemento es cuál porque los creó. El SOLVER no puede
 * saberlo: un humano no ve identificadores, sólo figuras. Aquí se reconstruye la
 * correspondencia resolviendo una asignación de coste mínimo entre celdas
 * consecutivas, igual que hace el ojo.
 *
 * Esta separación es lo que hace honesta la comprobación de unicidad. Si el
 * validador usara los identificadores, estaría demostrando que el ejercicio es
 * resoluble POR EL GENERADOR, no por una persona.
 */

import { getChannel, type ItemChannel } from '../core/channels.js';
import { matchScenes } from '../core/matching.js';
import type { Item, Scene } from '../core/scene.js';

/** Un elemento seguido celda a celda. `null` = ausente en esa celda. */
export interface Track {
  readonly indices: readonly (number | null)[];
}

export interface TrackSet {
  readonly tracks: readonly Track[];
  /** `true` si en algún paso el emparejamiento óptimo no era único. */
  readonly ambiguous: boolean;
}

export function buildTracks(cells: readonly Scene[]): TrackSet {
  const n = cells.length;
  if (n === 0) return { tracks: [], ambiguous: false };

  const first = cells[0] as Scene;
  const chains: (number | null)[][] = first.items.map((_, i) => {
    const row = new Array<number | null>(n).fill(null);
    row[0] = i;
    return row;
  });

  let ambiguous = false;

  for (let t = 0; t + 1 < n; t++) {
    const a = cells[t] as Scene;
    const b = cells[t + 1] as Scene;
    const m = matchScenes(a, b);
    if (m.ambiguous) ambiguous = true;

    for (const chain of chains) {
      const j = chain[t];
      chain[t + 1] = j === null || j === undefined ? null : (m.pairs[j] ?? -1) >= 0 ? (m.pairs[j] as number) : null;
    }

    // Elementos que aparecen en b sin pareja: abren una traza nueva.
    for (let j = 0; j < b.items.length; j++) {
      if (!m.unmatchedB[j]) continue;
      const row = new Array<number | null>(n).fill(null);
      row[t + 1] = j;
      chains.push(row);
    }
  }

  return { tracks: chains.map((indices) => ({ indices })), ambiguous };
}

/** Serie de valores de un canal para una traza. `null` donde el elemento no existe. */
export function trackSeries(
  cells: readonly Scene[], track: Track, ch: ItemChannel,
): readonly (number | null)[] {
  return track.indices.map((idx, t) => {
    if (idx === null) return null;
    const item = (cells[t] as Scene).items[idx];
    return item === undefined ? null : getChannel(item as Item, ch);
  });
}

/**
 * Extiende un conjunto de trazas con una celda candidata.
 * Se usa para preguntar "si la respuesta fuese ésta, ¿seguiría explicándose todo?".
 */
export function extendTracks(cells: readonly Scene[], tracks: TrackSet, candidate: Scene): TrackSet {
  const last = cells[cells.length - 1] as Scene;
  const m = matchScenes(last, candidate);
  const t = cells.length - 1;

  const out: Track[] = tracks.tracks.map((tr) => {
    const j = tr.indices[t];
    const next = j === null || j === undefined ? null : (m.pairs[j] ?? -1) >= 0 ? (m.pairs[j] as number) : null;
    return { indices: [...tr.indices, next] };
  });

  for (let j = 0; j < candidate.items.length; j++) {
    if (!m.unmatchedB[j]) continue;
    const row = new Array<number | null>(cells.length + 1).fill(null);
    row[cells.length] = j;
    out.push({ indices: row });
  }

  return { tracks: out, ambiguous: tracks.ambiguous || m.ambiguous };
}
