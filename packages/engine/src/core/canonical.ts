/**
 * Forma canónica y hash de escenas (doc 02.5).
 *
 * Objetivo: dos escenas que SE VEN IGUAL deben producir la misma clave.
 * Sin esto no se puede detectar el fallo más peligroso del sistema: un distractor
 * que resulta ser idéntico a la respuesta correcta (riesgo R3).
 *
 * Caso canónico: "girar 90 grados" aplicado a un círculo no cambia nada.
 * Si el motor no lo sabe, genera ejercicios con dos respuestas correctas.
 */

import { GLYPH_ALPHABET, ROT_STEPS } from './lattices.js';
import { hashString } from './rng.js';
import type { Glyph, Item, Scene } from './scene.js';
import { isVisible } from './scene.js';

/**
 * Orden del grupo de rotación de cada glifo.
 * `Infinity` = invariante a cualquier rotación.
 */
export function rotationOrder(glyph: Glyph): number {
  switch (glyph.kind) {
    case 'dot':
    case 'circle': return Infinity;
    case 'square': return 4;
    case 'cross': return 4;
    case 'triangle': return 3;
    case 'line': return 2;
    case 'polygon': return glyph.n ?? 4;
    case 'star': return glyph.n ?? 5;
    case 'arrow':
    case 'arc': return 1;
  }
}

/**
 * ¿Admite el glifo relleno, o se dibuja sólo con trazo?
 *
 * `line`, `cross`, `arrow` y `arc` son trazos abiertos: el renderer los emite con
 * `fill="none"`, así que el canal `fill` —y con él `tone` y `hatch`, que sólo se
 * ven sobre el relleno— es INVISIBLE en ellos. Es el mismo tipo de invisibilidad
 * que la de `rot` sobre un círculo o `sides` fuera de un polígono.
 *
 * Sin esto, dos opciones que sólo diferían en el relleno de un arco tenían claves
 * canónicas distintas y píxeles idénticos: la puerta G4 las dejaba pasar y el
 * usuario veía dos opciones iguales. Lo detectó el test I34 al comparar imágenes
 * en vez de cadenas.
 */
export function isFillable(glyph: Glyph): boolean {
  return glyph.kind !== 'line' && glyph.kind !== 'cross'
    && glyph.kind !== 'arrow' && glyph.kind !== 'arc';
}

/** ¿Tiene el glifo un eje de simetría especular? Si lo tiene, `flip` es redundante. */
export function isMirrorSymmetric(glyph: Glyph): boolean {
  return glyph.kind !== 'arrow' && glyph.kind !== 'arc';
}

/** Rotación canónica dentro del grupo diédrico/cíclico del glifo. */
export function canonicalRotation(glyph: Glyph, rot: number, flip: 0 | 1): { rot: number; flip: 0 | 1 } {
  const order = rotationOrder(glyph);
  if (!Number.isFinite(order)) return { rot: 0, flip: 0 };

  const period = ROT_STEPS / order;
  // Si el periodo no es entero (p.ej. heptágono: 24/7), no se puede reducir sin
  // perder información: se conserva la rotación completa.
  const m = Number.isInteger(period) ? period : ROT_STEPS;
  const r = ((rot % m) + m) % m;

  if (!isMirrorSymmetric(glyph)) return { rot: r, flip };

  // Grupo diédrico. Para una figura con eje de simetría se cumple
  //     flip . rot(r)  ==  rot(-r) . flip    y    flip(S) == S
  // luego (r, flip=1) es la MISMA figura que (-r, flip=0): `flip` es redundante
  // y se elimina convirtiéndolo en una rotación.
  //
  // Lo que NO se puede hacer es identificar r con -r sin más: una figura y su
  // imagen especular se VEN distintas (una estrella de tres puntas a 30° y a 90°
  // son reflejo una de otra, y cualquiera las distingue a simple vista).
  // Colapsarlas haría que el motor considerara idénticas dos escenas diferentes.
  if (flip === 1) return { rot: ((-r % m) + m) % m, flip: 0 };
  return { rot: r, flip: 0 };
}

/** Ítem normalizado: sólo atributos observables. */
interface CanonItem {
  g: number;      // índice de glifo en el alfabeto
  n: number;      // lados/puntas (0 si no aplica)
  s: number;      // slot
  size: number;
  rot: number;
  fill: number;
  tone: number;
  stroke: number;
  hatch: number;
  flip: number;
}

function canonItem(item: Item): CanonItem {
  const { glyph, attrs } = item;
  const { rot, flip } = canonicalRotation(glyph, attrs.rot, attrs.flip);

  // Atributos que no se pueden observar deben anularse, o dos escenas
  // indistinguibles producirían claves distintas.
  //
  // El interior de una figura sólo se ve si se dan TRES condiciones a la vez, y son
  // simétricas entre sí: el glifo admite relleno, hay densidad de relleno, y el tono
  // no es blanco. Faltando cualquiera de las tres, el interior queda del color del
  // fondo y ni el relleno ni el tono son observables.
  //
  // La tercera condición se pasó por alto durante mucho tiempo. El renderer mezcla
  // el tono con el blanco del fondo según la densidad, y `mezclar(blanco, d)` es
  // blanco PARA CUALQUIER d: con el tono en blanco, los cinco niveles de relleno se
  // pintan idénticos. Dos opciones que sólo diferían en el relleno tenían claves
  // canónicas distintas y píxeles iguales, y la puerta G4 las dejaba pasar. Lo
  // detectó el test I34 al comparar imágenes, igual que el caso hermano de los
  // trazos abiertos.
  const inked = isFillable(glyph) && attrs.fill !== 0 && attrs.tone !== 0;
  const fill = inked ? attrs.fill : 0;
  const tone = inked ? attrs.tone : 0;
  const hatch = !inked || fill === 4 ? 0 : attrs.hatch; // ni vacío ni sólido muestran trama
  const n = glyph.kind === 'polygon' || glyph.kind === 'star' ? (glyph.n ?? 0) : 0;

  return {
    g: GLYPH_ALPHABET.indexOf(glyph.kind),
    n, s: item.slot,
    size: attrs.size, rot, fill, tone, stroke: attrs.stroke, hatch, flip,
  };
}

/** Orden total estable entre ítems canónicos. NO usa `id` (principio P3). */
function compareCanon(a: CanonItem, b: CanonItem): number {
  return (
    a.s - b.s || a.g - b.g || a.n - b.n || a.size - b.size || a.rot - b.rot ||
    a.fill - b.fill || a.tone - b.tone || a.stroke - b.stroke || a.hatch - b.hatch ||
    a.flip - b.flip
  );
}

/**
 * Clave canónica de una escena. Invariante bajo:
 *  - permutación del array de ítems,
 *  - renombrado de identificadores,
 *  - rotaciones dentro del grupo de simetría de cada glifo,
 *  - cambios en atributos no observables.
 */
export function canonicalKey(scene: Scene): string {
  const items = scene.items.filter(isVisible).map(canonItem).sort(compareCanon);
  const L = scene.layout;
  const layoutKey =
    L.kind === 'grid' ? `grid:${L.rows}x${L.cols}` :
    L.kind === 'free' ? 'free' : `${L.kind}:${L.n}`;

  const body = items
    .map((i) => `${i.g},${i.n},${i.s},${i.size},${i.rot},${i.fill},${i.tone},${i.stroke},${i.hatch},${i.flip}`)
    .join(';');

  return `${layoutKey}|${body}`;
}

/** Hash corto de la clave canónica, para índices y comparaciones rápidas. */
export function sceneHash(scene: Scene): string {
  return hashString(canonicalKey(scene)).toString(16).padStart(8, '0');
}

export function sameScene(a: Scene, b: Scene): boolean {
  return canonicalKey(a) === canonicalKey(b);
}

/**
 * Serialización canónica de cualquier valor JSON: claves ordenadas, sin espacios.
 * Se usa para el ADN persistido y para los hashes de contenido (doc 05.5).
 * `JSON.stringify` nativo NO debe tocar nunca el ADN: no garantiza orden de claves.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}
