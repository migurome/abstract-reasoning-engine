/**
 * Logit condicional de elección de distractor (doc 10.1).
 *
 * ── QUÉ SUSTITUYE ───────────────────────────────────────────────────────────
 *
 * En `distract/distractors.ts` hay una tabla llamada `PLAUSIBILITY` que asigna a
 * mano un número del 1 al 5 a cada tipo de error: `RULE_INVERTED` vale 5,
 * `LOCAL_PERTURBATION` vale 1. Esa tabla decide qué distractores se ofrecen, y
 * está escrita de memoria — es una conjetura razonable sobre qué confunde a la
 * gente, hecha sin haber visto a nadie equivocarse.
 *
 * Esto la mide. `P(elegir la opción j)` en función del tipo de error que
 * representa, de lo lejos que está de la clave y de la habilidad de quien
 * responde. Los coeficientes se leen directamente: «invertir la regla atrae 2,3
 * veces más que perturbar un elemento, y el efecto se desvanece con la
 * habilidad». Eso vuelve al generador como una tabla de plausibilidad medida.
 *
 * ── POR QUÉ UN LOGIT CONDICIONAL Y NO UN CLASIFICADOR ───────────────────────
 *
 * Porque el objeto que se modela no es «una opción» sino UNA ELECCIÓN ENTRE LAS
 * CINCO que había. Las alternativas de cada ítem son distintas —otro ejercicio
 * ofrece otros cinco errores—, así que no hay cinco clases fijas que predecir. La
 * formulación de McFadden es exactamente ésta: un único vector de coeficientes
 * sobre los ATRIBUTOS de las alternativas, no sobre su identidad.
 *
 * Tiene además la propiedad que hace falta aquí: los coeficientes son
 * comparables entre ítems y entre familias, porque miden el efecto del atributo
 * y no el de la posición. Una red neuronal daría la misma exactitud predictiva
 * sin decir nada que se pueda devolver al generador, que es el doc 10 otra vez.
 *
 * ── CONDICIONAL A HABER FALLADO, Y ÉSA ES LA CORRECCIÓN QUE COSTÓ MEDIR ─────
 *
 * La primera versión metía la clave en el mismo sorteo que los distractores: seis
 * alternativas compitiendo en un solo softmax. Sobre una cohorte simulada con
 * atractivos plantados a propósito, recuperó el orden sólo a medias (r = 0,55).
 *
 * El motivo no era el estimador sino el modelo. Resolver un ítem tiene DOS
 * ETAPAS: primero se ve la regla o no se ve, y sólo si no se ve hay que elegir
 * entre lo que parece. Meterlo todo en una etapa obliga al mismo parámetro a
 * explicar dos cosas distintas —cuánto sabe la persona y qué error le tienta— y
 * las mezcla.
 *
 * Además, la primera etapa YA ESTÁ MODELADA, y mejor: es el IRT de la fase 11.
 * Duplicarla aquí con otra forma funcional no añade información, sólo una segunda
 * opinión peor fundada sobre lo mismo.
 *
 * Así que este modelo es CONDICIONAL A HABER FALLADO: sólo se ajusta sobre
 * respuestas incorrectas y sólo compite entre distractores. Sus coeficientes
 * pasan a leerse limpiamente —«de cada diez errores, tantos van a este»— que es
 * exactamente la forma de la tabla de plausibilidad que vienen a sustituir.
 */

import { solveLinear } from './linalg.js';

/** Una elección observada: las alternativas que había y cuál se eligió. */
export interface ChoiceObservation {
  /** Una fila de atributos por alternativa disponible. */
  readonly alternatives: readonly (readonly number[])[];
  /** Índice dentro de `alternatives` de la que se eligió. */
  readonly chosen: number;
}

export interface ChoiceModel {
  readonly beta: readonly number[];
  readonly se: readonly number[];
  readonly logLik: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly nObservations: number;
  /** Probabilidad de cada alternativa de un conjunto. */
  predict(alternatives: readonly (readonly number[])[]): number[];
}

export interface ChoiceOptions {
  readonly maxIter?: number;
  readonly tol?: number;
  /**
   * Penalización de cresta sobre los coeficientes. Con etiquetas de error poco
   * frecuentes, la verosimilitud puede separarse perfectamente —nadie eligió
   * nunca esa opción— y el coeficiente se va a menos infinito. Un castigo suave
   * lo mantiene finito sin cambiar nada donde sí hay datos.
   */
  readonly ridge?: number;
}

const DEFAULTS = { maxIter: 60, tol: 1e-7, ridge: 1e-3 } as const;

function softmax(alts: readonly (readonly number[])[], beta: readonly number[]): number[] {
  const v = alts.map((x) => x.reduce((s, xi, j) => s + xi * (beta[j] as number), 0));
  const max = Math.max(...v);
  const e = v.map((z) => Math.exp(z - max));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map((z) => z / total);
}

/**
 * Ajuste por Newton-Raphson.
 *
 * La log-verosimilitud del logit condicional es cóncava, así que Newton converge
 * en una decena de pasos y no hace falta ni tasa de aprendizaje ni paciencia. Es
 * la ventaja de usar el modelo que corresponde al problema en vez de uno general.
 */
export function fitChoice(
  data: readonly ChoiceObservation[], nFeatures: number, opts: ChoiceOptions = {},
): ChoiceModel | null {
  const o = { ...DEFAULTS, ...opts };
  if (data.length === 0 || nFeatures === 0) return null;

  let beta = new Array<number>(nFeatures).fill(0);
  let logLik = -Infinity;
  let iterations = 0;
  let converged = false;

  for (let iter = 0; iter < o.maxIter; iter++) {
    iterations = iter + 1;
    const grad = new Array<number>(nFeatures).fill(0);
    const hess: number[][] = Array.from({ length: nFeatures }, () => new Array<number>(nFeatures).fill(0));
    let ll = 0;

    for (const obs of data) {
      const p = softmax(obs.alternatives, beta);
      const pc = p[obs.chosen] as number;
      ll += Math.log(Math.max(1e-300, pc));

      // Media ponderada de los atributos bajo la probabilidad actual.
      const xBar = new Array<number>(nFeatures).fill(0);
      for (let k = 0; k < obs.alternatives.length; k++) {
        const x = obs.alternatives[k] as readonly number[];
        for (let j = 0; j < nFeatures; j++) {
          xBar[j] = (xBar[j] as number) + (p[k] as number) * (x[j] ?? 0);
        }
      }

      const xc = obs.alternatives[obs.chosen] as readonly number[];
      for (let j = 0; j < nFeatures; j++) grad[j] = (grad[j] as number) + ((xc[j] ?? 0) - (xBar[j] as number));

      for (let k = 0; k < obs.alternatives.length; k++) {
        const x = obs.alternatives[k] as readonly number[];
        const w = p[k] as number;
        for (let j = 0; j < nFeatures; j++) {
          const dj = (x[j] ?? 0) - (xBar[j] as number);
          const row = hess[j] as number[];
          for (let m = j; m < nFeatures; m++) {
            row[m] = (row[m] as number) + w * dj * ((x[m] ?? 0) - (xBar[m] as number));
          }
        }
      }
    }

    for (let j = 0; j < nFeatures; j++) {
      grad[j] = (grad[j] as number) - o.ridge * (beta[j] as number);
      const row = hess[j] as number[];
      for (let m = 0; m < j; m++) row[m] = (hess[m] as number[])[j] as number;
      row[j] = (row[j] as number) + o.ridge;
    }
    ll -= 0.5 * o.ridge * beta.reduce((s, b) => s + b * b, 0);

    const step = solveLinear(hess, grad);
    if (step === null) break;

    // Paso limitado: en las primeras iteraciones, con una etiqueta casi nunca
    // elegida, Newton propone saltos enormes hacia una región plana.
    const largest = Math.max(...step.map(Math.abs));
    const scale = largest > 1 ? 1 / largest : 1;
    beta = beta.map((b, j) => b + scale * (step[j] as number));

    if (Math.abs(ll - logLik) < o.tol) {
      logLik = ll;
      converged = true;
      break;
    }
    logLik = ll;
  }

  // Errores estándar de la información observada en el óptimo.
  const info: number[][] = Array.from({ length: nFeatures }, () => new Array<number>(nFeatures).fill(0));
  for (const obs of data) {
    const p = softmax(obs.alternatives, beta);
    const xBar = new Array<number>(nFeatures).fill(0);
    for (let k = 0; k < obs.alternatives.length; k++) {
      const x = obs.alternatives[k] as readonly number[];
      for (let j = 0; j < nFeatures; j++) xBar[j] = (xBar[j] as number) + (p[k] as number) * (x[j] ?? 0);
    }
    for (let k = 0; k < obs.alternatives.length; k++) {
      const x = obs.alternatives[k] as readonly number[];
      const w = p[k] as number;
      for (let j = 0; j < nFeatures; j++) {
        const dj = (x[j] ?? 0) - (xBar[j] as number);
        const row = info[j] as number[];
        for (let m = 0; m < nFeatures; m++) {
          row[m] = (row[m] as number) + w * dj * ((x[m] ?? 0) - (xBar[m] as number));
        }
      }
    }
  }
  for (let j = 0; j < nFeatures; j++) {
    const row = info[j] as number[];
    row[j] = (row[j] as number) + o.ridge;
  }

  const se = new Array<number>(nFeatures).fill(Number.NaN);
  for (let j = 0; j < nFeatures; j++) {
    const e = new Array<number>(nFeatures).fill(0);
    e[j] = 1;
    const col = solveLinear(info.map((r) => [...r]), e);
    if (col !== null && (col[j] as number) > 0) se[j] = Math.sqrt(col[j] as number);
  }

  const frozen = [...beta];
  return {
    beta: frozen,
    se,
    logLik,
    iterations,
    converged,
    nObservations: data.length,
    predict: (alts) => softmax(alts, frozen),
  };
}

/**
 * Atractivo relativo de cada atributo, en veces.
 *
 * `exp(β)` es cuántas veces más probable es elegir una alternativa por tener ese
 * atributo, manteniendo lo demás igual. Es la forma en que estos coeficientes se
 * leen y la que se puede devolver al generador — una tabla de plausibilidad
 * medida, en la misma escala en que está escrita la que hay hoy a mano.
 */
export function oddsRatios(model: ChoiceModel): number[] {
  return model.beta.map((b) => Math.exp(b));
}

// ─── Diseño de las variables ────────────────────────────────────────────────

/** Una alternativa tal y como el mundo la describe, antes de volverse números. */
export interface AlternativeDescription {
  /** Etiqueta del error que representa; `null` si es la clave. */
  readonly label: string | null;
  /** Habilidad de quien elige, en logits. */
  readonly theta: number;
  /** Distancia perceptual a la clave, si se conoce. */
  readonly distance?: number;
}

export interface ChoiceDesign {
  readonly names: readonly string[];
  readonly size: number;
  encode(alternatives: readonly AlternativeDescription[]): number[][];
}

/**
 * Construye la codificación a partir de un vocabulario de etiquetas.
 *
 * El vocabulario se pasa desde fuera porque la taxonomía de errores es del motor
 * y este paquete no la conoce — ni debe, o dejaría de poder probarse con datos
 * inventados.
 *
 * ── LA COLUMNA QUE NO PUEDE ESTAR ───────────────────────────────────────────
 *
 * Hay una indicadora por etiqueta y otra para la clave, y todas juntas suman 1 en
 * cada alternativa. Esa dirección es constante entre alternativas, y en un logit
 * condicional lo constante **no está identificado**: se cancela en el cociente y
 * su coeficiente puede valer cualquier cosa. Por eso la primera etiqueta del
 * vocabulario no recibe columna y hace de referencia; todo lo demás se lee
 * respecto a ella.
 *
 * Las interacciones con la habilidad son lo que permite decir «este error engaña
 * a los principiantes pero no a los expertos», que es la mitad interesante del
 * doc 10.1. Sin ellas, el modelo sólo puede decir cuánto atrae cada error en
 * promedio, y el promedio mezcla a dos poblaciones que se comportan al revés.
 */
export function choiceDesign(
  vocabulary: readonly string[],
  opts: { abilityInteractions?: boolean; includeKey?: boolean } = {},
): ChoiceDesign {
  const withTheta = opts.abilityInteractions ?? true;
  // Por defecto la clave NO entra: el modelo es condicional a haber fallado (ver
  // la cabecera). Se deja activable porque el modelo de una sola etapa sigue
  // siendo comparable, y poder comparar es lo que descubrió que estaba mal.
  const withKey = opts.includeKey ?? false;
  const rest = vocabulary.slice(1);

  const names = [
    ...(withKey ? ['clave', 'clave×θ'] : []),
    ...rest.map((l) => `etq:${l}`),
    ...(withTheta ? rest.map((l) => `etq:${l}×θ`) : []),
    'distancia',
  ];

  return {
    names,
    size: names.length,
    encode(alternatives) {
      return alternatives.map((a) => {
        const esClave = a.label === null ? 1 : 0;
        const dummies = rest.map((l) => (a.label === l ? 1 : 0));
        return [
          ...(withKey ? [esClave, esClave * a.theta] : []),
          ...dummies,
          ...(withTheta ? dummies.map((d) => d * a.theta) : []),
          a.distance ?? 0,
        ];
      });
    },
  };
}
