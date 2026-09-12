/**
 * Calibración IRT en lote por máxima verosimilitud marginal (doc 08.4, fase C).
 *
 * Es el algoritmo de Bock y Aitkin (1981), que sigue siendo el estándar cuarenta
 * años después. La idea que lo hace funcionar: la habilidad de cada persona es una
 * variable LATENTE, y tratarla como un parámetro más —verosimilitud conjunta— da
 * estimaciones inconsistentes, porque el número de parámetros crece con el número
 * de personas y ninguno llega a tener datos suficientes. En vez de estimarla, se
 * INTEGRA sobre ella con una distribución previa, y lo que queda es un problema de
 * tamaño fijo: dos parámetros por ítem, pasen los usuarios que pasen.
 *
 * La integral no tiene forma cerrada, así que se hace por cuadratura sobre una
 * rejilla de habilidades, y el ciclo es un EM:
 *
 *   E · Para cada persona, la posterior de su habilidad sobre la rejilla, dadas
 *       sus respuestas y los parámetros actuales. De ahí salen, por ítem y nodo,
 *       cuánta gente «hay» allí (`n`) y cuánta acertó (`r`).
 *   M · Para cada ítem, ajustar `a` y `b` a esas cuentas esperadas. Es una
 *       regresión logística ponderada de dos parámetros.
 *
 * ── POR QUÉ ESTO NO ESTÁ EN PYTHON ──────────────────────────────────────────
 *
 * El roadmap decía «(Python)», dando por supuesto que la psicometría exige scipy.
 * Revisado al ir a escribirlo: lo de arriba son dos bucles y un sistema 2×2. No
 * hay optimizador genérico, ni álgebra lineal densa, ni ningún sitio donde una
 * biblioteca numérica madura aporte algo que no se pueda escribir bien aquí. Lo
 * que sí costaría Python es real y permanente: un segundo runtime, un entorno
 * virtual, un formato de intercambio, y una segunda copia del modelo de datos que
 * puede desincronizarse de la primera.
 *
 * Es el criterio del doc 10 aplicado a una biblioteca en vez de a un modelo: la
 * herramienta se justifica por el problema, no por la costumbre del campo. Python
 * volverá a estar justificado cuando haga falta lo que scipy sí da y esto no
 * —priores jerárquicos, varios grupos, equiparación entre formas— y ese día la
 * frontera queda limpia, porque lo único que la cruza es una tabla de respuestas.
 *
 * ── LO QUE ESTE CÓDIGO NO SABE HACER ────────────────────────────────────────
 *
 * Los errores estándar salen de la información del paso M, que trata las cuentas
 * esperadas como si fueran datos observados. Es lo que hace la mayoría de las
 * implementaciones, y es OPTIMISTA: no propaga la incertidumbre sobre la habilidad
 * de los respondientes. Cuánto de optimista no es cuestión de opinión — se mide, y
 * está medido en `test/recovery.test.ts` (P04). Corregirlo de verdad exige el
 * método de Louis o EM suplementado, y eso sí sería trabajo de biblioteca.
 */

import { guessFloor, type ItemParams } from './model.js';

/** Una respuesta observada: quién, a qué, con qué resultado. */
export interface Response {
  readonly person: string;
  readonly item: string;
  readonly correct: boolean;
}

export interface CalibrationOptions {
  /** Opciones por ítem: fija el suelo de adivinación `c`. */
  readonly options?: number;
  /** Nodos de cuadratura. 41 sobre ±4 desviaciones sobra para dos parámetros. */
  readonly nodes?: number;
  readonly maxIter?: number;
  /** Cambio máximo en los parámetros para dar por convergido el EM. */
  readonly tol?: number;
  /**
   * Respuestas mínimas para calibrar un ítem. Por debajo, el ítem sigue ayudando
   * a estimar la habilidad de quien lo contestó, pero NO recibe parámetros
   * propios: devolverlos sería publicar un número que el dato no sostiene.
   */
  readonly minResponses?: number;
  /**
   * Desviación del previo log-normal sobre `a`. Sin él, un ítem que aciertan
   * todos por encima de cierto punto y nadie por debajo empuja la pendiente a
   * infinito: no hay máximo interior y el ajuste se va a los topes. `0` lo apaga.
   */
  readonly priorSdLogA?: number;
}

export interface ItemCalibration extends ItemParams {
  readonly item: string;
  readonly seA: number;
  readonly seB: number;
  readonly nResponses: number;
  /** `false` si no llegó al mínimo de respuestas: `a` y `b` son los de partida. */
  readonly calibrated: boolean;
}

export interface CalibrationResult {
  readonly items: readonly ItemCalibration[];
  /** Habilidad esperada a posteriori (EAP) de cada persona, en logits. */
  readonly abilities: ReadonlyMap<string, number>;
  readonly iterations: number;
  readonly converged: boolean;
  /** Log-verosimilitud marginal final: sirve para comparar ajustes. */
  readonly logLik: number;
}

const DEFAULTS = {
  options: 5,
  nodes: 41,
  maxIter: 200,
  tol: 1e-4,
  minResponses: 30,
  priorSdLogA: 0.5,
} as const;

/** Rejilla de habilidades con pesos normales, normalizados a sumar 1. */
function quadrature(n: number): { x: number[]; w: number[] } {
  const lo = -4;
  const hi = 4;
  const x: number[] = [];
  const w: number[] = [];
  let total = 0;
  for (let k = 0; k < n; k++) {
    const xk = lo + ((hi - lo) * k) / (n - 1);
    const wk = Math.exp(-0.5 * xk * xk);
    x.push(xk);
    w.push(wk);
    total += wk;
  }
  for (let k = 0; k < n; k++) w[k] = (w[k] as number) / total;
  return { x, w };
}

/**
 * Paso M para un ítem: `a` y `b` que mejor explican las cuentas esperadas.
 *
 * Se usa Fisher scoring y no Newton-Raphson puro. La diferencia práctica: la
 * matriz de información ESPERADA es definida positiva por construcción —es una
 * matriz de Gram— mientras que el hessiano observado no lo es lejos del óptimo, y
 * allí Newton puede dar pasos cuesta arriba.
 */
function fitItem(
  a0: number,
  b0: number,
  c: number,
  x: readonly number[],
  n: readonly number[],
  r: readonly number[],
  priorSdLogA: number,
): { a: number; b: number; seA: number; seB: number } {
  let a = a0;
  let b = b0;

  for (let iter = 0; iter < 50; iter++) {
    let gA = 0;
    let gB = 0;
    let iAA = 0;
    let iAB = 0;
    let iBB = 0;

    for (let k = 0; k < x.length; k++) {
      const nk = n[k] as number;
      if (nk <= 0) continue;
      const d = (x[k] as number) - b;
      const psi = 1 / (1 + Math.exp(-a * d));
      const p = c + (1 - c) * psi;
      if (p <= 1e-9 || p >= 1 - 1e-9) continue;

      // dP/da = w·d ,  dP/db = −a·w
      const w = (1 - c) * psi * (1 - psi);
      const resid = (r[k] as number) - nk * p;
      const v = w / (p * (1 - p));

      gA += resid * v * d;
      gB += -a * resid * v;

      const u = (nk / (p * (1 - p))) * w * w;
      iAA += u * d * d;
      iAB += -a * u * d;
      iBB += a * a * u;
    }

    if (priorSdLogA > 0 && a > 0) {
      const s2 = priorSdLogA * priorSdLogA;
      gA += -Math.log(a) / (s2 * a);
      iAA += Math.max(0.1, (1 - Math.log(a)) / (s2 * a * a));
    }

    const det = iAA * iBB - iAB * iAB;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) break;

    // Paso limitado: con pocas respuestas el primer salto puede ser enorme y
    // dejar los parámetros en una región donde el modelo ya no informa de nada.
    let dA = (iBB * gA - iAB * gB) / det;
    let dB = (iAA * gB - iAB * gA) / det;
    const step = Math.max(Math.abs(dA), Math.abs(dB));
    if (step > 0.5) {
      dA *= 0.5 / step;
      dB *= 0.5 / step;
    }

    a = Math.min(4, Math.max(0.05, a + dA));
    b = Math.min(6, Math.max(-6, b + dB));
    if (Math.abs(dA) < 1e-6 && Math.abs(dB) < 1e-6) break;
  }

  // Errores estándar de la información del paso M (ver cabecera: optimistas).
  let iAA = 0;
  let iAB = 0;
  let iBB = 0;
  for (let k = 0; k < x.length; k++) {
    const nk = n[k] as number;
    if (nk <= 0) continue;
    const d = (x[k] as number) - b;
    const psi = 1 / (1 + Math.exp(-a * d));
    const p = c + (1 - c) * psi;
    if (p <= 1e-9 || p >= 1 - 1e-9) continue;
    const w = (1 - c) * psi * (1 - psi);
    const u = (nk / (p * (1 - p))) * w * w;
    iAA += u * d * d;
    iAB += -a * u * d;
    iBB += a * a * u;
  }
  const det = iAA * iBB - iAB * iAB;
  const seA = det > 0 ? Math.sqrt(iBB / det) : Number.NaN;
  const seB = det > 0 ? Math.sqrt(iAA / det) : Number.NaN;

  return { a, b, seA, seB };
}

export function calibrate(
  responses: readonly Response[],
  opts: CalibrationOptions = {},
): CalibrationResult {
  const o = { ...DEFAULTS, ...opts };
  const c = guessFloor(o.options);
  const { x, w } = quadrature(o.nodes);
  const K = o.nodes;

  const itemIds = [...new Set(responses.map((r) => r.item))].sort();
  const itemIdx = new Map(itemIds.map((id, i) => [id, i]));
  const J = itemIds.length;

  const byPerson = new Map<string, { j: number; u: number }[]>();
  const nResp = new Array<number>(J).fill(0);
  const nHit = new Array<number>(J).fill(0);
  for (const r of responses) {
    const j = itemIdx.get(r.item) as number;
    nResp[j] = (nResp[j] as number) + 1;
    if (r.correct) nHit[j] = (nHit[j] as number) + 1;
    const list = byPerson.get(r.person) ?? [];
    list.push({ j, u: r.correct ? 1 : 0 });
    byPerson.set(r.person, list);
  }
  const people = [...byPerson.keys()];

  // Arranque desde la proporción de aciertos. Partir de `b = 0` para todos hace
  // que el primer paso E no distinga ítems entre sí y el EM tarde el doble.
  const a = new Array<number>(J).fill(1);
  const b = new Array<number>(J).fill(0);
  for (let j = 0; j < J; j++) {
    const p = (nHit[j] as number) / Math.max(1, nResp[j] as number);
    const adj = Math.min(0.95, Math.max(0.05, (p - c) / (1 - c)));
    b[j] = -Math.log(adj / (1 - adj));
  }

  const abilities = new Map<string, number>();
  let iterations = 0;
  let converged = false;
  let logLik = 0;

  for (let iter = 0; iter < o.maxIter; iter++) {
    iterations = iter + 1;

    // Probabilidades en la rejilla: J×K, recalculadas una vez por iteración.
    const P: number[][] = [];
    for (let j = 0; j < J; j++) {
      const row = new Array<number>(K);
      for (let k = 0; k < K; k++) {
        const psi = 1 / (1 + Math.exp(-(a[j] as number) * ((x[k] as number) - (b[j] as number))));
        row[k] = c + (1 - c) * psi;
      }
      P.push(row);
    }

    // ── E ────────────────────────────────────────────────────────────────
    const nBar: number[][] = Array.from({ length: J }, () => new Array<number>(K).fill(0));
    const rBar: number[][] = Array.from({ length: J }, () => new Array<number>(K).fill(0));
    logLik = 0;

    for (const person of people) {
      const rs = byPerson.get(person) as { j: number; u: number }[];
      const post = new Array<number>(K);

      for (let k = 0; k < K; k++) {
        // En logaritmos: con decenas de ítems el producto directo llega a cero.
        let ll = 0;
        for (const { j, u } of rs) {
          const p = Math.min(1 - 1e-12, Math.max(1e-12, (P[j] as number[])[k] as number));
          ll += u === 1 ? Math.log(p) : Math.log(1 - p);
        }
        post[k] = ll;
      }

      const maxLl = Math.max(...post);
      let total = 0;
      for (let k = 0; k < K; k++) {
        post[k] = Math.exp((post[k] as number) - maxLl) * (w[k] as number);
        total += post[k] as number;
      }
      logLik += maxLl + Math.log(total);

      let eap = 0;
      for (let k = 0; k < K; k++) {
        const pk = (post[k] as number) / total;
        post[k] = pk;
        eap += pk * (x[k] as number);
      }
      abilities.set(person, eap);

      for (const { j, u } of rs) {
        const nj = nBar[j] as number[];
        const rj = rBar[j] as number[];
        for (let k = 0; k < K; k++) {
          const pk = post[k] as number;
          nj[k] = (nj[k] as number) + pk;
          if (u === 1) rj[k] = (rj[k] as number) + pk;
        }
      }
    }

    // ── M ────────────────────────────────────────────────────────────────
    let maxChange = 0;
    for (let j = 0; j < J; j++) {
      if ((nResp[j] as number) < o.minResponses) continue;
      const fit = fitItem(
        a[j] as number, b[j] as number, c,
        x, nBar[j] as number[], rBar[j] as number[],
        o.priorSdLogA,
      );
      maxChange = Math.max(
        maxChange,
        Math.abs(fit.a - (a[j] as number)),
        Math.abs(fit.b - (b[j] as number)),
      );
      a[j] = fit.a;
      b[j] = fit.b;
    }

    if (maxChange < o.tol) {
      converged = true;
      break;
    }
  }

  // Errores estándar, con los parámetros ya fijos. Las cuentas se rehacen
  // colapsando cada persona en el nodo más cercano a su EAP: para el peso de la
  // cuadratura basta, y evita arrastrar las matrices J×K de la última iteración.
  const items: ItemCalibration[] = [];
  const nodeOf = new Map<string, number>();
  for (const person of people) {
    const th = abilities.get(person) as number;
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < K; k++) {
      const dd = Math.abs((x[k] as number) - th);
      if (dd < bestD) {
        bestD = dd;
        best = k;
      }
    }
    nodeOf.set(person, best);
  }

  const nFin: number[][] = Array.from({ length: J }, () => new Array<number>(K).fill(0));
  const rFin: number[][] = Array.from({ length: J }, () => new Array<number>(K).fill(0));
  for (const person of people) {
    const k = nodeOf.get(person) as number;
    for (const { j, u } of byPerson.get(person) as { j: number; u: number }[]) {
      const nj = nFin[j] as number[];
      nj[k] = (nj[k] as number) + 1;
      if (u === 1) {
        const rj = rFin[j] as number[];
        rj[k] = (rj[k] as number) + 1;
      }
    }
  }

  for (let j = 0; j < J; j++) {
    const enough = (nResp[j] as number) >= o.minResponses;
    const se = enough
      ? fitItem(a[j] as number, b[j] as number, c, x, nFin[j] as number[], rFin[j] as number[], o.priorSdLogA)
      : { seA: Number.NaN, seB: Number.NaN };

    items.push({
      item: itemIds[j] as string,
      a: a[j] as number,
      b: b[j] as number,
      c,
      seA: se.seA,
      seB: se.seB,
      nResponses: nResp[j] as number,
      calibrated: enough,
    });
  }

  return { items, abilities, iterations, converged, logLik };
}
