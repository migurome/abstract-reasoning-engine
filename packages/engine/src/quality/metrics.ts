/** Métricas visuales deterministas (doc 02.7). */

import { SIZE } from '../core/lattices.js';
import type { Scene } from '../core/scene.js';
import { occupiedSlots, visibleItems } from '../core/scene.js';

/**
 * Se reexporta la del canal `count` en vez de tener una propia: eran dos
 * definiciones del mismo concepto (ver `channels.sceneCount`).
 */
export { sceneCount } from '../core/channels.js';

export function occupiedSlotsCount(scene: Scene): number {
  return occupiedSlots(scene).size;
}

/**
 * Complejidad visual. Se usa como restricción dura (rechazo) y como variable
 * predictora de la dificultad.
 */
export function visualComplexity(scene: Scene): number {
  const items = visibleItems(scene);
  const glyphs = new Set(items.map((i) => i.glyph.kind)).size;
  const tones = new Set(items.map((i) => i.attrs.tone)).size;
  const sizes = new Set(items.map((i) => i.attrs.size)).size;
  const overlaps = items.length - occupiedSlots(scene).size;

  return 1.0 * items.length + 0.5 * glyphs + 0.5 * tones + 0.3 * sizes + 0.8 * Math.max(0, overlaps);
}

/** Tinta total aproximada: proxy del peso visual. */
export function totalInk(scene: Scene): number {
  let ink = 0;
  for (const it of visibleItems(scene)) {
    const r = SIZE[it.attrs.size] ?? 0.3;
    ink += Math.PI * r * r * (it.attrs.fill > 0 ? 1 : 0.3);
  }
  return ink;
}
