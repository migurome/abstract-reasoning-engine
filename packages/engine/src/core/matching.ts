/**
 * Correspondencia entre escenas (doc 02.6) — el módulo honesto.
 *
 * Para decidir si "el triángulo se ha movido" o si "desapareció uno y apareció otro",
 * hay que emparejar los elementos de dos celdas SIN mirar sus identificadores
 * (principio P3: un humano no ve identificadores).
 *
 * Se resuelve como asignación de coste mínimo (algoritmo húngaro). Con n <= 8 el
 * coste es despreciable.
 *
 * Subproducto valioso: si el emparejamiento óptimo NO es único, el ítem admite dos
 * lecturas distintas de "qué objeto es cuál" y es perceptualmente ambiguo, aunque
 * sus reglas sean impecables. Es una fuente real de ambigüedad que casi ningún
 * generador detecta.
 */

import { cyclicDistance } from './lattices.js';
import { canonicalRotation } from './canonical.js';
import type { Item, Layout, Scene } from './scene.js';
import { isVisible, observableInterior, slotCount } from './scene.js';
import { ROT_STEPS } from './lattices.js';

/** Coste de dejar un elemento sin pareja (aparición o desaparición). */
export const COST_UNMATCHED = 12;

/** Valor grande y FINITO para pares prohibidos: Infinity rompe el algoritmo húngaro. */
const FORBIDDEN = 1e6;

/** Distancia entre dos elementos. Es también la base de la distancia entre opciones. */
export function itemDistance(a: Item, b: Item, layout: Layout): number {
  const ca = canonicalRotation(a.glyph, a.attrs.rot, a.attrs.flip);
  const cb = canonicalRotation(b.glyph, b.attrs.rot, b.attrs.flip);
  // Los atributos del interior se comparan por lo que SE VE, igual que hace la
  // clave canónica. Compararlos en crudo daba distancia 8 entre dos figuras
  // idénticas en pantalla —relleno sólido con tono blanco frente a sin relleno— y
  // este módulo es el que decide qué objeto es cuál: una distancia inflada puede
  // hacer perder al emparejamiento correcto frente a uno equivocado.
  const oa = observableInterior(a);
  const ob = observableInterior(b);
  const nSlots = slotCount(layout);

  let d = 0;
  if (a.glyph.kind !== b.glyph.kind) d += 8;
  else if ((a.glyph.n ?? 0) !== (b.glyph.n ?? 0)) d += 3;

  d += 3 * Math.min(cyclicDistance(a.slot, b.slot, nSlots), 3);
  d += 2 * Math.abs(a.attrs.size - b.attrs.size);
  d += 2 * Math.min(cyclicDistance(ca.rot, cb.rot, ROT_STEPS), 4);
  d += 2 * Math.abs(oa.fill - ob.fill);
  d += 1 * Math.abs(oa.tone - ob.tone);
  d += 1 * Math.abs(a.attrs.stroke - b.attrs.stroke);
  d += 1 * Math.abs(oa.hatch - ob.hatch);
  d += 1 * (ca.flip === cb.flip ? 0 : 1);
  return d;
}

export interface Matching {
  /** `pairs[i] = j` empareja `a.items[i]` con `b.items[j]`; `-1` = sin pareja. */
  readonly pairs: readonly number[];
  /** `unmatchedB[j] = true` si `b.items[j]` no tiene pareja (elemento aparecido). */
  readonly unmatchedB: readonly boolean[];
  readonly cost: number;
  /** `true` si existe otra asignación con el mismo coste mínimo: lectura ambigua. */
  readonly ambiguous: boolean;
}

/** Algoritmo húngaro (variante con potenciales, O(k^3)). Matriz cuadrada k x k. */
function hungarian(cost: readonly (readonly number[])[]): { total: number; assign: number[] } {
  const n = cost.length;
  if (n === 0) return { total: 0, assign: [] };
  const m = (cost[0] as readonly number[]).length;

  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const p = new Array<number>(m + 1).fill(0);
  const way = new Array<number>(m + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Infinity);
    const used = new Array<boolean>(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0] as number;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = (cost[i0 - 1] as readonly number[])[j - 1] as number - (u[i0] as number) - (v[j] as number);
        if (cur < (minv[j] as number)) { minv[j] = cur; way[j] = j0; }
        if ((minv[j] as number) < delta) { delta = minv[j] as number; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j] as number] = (u[p[j] as number] as number) + delta; v[j] = (v[j] as number) - delta; }
        else { minv[j] = (minv[j] as number) - delta; }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0] as number;
      p[j0] = p[j1] as number;
      j0 = j1;
    } while (j0 !== 0);
  }

  const assign = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    const i = p[j] as number;
    if (i > 0) assign[i - 1] = j - 1;
  }
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = assign[i] as number;
    if (j >= 0) total += (cost[i] as readonly number[])[j] as number;
  }
  return { total, assign };
}

/**
 * Construye la matriz cuadrada aumentada:
 *  filas   0..n-1  = elementos de A ; n..n+m-1 = filas ficticias (aparición)
 *  columnas 0..m-1 = elementos de B ; m..m+n-1 = columnas ficticias (desaparición)
 */
function buildCostMatrix(
  a: readonly Item[], b: readonly Item[], layout: Layout, forbid?: readonly [number, number],
): number[][] {
  const n = a.length, m = b.length, k = n + m;
  const mat: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(FORBIDDEN));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const forbidden = forbid !== undefined && forbid[0] === i && forbid[1] === j;
      (mat[i] as number[])[j] = forbidden
        ? FORBIDDEN
        : itemDistance(a[i] as Item, b[j] as Item, layout);
    }
    (mat[i] as number[])[m + i] = COST_UNMATCHED;   // A[i] desaparece
  }
  for (let j = 0; j < m; j++) {
    (mat[n + j] as number[])[j] = COST_UNMATCHED;   // B[j] aparece
    for (let i = 0; i < n; i++) (mat[n + j] as number[])[m + i] = 0; // ficticia-ficticia
  }
  return mat;
}

/**
 * Empareja los elementos de dos celdas.
 *
 * **Sólo los VISIBLES entran en el emparejamiento**, y por la misma razón por la
 * que la clave canónica los descarta: un elemento que no dibuja nada no está en la
 * imagen, así que no puede formar parte de una correspondencia que una persona
 * haga. Sin este filtro había un desacuerdo entre los dos módulos que deciden qué
 * es «la misma figura»: dos escenas que no pintan nada tenían la misma clave y
 * distancia 8, porque el emparejamiento sí veía la diferencia entre un círculo
 * invisible y un cuadrado invisible.
 *
 * Los índices devueltos son los del array ORIGINAL, no los del filtrado: quien
 * consume `pairs` indexa `scene.items` directamente (`buildTracks`), y cambiarle
 * la base habría desplazado silenciosamente todas las trazas. Un elemento
 * invisible sale con `pairs[i] = -1` y no cuenta como aparecido en `unmatchedB`,
 * porque no ha aparecido: no se ve.
 */
export function matchScenes(a: Scene, b: Scene): Matching {
  const n = a.items.length, m = b.items.length;

  // Índices de los visibles, y la traducción de vuelta al array original.
  const idxA: number[] = [];
  const idxB: number[] = [];
  for (let i = 0; i < n; i++) if (isVisible(a.items[i] as Item)) idxA.push(i);
  for (let j = 0; j < m; j++) if (isVisible(b.items[j] as Item)) idxB.push(j);

  const va = idxA.map((i) => a.items[i] as Item);
  const vb = idxB.map((j) => b.items[j] as Item);

  const pairs = new Array<number>(n).fill(-1);
  const unmatchedB = new Array<boolean>(m).fill(false);
  if (va.length === 0 && vb.length === 0) {
    return { pairs, unmatchedB, cost: 0, ambiguous: false };
  }
  for (const j of idxB) unmatchedB[j] = true;

  const base = hungarian(buildCostMatrix(va, vb, a.layout));
  for (let k = 0; k < va.length; k++) {
    const t = base.assign[k] as number;
    if (t >= 0 && t < vb.length) {
      pairs[idxA[k] as number] = idxB[t] as number;
      unmatchedB[idxB[t] as number] = false;
    }
  }

  // ¿Es único el óptimo? Se prohíbe cada pareja elegida y se recalcula:
  // si el coste no empeora, existe otra asignación igual de buena -> ambigüedad.
  let ambiguous = false;
  for (let k = 0; k < va.length && !ambiguous; k++) {
    const t = base.assign[k] as number;
    if (t < 0 || t >= vb.length) continue;
    const alt = hungarian(buildCostMatrix(va, vb, a.layout, [k, t]));
    if (alt.total <= base.total + 1e-9) ambiguous = true;
  }

  return { pairs, unmatchedB, cost: base.total, ambiguous };
}

/** Distancia estructural entre dos escenas: el coste del emparejamiento óptimo. */
export function sceneDistance(a: Scene, b: Scene): number {
  return matchScenes(a, b).cost;
}
