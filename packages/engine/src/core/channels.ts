/**
 * Canales: la vista de una figura como vector de atributos enteros (doc 03.1).
 *
 * La factorización REGLA = OPERADOR x CANAL x SELECTOR x EJE se apoya aquí:
 * un operador manipula un entero sin saber si es un tamaño, un tono o un sector.
 */

import { GLYPH_ALPHABET, LATTICE_SIZE, SIDES_MAX, SIDES_MIN } from './lattices.js';
import type { Boundary } from './lattices.js';
import type { Item, Layout, Scene } from './scene.js';
import { slotCount, withAttrs, withGlyph, withSlot } from './scene.js';

/** Canales por ítem (los que un operador unario puede recorrer). */
export const ITEM_CHANNELS = [
  'size', 'rot', 'fill', 'tone', 'stroke', 'hatch', 'flip', 'slot', 'glyph', 'sides',
] as const;
export type ItemChannel = (typeof ITEM_CHANNELS)[number];

/** Canales de la escena completa. */
export const SCENE_CHANNELS = ['count'] as const;
export type SceneChannel = (typeof SCENE_CHANNELS)[number];

export type Channel = ItemChannel | SceneChannel;

/**
 * Tamaño del retículo del canal `count`.
 *
 * Estaba escrito a mano como `16` en los distractores y en la matriz de
 * eliminación, mientras el solver usaba `maxCount + 3`: tres nociones distintas
 * del mismo retículo en las tres vías —generar, validar y resolver— que la
 * arquitectura se propone mantener sincronizadas. Hoy no divergen porque
 * `COUNT_DELTA` usa `boundary: 'fail'` y el tamaño sólo acota; con una regla de
 * conteo cíclica las tres darían resultados distintos sin avisar.
 */
export const COUNT_SIZE = 16;

export function isItemChannel(c: Channel): c is ItemChannel {
  return (ITEM_CHANNELS as readonly string[]).includes(c);
}

/** Lee el valor entero de un canal en un ítem. `null` si no aplica a ese glifo. */
export function getChannel(item: Item, ch: ItemChannel): number | null {
  switch (ch) {
    case 'size': return item.attrs.size;
    case 'rot': return item.attrs.rot;
    case 'fill': return item.attrs.fill;
    case 'tone': return item.attrs.tone;
    case 'stroke': return item.attrs.stroke;
    case 'hatch': return item.attrs.hatch;
    case 'flip': return item.attrs.flip;
    case 'slot': return item.slot;
    case 'glyph': return GLYPH_ALPHABET.indexOf(item.glyph.kind);
    case 'sides':
      // Sólo tiene sentido en polígonos y estrellas.
      if (item.glyph.kind !== 'polygon' && item.glyph.kind !== 'star') return null;
      return (item.glyph.n ?? SIDES_MIN) - SIDES_MIN;
  }
}

/** Escribe el valor de un canal, devolviendo un ítem nuevo. */
export function setChannel(item: Item, ch: ItemChannel, v: number): Item {
  switch (ch) {
    case 'size': return withAttrs(item, { size: v });
    case 'rot': return withAttrs(item, { rot: v });
    case 'fill': return withAttrs(item, { fill: v });
    case 'tone': return withAttrs(item, { tone: v });
    case 'stroke': return withAttrs(item, { stroke: v });
    case 'hatch': return withAttrs(item, { hatch: v });
    case 'flip': return withAttrs(item, { flip: (v === 0 ? 0 : 1) as 0 | 1 });
    case 'slot': return withSlot(item, v);
    case 'glyph': {
      const kind = GLYPH_ALPHABET[v];
      if (kind === undefined) return item;
      return withGlyph(item, { ...item.glyph, kind });
    }
    case 'sides': {
      if (item.glyph.kind !== 'polygon' && item.glyph.kind !== 'star') return item;
      return withGlyph(item, { ...item.glyph, n: v + SIDES_MIN });
    }
  }
}

/** Tamaño del retículo del canal. `slot` depende del layout. */
export function channelSize(ch: ItemChannel, layout: Layout): number {
  if (ch === 'slot') return slotCount(layout);
  if (ch === 'sides') return SIDES_MAX - SIDES_MIN + 1;
  return LATTICE_SIZE[ch as keyof typeof LATTICE_SIZE];
}

/**
 * Semántica de borde natural de cada canal.
 * `rot` y `slot` son intrínsecamente cíclicos: el material EPSO usa constantemente
 * desplazamientos que reentran por el lado opuesto (doc 02.2).
 */
export function defaultBoundary(ch: ItemChannel): Boundary {
  switch (ch) {
    case 'rot':
    case 'slot':
    case 'flip': return 'wrap';
    default: return 'fail';
  }
}

/** Valor del canal de escena `count`. Sólo cuentan los elementos visibles. */
export function sceneCount(scene: Scene): number {
  return scene.items.filter((i) => i.attrs.stroke > 0 || i.attrs.fill > 0).length;
}

/** Proyección de una escena sobre un canal: el vector de valores observados, ordenado. */
export function projectChannel(scene: Scene, ch: ItemChannel): readonly number[] {
  const vals: number[] = [];
  for (const it of scene.items) {
    const v = getChannel(it, ch);
    if (v !== null) vals.push(v);
  }
  return vals.sort((a, b) => a - b);
}

/** ¿Varía el canal a lo largo del tablero? Si no, el solver no ramifica (doc 06.2). */
export function channelVaries(scenes: readonly Scene[], ch: ItemChannel): boolean {
  if (scenes.length < 2) return false;
  const first = projectChannel(scenes[0] as Scene, ch).join(',');
  return scenes.some((s) => projectChannel(s, ch).join(',') !== first);
}
