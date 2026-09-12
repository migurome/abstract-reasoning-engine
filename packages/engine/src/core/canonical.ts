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

import { GLYPH_ALPHABET, isFillableKind, ROT_STEPS } from './lattices.js';
import { hash64 } from './hash.js';
import type { Glyph, Item, Scene } from './scene.js';
import { isVisible, observableInterior } from './scene.js';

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
  return isFillableKind(glyph.kind);
}

/** ¿Tiene el glifo un eje de simetría especular vertical, el del propio `flip`? */
export function isMirrorSymmetric(glyph: Glyph): boolean {
  return glyph.kind !== 'arrow' && glyph.kind !== 'arc';
}

/**
 * A qué ROTACIÓN equivale reflejar este glifo, o `null` si a ninguna.
 *
 * `flip` se dibuja como `scale(-1 1)`: una reflexión sobre el eje vertical. Si el
 * glifo tiene ese mismo eje de simetría, reflejarlo no cambia nada y equivale a
 * girar 0. Si tiene el eje HORIZONTAL, reflejarlo sobre el vertical es lo mismo
 * que girarlo media vuelta. Y si no tiene ninguno de los dos, su reflejo no es
 * ninguna rotación suya y `flip` es información que hay que conservar.
 *
 * ── POR QUÉ ESTO NO ES UNA SUTILEZA ────────────────────────────────────────
 *
 * La versión anterior aplicaba la identidad `flip∘rot(r) == rot(−r)∘flip` y
 * canonizaba `(r, flip=1)` como `(−r, flip=0)`. Es la identidad correcta del grupo
 * diédrico y aun así el resultado estaba mal, porque el renderer no compone en ese
 * orden: emite `rotate(...) scale(-1 1)`, y en SVG eso significa reflejar PRIMERO y
 * girar después. La figura dibujada es `rot(r)∘flip`, no `flip∘rot(r)`.
 *
 * Medido contra píxeles sobre los 24 giros y los dos reflejos de los diez glifos,
 * el error salía en las dos direcciones a la vez y en seis de los diez:
 *
 *   · `(r,1)` y `(r,0)` se dibujan IDÉNTICOS (IoU 1,000) y tenían claves distintas.
 *     Es la dirección peligrosa: la puerta G4 habría dejado pasar dos opciones que
 *     el usuario ve iguales.
 *   · `(r,1)` y `(−r,0)` compartían clave y se dibujan DISTINTOS (IoU 0,51 a 0,74).
 *
 * Y de paso apareció lo que el modelo no contemplaba: la flecha no tiene eje
 * vertical, pero su reflejo SÍ es una rotación suya —media vuelta—, así que
 * `(r,1)` y `(r+12,0)` se dibujan iguales. Eran 24 parejas idénticas con claves
 * distintas.
 *
 * Nada de esto se podía dar hoy: ningún muestreador ni ninguna mutación pone
 * `flip` a 1, así que la rama entera estaba muerta. Pero estaba muerta por
 * accidente, no por diseño, y la función cuyo único cometido es «dos escenas que
 * se ven igual dan la misma clave» no puede depender de que nadie use un canal.
 */
export function mirrorAsRotation(glyph: Glyph): number | null {
  if (isMirrorSymmetric(glyph)) return 0;
  // La flecha se dibuja simétrica respecto al eje horizontal.
  if (glyph.kind === 'arrow') return ROT_STEPS / 2;
  // El arco no tiene ningún eje: su reflejo es una figura que no se obtiene
  // girándolo, así que `flip` no se puede eliminar.
  return null;
}

/** Rotación canónica dentro del grupo de simetría del glifo. */
export function canonicalRotation(glyph: Glyph, rot: number, flip: 0 | 1): { rot: number; flip: 0 | 1 } {
  const order = rotationOrder(glyph);
  if (!Number.isFinite(order)) return { rot: 0, flip: 0 };

  const period = ROT_STEPS / order;
  // Si el periodo no es entero (p.ej. heptágono: 24/7), no se puede reducir sin
  // perder información: se conserva la rotación completa.
  const m = Number.isInteger(period) ? period : ROT_STEPS;
  const reduce = (x: number): number => ((x % m) + m) % m;

  if (flip === 0) return { rot: reduce(rot), flip: 0 };

  const equiv = mirrorAsRotation(glyph);
  // Sin equivalencia, `flip` es un grado de libertad real y se conserva.
  if (equiv === null) return { rot: reduce(rot), flip: 1 };

  // La figura dibujada es `rot(r) ∘ flip`, y `flip` equivale a `rot(equiv)`, así
  // que la composición es una rotación de `r + equiv`.
  return { rot: reduce(rot + equiv), flip: 0 };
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

  // Los atributos que no se pueden observar hay que anularlos, o dos escenas
  // indistinguibles producirían claves distintas. La regla completa —y el caso que
  // la descubrió, un tono blanco que hace invisibles los cinco niveles de relleno—
  // está en `observableInterior`, que es también la que usa el emparejamiento de
  // elementos: una sola definición de qué se ve.
  const { fill, tone, hatch } = observableInterior(item);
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
  return hash64(canonicalKey(scene));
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
