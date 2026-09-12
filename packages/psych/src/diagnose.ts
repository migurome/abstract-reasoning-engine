/**
 * Diagnóstico por tipo de error (doc 08.6, doc 10.1).
 *
 * La pregunta que responde: de todo lo que este usuario ha fallado, ¿hay algún
 * tipo de error que cometa MÁS DE LO QUE LE CORRESPONDE? No «cuál falla más» —
 * eso lo contesta un recuento y la respuesta suele ser el error más frecuente
 * para todo el mundo, que no dice nada de nadie. La pregunta útil es en qué se
 * desvía de lo que su propia habilidad predice.
 *
 * Por eso el diagnóstico se apoya en el modelo de elección y no en frecuencias
 * crudas. El modelo ya sabe qué elegiría alguien de esa habilidad ante esas
 * opciones; lo que queda sin explicar es lo idiosincrásico, y eso es lo único que
 * merece contarse como «tu punto débil».
 *
 * La diferencia no es sutil. `RULE_INVERTED` atrae mucho a todo el mundo: quien
 * lo elija tres veces de diez no tiene ningún problema particular con las reglas
 * invertidas. Quien elija `WRONG_AXIS` dos veces cuando se esperaba media sí lo
 * tiene, aunque en bruto parezca un error menor.
 *
 * ── EL CONTRASTE ────────────────────────────────────────────────────────────
 *
 * Cada oportunidad de elegir una etiqueta es un ensayo Bernoulli con su propia
 * probabilidad, así que el total observado sigue una Poisson-binomial: la
 * esperanza es `Σ pᵢ` y la varianza `Σ pᵢ(1−pᵢ)`. De ahí sale una puntuación z
 * como las del doc 08.5, y con el mismo criterio — un usuario acumula decenas de
 * contrastes, así que el corte va en 2,5 y no en 2, o cualquiera saldría con
 * «puntos débiles» por puro ruido.
 */

export interface ChoiceRecord {
  /**
   * Etiqueta de error de cada alternativa considerada.
   *
   * Sólo distractores: el diagnóstico es condicional a haber fallado, igual que
   * el modelo de elección del que salen las probabilidades. Si aquí entrara la
   * clave, las desviaciones se mezclarían con la habilidad —alguien que falla
   * mucho «sobre-elige» todas las etiquetas— y el diagnóstico diría de todo el
   * mundo que tiene todos los sesgos.
   */
  readonly labels: readonly (string | null)[];
  /** Probabilidad que el modelo asigna a cada alternativa. */
  readonly probabilities: readonly number[];
  readonly chosen: number;
}

export interface LabelDiagnosis {
  readonly label: string;
  /** Veces que el usuario eligió esta etiqueta. */
  readonly observed: number;
  /** Veces que se esperaría de alguien así ante las mismas opciones. */
  readonly expected: number;
  readonly z: number;
  /** Veces que la etiqueta estuvo disponible. */
  readonly opportunities: number;
}

export interface Diagnosis {
  /** Errores analizados. Los aciertos no entran: no hay nada que diagnosticar. */
  readonly nErrors: number;
  /** Todas las etiquetas con datos, de la más sobre-elegida a la menos. */
  readonly labels: readonly LabelDiagnosis[];
  /** Las que superan el corte: los sesgos que se pueden afirmar. */
  readonly biases: readonly LabelDiagnosis[];
}

/** Corte de la puntuación z. Ver la cabecera: alto porque hay muchos contrastes. */
export const BIAS_Z = 2.5;

/**
 * Oportunidades mínimas para pronunciarse sobre una etiqueta.
 *
 * Igual que en la vigilancia de ítems, es un suelo de validez y no una reserva de
 * prudencia: por debajo, la aproximación normal a una Poisson-binomial con pocas
 * oportunidades no vale, y la z deja de significar lo que dice.
 */
export const MIN_OPPORTUNITIES = 8;

export function diagnose(records: readonly ChoiceRecord[]): Diagnosis {
  const observed = new Map<string, number>();
  const expected = new Map<string, number>();
  const variance = new Map<string, number>();
  const opportunities = new Map<string, number>();

  for (const r of records) {
    for (let k = 0; k < r.labels.length; k++) {
      const label = r.labels[k];
      if (label === null || label === undefined) continue;
      const p = r.probabilities[k] ?? 0;

      opportunities.set(label, (opportunities.get(label) ?? 0) + 1);
      expected.set(label, (expected.get(label) ?? 0) + p);
      variance.set(label, (variance.get(label) ?? 0) + p * (1 - p));
      if (k === r.chosen) observed.set(label, (observed.get(label) ?? 0) + 1);
    }
  }

  const labels: LabelDiagnosis[] = [...opportunities.keys()].map((label) => {
    const obs = observed.get(label) ?? 0;
    const exp = expected.get(label) ?? 0;
    const varianza = variance.get(label) ?? 0;
    return {
      label,
      observed: obs,
      expected: exp,
      opportunities: opportunities.get(label) ?? 0,
      z: varianza <= 1e-9 ? 0 : (obs - exp) / Math.sqrt(varianza),
    };
  }).sort((a, b) => b.z - a.z);

  return {
    nErrors: records.length,
    labels,
    biases: labels.filter((l) => l.z > BIAS_Z && l.opportunities >= MIN_OPPORTUNITIES),
  };
}
