/**
 * Regresión de arranque en frío (doc 08.4, fase D).
 *
 * La pregunta: un ítem recién generado no tiene datos, ¿qué dificultad se le
 * supone? Hoy se responde con la fórmula estructural del doc 08.3, escrita a
 * mano. La fase D propone aprenderla de los ítems ya calibrados.
 *
 * ── LA PREGUNTA PREVIA, QUE EL DOC DABA POR RESPONDIDA ──────────────────────
 *
 * El doc 08 decía «LightGBM, unas 40 features». Eso presupone que hace falta un
 * modelo no lineal, y esa suposición es gratuita: con unos cientos de ítems
 * calibrados y cincuenta columnas, un modelo con capacidad de sobra ajusta el
 * ruido y una regresión regularizada suele ganar. Cuál de los dos conviene no se
 * decide leyendo, se decide midiendo.
 *
 * Así que aquí están los dos —cresta y árboles impulsados— y `fitBest` elige por
 * validación cruzada. La decisión se toma con los datos que haya el día que se
 * tomen, no hoy y a ciegas. Es el mismo criterio del doc 10 llevado hasta el
 * final: si el modelo complejo no gana, no entra.
 *
 * ── Y LA COMPARACIÓN QUE DE VERDAD IMPORTA ──────────────────────────────────
 *
 * No es cresta contra árboles: es cualquiera de los dos **contra lo que ya
 * sabemos**. La referencia es la regresión de la dificultad calibrada sobre la
 * dificultad estructural sola, es decir, la fórmula actual reescalada de la mejor
 * manera posible. Si el modelo con cincuenta columnas no baja de ahí fuera de la
 * muestra, la fase D no aporta nada y lo honesto es no desplegarla.
 *
 * Por eso `fitBest` devuelve siempre las dos cifras juntas.
 */

import { solveLinear } from './linalg.js';

/** Matriz de diseño: una fila por ítem, una columna por característica. */
export type Matrix = readonly (readonly number[])[];

export interface Model {
  readonly kind: 'ridge' | 'trees';
  predict(x: readonly number[]): number;
  /**
   * Importancia por columna, comparable dentro de un mismo modelo. En la cresta
   * es el coeficiente estandarizado; en los árboles, la reducción de error
   * acumulada. Existe porque la mitad del valor de esta fase es poder decir QUÉ
   * hace difícil un ejercicio y devolvérselo al generador.
   */
  readonly importance: readonly number[];
}

// ─── Utilidades ─────────────────────────────────────────────────────────────

function mean(v: readonly number[]): number {
  return v.length === 0 ? 0 : v.reduce((a, b) => a + b, 0) / v.length;
}

function rmse(pred: readonly number[], y: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < y.length; i++) s += ((pred[i] as number) - (y[i] as number)) ** 2;
  return Math.sqrt(s / y.length);
}

// ─── Cresta ─────────────────────────────────────────────────────────────────

/**
 * Regresión de cresta con estandarización.
 *
 * Se estandarizan las columnas porque la penalización es isótropa: sin
 * estandarizar, `mdl_min` (que vale decenas) y `canal_biaxial` (que vale 0 o 1)
 * reciben castigos incomparables, y el modelo acaba decidido por las unidades en
 * que se midió cada cosa. La ordenada NO se penaliza, por el mismo motivo por el
 * que no se penaliza la media: encoger el nivel general hacia cero no es
 * regularizar, es sesgar.
 */
export function fitRidge(X: Matrix, y: readonly number[], lambda: number): Model | null {
  const n = X.length;
  const p = (X[0] as readonly number[] | undefined)?.length ?? 0;
  if (n === 0 || p === 0) return null;

  const mu = new Array<number>(p).fill(0);
  const sd = new Array<number>(p).fill(1);
  for (let j = 0; j < p; j++) {
    mu[j] = mean(X.map((r) => r[j] as number));
    const v = mean(X.map((r) => ((r[j] as number) - (mu[j] as number)) ** 2));
    sd[j] = v > 1e-12 ? Math.sqrt(v) : 1;
  }

  const Z = X.map((r) => r.map((v, j) => (v - (mu[j] as number)) / (sd[j] as number)));
  const yBar = mean(y);

  // (ZᵀZ + λI)β = Zᵀ(y − ȳ)
  const A: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const rhs = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const z = Z[i] as number[];
    const d = (y[i] as number) - yBar;
    for (let j = 0; j < p; j++) {
      rhs[j] = (rhs[j] as number) + (z[j] as number) * d;
      const row = A[j] as number[];
      for (let k = j; k < p; k++) row[k] = (row[k] as number) + (z[j] as number) * (z[k] as number);
    }
  }
  for (let j = 0; j < p; j++) {
    const row = A[j] as number[];
    for (let k = 0; k < j; k++) row[k] = (A[k] as number[])[j] as number;
    row[j] = (row[j] as number) + lambda;
  }

  const beta = solveLinear(A, rhs);
  if (beta === null) return null;

  return {
    kind: 'ridge',
    importance: beta.map(Math.abs),
    predict(x) {
      let acc = yBar;
      for (let j = 0; j < p; j++) {
        acc += (beta[j] as number) * (((x[j] ?? 0) - (mu[j] as number)) / (sd[j] as number));
      }
      return acc;
    },
  };
}

// ─── Árboles impulsados ─────────────────────────────────────────────────────

interface TreeNode {
  readonly feature: number;
  readonly threshold: number;
  readonly left: TreeNode | number;
  readonly right: TreeNode | number;
}

export interface TreeOptions {
  readonly rounds?: number;
  readonly depth?: number;
  readonly learningRate?: number;
  /** Filas mínimas en una hoja: el freno principal al sobreajuste con n pequeño. */
  readonly minLeaf?: number;
}

const TREE_DEFAULTS = { rounds: 120, depth: 3, learningRate: 0.08, minLeaf: 8 } as const;

function buildTree(
  X: Matrix, residual: readonly number[], idx: readonly number[],
  depth: number, minLeaf: number, gain: number[],
): TreeNode | number {
  const leafValue = mean(idx.map((i) => residual[i] as number));
  if (depth === 0 || idx.length < 2 * minLeaf) return leafValue;

  const p = (X[0] as readonly number[]).length;
  let best: { f: number; t: number; score: number; left: number[]; right: number[] } | null = null;
  const sse = (rows: readonly number[]): number => {
    const m = mean(rows.map((i) => residual[i] as number));
    return rows.reduce((s, i) => s + ((residual[i] as number) - m) ** 2, 0);
  };
  const parent = sse(idx);

  for (let f = 0; f < p; f++) {
    // Umbrales candidatos: los cuantiles de la columna. Probar todos los valores
    // distintos es exacto pero cuadrático, y con columnas casi continuas no mejora
    // el corte lo suficiente como para pagarlo.
    const vals = [...new Set(idx.map((i) => (X[i] as readonly number[])[f] as number))].sort((a, b) => a - b);
    if (vals.length < 2) continue;
    const cortes = vals.length <= 8
      ? vals.slice(0, -1)
      : Array.from({ length: 7 }, (_, k) => vals[Math.floor(((k + 1) * vals.length) / 8)] as number);

    for (const t of cortes) {
      const left: number[] = [];
      const right: number[] = [];
      for (const i of idx) {
        if (((X[i] as readonly number[])[f] as number) <= t) left.push(i);
        else right.push(i);
      }
      if (left.length < minLeaf || right.length < minLeaf) continue;
      const score = parent - sse(left) - sse(right);
      if (best === null || score > best.score) best = { f, t, score, left, right };
    }
  }

  if (best === null || best.score <= 0) return leafValue;
  gain[best.f] = (gain[best.f] as number) + best.score;

  return {
    feature: best.f,
    threshold: best.t,
    left: buildTree(X, residual, best.left, depth - 1, minLeaf, gain),
    right: buildTree(X, residual, best.right, depth - 1, minLeaf, gain),
  };
}

function evalTree(node: TreeNode | number, x: readonly number[]): number {
  if (typeof node === 'number') return node;
  const branch = (x[node.feature] ?? 0) <= node.threshold ? node.left : node.right;
  return evalTree(branch, x);
}

export function fitTrees(X: Matrix, y: readonly number[], opts: TreeOptions = {}): Model | null {
  const o = { ...TREE_DEFAULTS, ...opts };
  const n = X.length;
  if (n === 0) return null;
  const p = (X[0] as readonly number[]).length;

  const base = mean(y);
  const pred = new Array<number>(n).fill(base);
  const trees: (TreeNode | number)[] = [];
  const gain = new Array<number>(p).fill(0);
  const idx = Array.from({ length: n }, (_, i) => i);

  for (let r = 0; r < o.rounds; r++) {
    const residual = y.map((v, i) => v - (pred[i] as number));
    const tree = buildTree(X, residual, idx, o.depth, o.minLeaf, gain);
    trees.push(tree);
    for (let i = 0; i < n; i++) {
      pred[i] = (pred[i] as number) + o.learningRate * evalTree(tree, X[i] as readonly number[]);
    }
  }

  return {
    kind: 'trees',
    importance: gain,
    predict(x) {
      let acc = base;
      for (const t of trees) acc += o.learningRate * evalTree(t, x);
      return acc;
    },
  };
}

// ─── Elección del modelo ────────────────────────────────────────────────────

/** Particiones de validación cruzada, deterministas: k pliegues por resto. */
function folds(n: number, k: number): number[][] {
  const out: number[][] = Array.from({ length: k }, () => []);
  for (let i = 0; i < n; i++) (out[i % k] as number[]).push(i);
  return out;
}

export function crossValidate(
  X: Matrix, y: readonly number[], fit: (Xtr: Matrix, ytr: readonly number[]) => Model | null,
  k = 5,
): number {
  const n = X.length;
  const parts = folds(n, Math.min(k, n));
  const pred = new Array<number>(n).fill(mean(y));

  for (const test of parts) {
    const testSet = new Set(test);
    const trIdx = Array.from({ length: n }, (_, i) => i).filter((i) => !testSet.has(i));
    if (trIdx.length < 2) continue;
    const m = fit(trIdx.map((i) => X[i] as readonly number[]), trIdx.map((i) => y[i] as number));
    if (m === null) continue;
    for (const i of test) pred[i] = m.predict(X[i] as readonly number[]);
  }
  return rmse(pred, y);
}

export interface FitReport {
  readonly model: Model | null;
  /** Error de validación cruzada del modelo elegido. */
  readonly cvRmse: number;
  /**
   * Error de validación cruzada de la REFERENCIA: la dificultad estructural sola,
   * reescalada de la mejor forma posible. Es lo que ya sabíamos.
   */
  readonly baselineRmse: number;
  /** Error de predecir siempre la media: el suelo de «no saber nada». */
  readonly nullRmse: number;
  readonly candidates: readonly { name: string; cvRmse: number }[];
  /** `false` si ningún modelo mejora la referencia: entonces no se despliega. */
  readonly worthIt: boolean;
}

/**
 * Ajusta los candidatos, los compara por validación cruzada y devuelve el mejor
 * junto con las cifras que permiten decidir si merece la pena desplegarlo.
 *
 * `priorColumn` es el índice de la columna que contiene la predicción actual (la
 * dificultad estructural). Sin ella no hay referencia contra la que comparar y
 * cualquier modelo parece bueno con sólo batir a la media, que es un listón que
 * no significa nada.
 */
export function fitBest(
  X: Matrix, y: readonly number[], priorColumn: number, k = 5,
): FitReport {
  const n = X.length;
  const vacio: FitReport = {
    model: null, cvRmse: Number.NaN, baselineRmse: Number.NaN, nullRmse: Number.NaN,
    candidates: [], worthIt: false,
  };
  if (n < 2 * k) return vacio;

  const soloPrior: Matrix = X.map((r) => [r[priorColumn] as number]);
  const baselineRmse = crossValidate(soloPrior, y, (a, b) => fitRidge(a, b, 1e-6), k);
  const nullRmse = crossValidate(X, y, () => null, k);

  const candidates: { name: string; cvRmse: number; fit: (a: Matrix, b: readonly number[]) => Model | null }[] = [];
  for (const lambda of [1, 5, 20, 80, 320]) {
    candidates.push({
      name: `cresta λ=${lambda}`, cvRmse: Number.NaN,
      fit: (a, b) => fitRidge(a, b, lambda),
    });
  }
  for (const depth of [2, 3]) {
    candidates.push({
      name: `árboles prof=${depth}`, cvRmse: Number.NaN,
      fit: (a, b) => fitTrees(a, b, { depth }),
    });
  }

  const scored = candidates.map((c) => ({ ...c, cvRmse: crossValidate(X, y, c.fit, k) }));
  const best = scored.reduce((m, c) => (c.cvRmse < m.cvRmse ? c : m));

  return {
    model: best.fit(X, y),
    cvRmse: best.cvRmse,
    baselineRmse,
    nullRmse,
    candidates: scored.map((c) => ({ name: c.name, cvRmse: c.cvRmse })),
    worthIt: best.cvRmse < baselineRmse,
  };
}
