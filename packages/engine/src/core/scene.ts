/**
 * Modelo de escena (doc 02.4).
 *
 * Una `Scene` es el contenido de UNA celda del ejercicio. Es inmutable:
 * las reglas devuelven escenas nuevas, nunca mutan la entrada.
 */

import type { GlyphKind } from './lattices.js';

// ─── Anclajes ───────────────────────────────────────────────────────────────

export type Layout =
  | { readonly kind: 'free'; readonly n: 12 }             // rejilla 12x12, slot = y*12 + x
  | { readonly kind: 'grid'; readonly rows: number; readonly cols: number }
  | { readonly kind: 'ring'; readonly n: number }          // sectores, horario desde arriba
  | { readonly kind: 'row'; readonly n: number }
  | { readonly kind: 'stack'; readonly n: number };        // capas z

export type LayoutKind = Layout['kind'];

/** Número de slots del layout: define el módulo de todas las reglas posicionales. */
export function slotCount(layout: Layout): number {
  switch (layout.kind) {
    case 'free': return 144;
    case 'grid': return layout.rows * layout.cols;
    case 'ring':
    case 'row':
    case 'stack': return layout.n;
  }
}

// ─── Glifos ─────────────────────────────────────────────────────────────────

export interface Glyph {
  readonly kind: GlyphKind;
  /** Nº de lados (polygon) o puntas (star). Sólo significativo para esos dos. */
  readonly n?: number;
}

// ─── Atributos ──────────────────────────────────────────────────────────────

export interface Attrs {
  readonly size: number;    // índice en SIZE
  readonly rot: number;     // 0..23  (x15 grados)
  readonly fill: number;    // índice en FILL
  readonly tone: number;    // índice en TONE
  readonly stroke: number;  // índice en STROKE
  readonly hatch: number;   // índice en HATCH
  readonly flip: 0 | 1;
}

export const DEFAULT_ATTRS: Attrs = {
  size: 2, rot: 0, fill: 4, tone: 2, stroke: 2, hatch: 0, flip: 0,
};

// ─── Ítems y escena ─────────────────────────────────────────────────────────

export interface Item {
  /**
   * Identidad estable del elemento a lo largo de la serie.
   * PROHIBIDO para el solver y para la canonicalización (principio P3):
   * un humano no ve identificadores.
   */
  readonly id: string;
  readonly glyph: Glyph;
  readonly slot: number;
  readonly attrs: Attrs;
  readonly parts?: readonly Item[];
}

export interface Scene {
  readonly layout: Layout;
  readonly items: readonly Item[];
}

// ─── Constructores y utilidades puras ───────────────────────────────────────

export function makeItem(
  id: string, glyph: Glyph, slot: number, attrs: Partial<Attrs> = {},
): Item {
  return { id, glyph, slot, attrs: { ...DEFAULT_ATTRS, ...attrs } };
}

export function withAttrs(item: Item, patch: Partial<Attrs>): Item {
  return { ...item, attrs: { ...item.attrs, ...patch } };
}

export function withSlot(item: Item, slot: number): Item {
  return { ...item, slot };
}

export function withGlyph(item: Item, glyph: Glyph): Item {
  return { ...item, glyph };
}

export function mapItems(scene: Scene, f: (item: Item) => Item): Scene {
  return { ...scene, items: scene.items.map(f) };
}

/** Aplica `f` sólo a los ítems cuyos índices están en `idx`. */
export function mapItemsAt(scene: Scene, idx: ReadonlySet<number>, f: (item: Item) => Item): Scene {
  return { ...scene, items: scene.items.map((it, i) => (idx.has(i) ? f(it) : it)) };
}

export function withItems(scene: Scene, items: readonly Item[]): Scene {
  return { ...scene, items };
}

/** Ocupación de slots: base de los operadores conjuntistas (doc 03, O13). */
export function occupiedSlots(scene: Scene): ReadonlySet<number> {
  const s = new Set<number>();
  for (const it of scene.items) s.add(it.slot);
  return s;
}

/** Un elemento sin borde y sin relleno es invisible: no cuenta como elemento. */
export function isVisible(item: Item): boolean {
  return item.attrs.stroke > 0 || item.attrs.fill > 0;
}

export function visibleItems(scene: Scene): readonly Item[] {
  return scene.items.filter(isVisible);
}

/**
 * Escena reconstruida a partir del conjunto de posiciones ocupadas.
 *
 * Vive aquí, con los demás constructores de escena, y no en la familia que la
 * estrenó: es una operación sobre escenas, no sobre matrices conjuntistas. Cuando
 * estaba en `families/defs/setgrid.ts`, la capa de distractores tenía que importar
 * de una familia CONCRETA, que es justo lo que la abstracción de familias existe
 * para evitar.
 *
 * Todos los elementos resultantes heredan la apariencia del primero del modelo:
 * en un conjunto lo único que distingue una posición de otra es estar ocupada.
 */
export function sceneFromSlots(model: Scene, slots: Iterable<number>, tag: string): Scene {
  const proto = model.items[0];
  const items: Item[] = [...slots]
    .sort((a, b) => a - b)
    .map((slot, i) =>
      proto === undefined
        ? makeItem(`${tag}-${i}`, { kind: 'dot' }, slot)
        : { ...proto, id: `${tag}-${i}`, slot },
    );
  return { ...model, items };
}
