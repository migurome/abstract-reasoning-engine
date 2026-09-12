/**
 * Retículos de atributos (doc 02.2, principio P1).
 *
 * Todo atributo de una figura es un ÍNDICE ENTERO en una lista ordenada.
 * Los valores reales (radios, grosores, colores) sólo existen en el renderer.
 *
 * Consecuencias: aritmética exacta, igualdad exacta, hipótesis enumerables,
 * reproducibilidad entre plataformas.
 */

/** Radios relativos al lado de la celda. */
export const SIZE = [0.14, 0.22, 0.32, 0.44, 0.58, 0.74] as const;

/** Escala ORDENADA de relleno: permite progresiones "vacío -> sólido". */
export const FILL = ['none', 'light', 'mid', 'dark', 'solid'] as const;

/** Grosor de trazo. 0 = sin borde. */
export const STROKE = [0, 1, 2, 3.2] as const;

/** Paleta cerrada del formato EPSO (doc 00.7). Ordenada de claro a oscuro. */
export const TONE = ['white', 'gray', 'black'] as const;

/** Tramas. */
export const HATCH = ['none', 'h', 'v', 'd1', 'd2', 'cross'] as const;

/** Rotación: 24 pasos de 15 grados. */
export const ROT_STEPS = 24;
export const ROT_DEG = 360 / ROT_STEPS;

/** Alfabeto ordenado de glifos: el canal `glyph` indexa aquí. */
export const GLYPH_ALPHABET = [
  'dot', 'circle', 'triangle', 'square', 'polygon', 'star', 'line', 'arrow', 'cross', 'arc',
] as const;
export type GlyphKind = (typeof GLYPH_ALPHABET)[number];

/**
 * ¿Admite este tipo de glifo relleno, o se dibuja sólo con trazo?
 *
 * Vive aquí y no en la capa de apariencia porque sólo depende del TIPO, y así lo
 * pueden usar tanto `scene.ts` (para decidir si un elemento dibuja algo) como
 * `canonical.ts` (para decidir si el relleno es observable) sin que ninguna de las
 * dos dependa de la otra. Cuando la respuesta estaba sólo arriba, la capa de abajo
 * tenía su propia versión aproximada y las dos se separaron sin que nada fallase.
 */
export function isFillableKind(kind: GlyphKind): boolean {
  return kind !== 'line' && kind !== 'cross' && kind !== 'arrow' && kind !== 'arc';
}

/** Número de lados de un polígono (canal `sides`). El índice ES el número de lados. */
export const SIDES_MIN = 3;
export const SIDES_MAX = 8;

export type Boundary = 'clamp' | 'wrap' | 'fail';

/** Tamaño de cada retículo, por canal. `slot` depende del layout y se pasa aparte. */
export const LATTICE_SIZE = {
  size: SIZE.length,
  fill: FILL.length,
  stroke: STROKE.length,
  tone: TONE.length,
  hatch: HATCH.length,
  rot: ROT_STEPS,
  glyph: GLYPH_ALPHABET.length,
  sides: SIDES_MAX - SIDES_MIN + 1,
  flip: 2,
} as const;

/**
 * Aplica la semántica de borde a un valor fuera de rango.
 * Devuelve `null` cuando `boundary === 'fail'` y el valor se sale: el llamante
 * debe tratarlo como rechazo, NO saturar en silencio (doc 02.2).
 */
export function applyBoundary(value: number, size: number, boundary: Boundary): number | null {
  if (value >= 0 && value < size) return value;
  switch (boundary) {
    case 'clamp':
      return value < 0 ? 0 : size - 1;
    case 'wrap':
      return ((value % size) + size) % size;
    case 'fail':
      return null;
  }
}

/** Distancia en un retículo cíclico (rot, slot): la más corta de las dos direcciones. */
export function cyclicDistance(a: number, b: number, size: number): number {
  const d = Math.abs(a - b) % size;
  return Math.min(d, size - d);
}
