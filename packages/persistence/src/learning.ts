/**
 * Los trabajos en lote de la fase 12: arranque en frío y elección de distractor.
 *
 * Mismo papel que `calibration.ts` para la fase 11 — costura entre la base de
 * datos y `psych`, sin ideas propias — y las mismas dos cautelas:
 *
 *   · Ninguno de los dos hace nada si no hay datos suficientes, y lo dice.
 *   · Ninguno de los dos escribe sobre lo que midió otro estimador. Lo calibrado
 *     vive en `item_irt`, lo predicho en `item_coldstart`, lo estructural en
 *     `exercises`. La selección las ordena por precedencia, y esa precedencia se
 *     puede leer porque las tres están en sitios distintos.
 *
 * El arranque en frío tiene además una tercera cautela, que es suya: **puede
 * concluir que no merece la pena**. Si el modelo con todas las características no
 * baja del error de la fórmula estructural sola en validación cruzada, no se
 * escribe ninguna predicción. Desplegarlo igualmente sería sustituir algo que
 * funciona por algo que no se ha demostrado mejor, que es la forma más común de
 * empeorar un sistema creyendo que se moderniza.
 */

import type { DatabaseSync } from 'node:sqlite';

import {
  choiceDesign, diagnose, eloToLogits, fitBest, fitChoice,
  type Diagnosis, type ChoiceObservation, type ChoiceRecord, type FitReport,
} from '@are/psych';

import { now } from './db.js';

// ─── Arranque en frío ───────────────────────────────────────────────────────

export interface ColdStartResult {
  readonly ran: boolean;
  readonly reason?: string;
  readonly nTrain: number;
  readonly nPredicted: number;
  readonly report: FitReport | null;
  /** Columnas más influyentes, con su nombre. Para devolver al generador. */
  readonly topFeatures: readonly { name: string; importance: number }[];
  readonly durationMs: number;
}

export interface ColdStartOptions {
  /** Ítems calibrados mínimos para intentar entrenar. */
  readonly minTrain?: number;
  /** Nombres de las columnas, en el orden en que se guardaron. */
  readonly featureNames: readonly string[];
  /** Índice de la columna con la dificultad estructural: la referencia. */
  readonly priorColumn: number;
  readonly apply?: boolean;
}

/**
 * Entrena la predicción de dificultad y la escribe para los ítems sin calibrar.
 *
 * `minTrain` por defecto en 40 no es un número redondo: por debajo de eso, cinco
 * pliegues de validación cruzada dejan ocho ítems por pliegue y la estimación del
 * error tiene más varianza que la diferencia que se quiere detectar. Es el mismo
 * razonamiento que el suelo de la vigilancia — un mínimo de validez, no de
 * prudencia.
 */
export function runColdStart(
  d: DatabaseSync, opts: ColdStartOptions,
): ColdStartResult {
  const minTrain = opts.minTrain ?? 40;
  const apply = opts.apply ?? true;
  const t0 = Date.now();

  const train = d.prepare(`
    SELECT e.id, e.features, i.b
    FROM exercises e
    JOIN item_irt i ON i.exercise_id = e.id
    WHERE e.features IS NOT NULL
  `).all() as Record<string, unknown>[];

  const vacio = { nTrain: train.length, nPredicted: 0, report: null, topFeatures: [], durationMs: Date.now() - t0 };

  if (train.length < minTrain) {
    return {
      ran: false,
      reason: `hacen falta al menos ${minTrain} ítems calibrados y hay ${train.length}`,
      ...vacio,
    };
  }

  // Sólo las filas cuyo vector tiene la longitud de HOY.
  //
  // Las características se guardan como JSON al generar el ítem, así que al añadir
  // una columna —la fase 13 añadió tres, para las instrucciones— el banco queda con
  // filas de dos longitudes distintas. La matriz de diseño saldría dentada y el
  // ajuste devolvería números sin avisar de nada, que es la peor forma de fallar
  // que tiene un modelo. Las filas viejas se ignoran hasta que se regeneren; si
  // quedan pocas, el trabajo lo dice y no entrena.
  const esperado = opts.featureNames.length;
  const usables = train
    .map((r) => ({ x: JSON.parse(r['features'] as string) as number[], b: Number(r['b']) }))
    .filter((r) => r.x.length === esperado);

  const obsoletas = train.length - usables.length;
  if (usables.length < minTrain) {
    return {
      ran: false,
      reason: `hacen falta al menos ${minTrain} ítems calibrados con ${esperado} columnas y hay `
        + `${usables.length}${obsoletas > 0 ? ` (${obsoletas} con un vector de otra versión)` : ''}`,
      ...vacio,
    };
  }

  const X = usables.map((r) => r.x);
  const y = usables.map((r) => r.b);
  const report = fitBest(X, y, opts.priorColumn);

  if (report.model === null) {
    return { ran: false, reason: 'el ajuste no convergió', ...vacio, report };
  }

  const importance = report.model.importance
    .map((v, j) => ({ name: opts.featureNames[j] ?? `col${j}`, importance: v }))
    .sort((a, b) => b.importance - a.importance)
    .slice(0, 10);

  if (!report.worthIt) {
    return {
      ran: true,
      reason: `el modelo (${report.cvRmse.toFixed(3)}) no mejora a la fórmula estructural `
        + `(${report.baselineRmse.toFixed(3)}): no se escriben predicciones`,
      nTrain: usables.length,
      nPredicted: 0,
      report,
      topFeatures: importance,
      durationMs: Date.now() - t0,
    };
  }

  // Sólo se predice para quien no tiene medición: una predicción nunca debe
  // pisar un dato.
  const pending = d.prepare(`
    SELECT e.id, e.features
    FROM exercises e
    LEFT JOIN item_irt i ON i.exercise_id = e.id
    WHERE e.features IS NOT NULL AND i.exercise_id IS NULL
  `).all() as Record<string, unknown>[];

  let runId: number | null = null;
  if (apply) {
    d.prepare(`
      INSERT INTO coldstart_runs (
        n_train, n_predicted, model, cv_rmse, baseline_rmse, worth_it, duration_ms, created_at
      ) VALUES (?,?,?,?,?,?,?,?)
    `).run(
      usables.length, pending.length, report.model.kind,
      report.cvRmse, report.baselineRmse, 1, Date.now() - t0, now(),
    );
    runId = Number((d.prepare('SELECT last_insert_rowid() AS id').get() as Record<string, unknown>)['id']);

    const ins = d.prepare(`
      INSERT INTO item_coldstart (exercise_id, b, model, run_id, fitted_at)
      VALUES (?,?,?,?,?)
      ON CONFLICT(exercise_id) DO UPDATE SET
        b = excluded.b, model = excluded.model, run_id = excluded.run_id,
        fitted_at = excluded.fitted_at
    `);
    const stamp = now();
    for (const row of pending) {
      const f = JSON.parse(row['features'] as string) as number[];
      ins.run(row['id'] as string, report.model.predict(f), report.model.kind, runId, stamp);
    }
  }

  return {
    ran: true,
    nTrain: usables.length,
    nPredicted: apply ? pending.length : 0,
    report,
    topFeatures: importance,
    durationMs: Date.now() - t0,
  };
}

// ─── Elección de distractor ─────────────────────────────────────────────────

export interface ChoiceResult {
  readonly ran: boolean;
  readonly reason?: string;
  readonly nChoices: number;
  readonly coefficients: readonly { name: string; beta: number; se: number; odds: number }[];
  readonly logLik: number;
  readonly converged: boolean;
  readonly durationMs: number;
  readonly runId: number | null;
}

/**
 * Lee las elecciones ERRÓNEAS en formato de logit condicional.
 *
 * Sólo respuestas incorrectas, y sólo compitiendo entre distractores: el modelo
 * es condicional a haber fallado (ver la cabecera de `choice.ts`). La primera
 * etapa —acertar o no— ya la modela el IRT de la fase 11, y mejor.
 *
 * Una fila de `attempts` sólo guarda qué opción se eligió; las alternativas que
 * había hay que reconstruirlas del ejercicio. Es la razón por la que `options` se
 * guarda entero en vez de sólo la clave: sin las etiquetas de error de las cuatro
 * opciones descartadas no hay modelo de elección posible, sólo un recuento de
 * aciertos.
 */
function readChoices(
  d: DatabaseSync, vocabulary: readonly string[], userKey?: string,
): { data: ChoiceObservation[]; records: ChoiceRecord[] } {
  const design = choiceDesign(vocabulary);
  const rows = d.prepare(`
    SELECT a.user_key, a.chosen_idx, a.theta_at, e.options, e.key_index
    FROM attempts a
    JOIN exercises e ON e.id = a.exercise_id
    WHERE a.abandoned = 0 AND a.chosen_idx IS NOT NULL AND a.is_correct = 0
      ${userKey === undefined ? '' : 'AND a.user_key = ?'}
  `).all(...(userKey === undefined ? [] : [userKey])) as Record<string, unknown>[];

  const data: ChoiceObservation[] = [];
  const records: ChoiceRecord[] = [];

  for (const r of rows) {
    const options = JSON.parse(r['options'] as string) as { errorLabel: string | null }[];
    const chosen = Number(r['chosen_idx']);
    const key = Number(r['key_index']);
    if (chosen < 0 || chosen >= options.length || chosen === key) continue;

    // Se quitan la clave y cualquier opción sin etiqueta: lo que compite son los
    // errores, y un error sin nombre no aporta nada que se pueda interpretar.
    const idx: number[] = [];
    for (let i = 0; i < options.length; i++) {
      if (i !== key && (options[i]?.errorLabel ?? null) !== null) idx.push(i);
    }
    const pos = idx.indexOf(chosen);
    if (pos < 0 || idx.length < 2) continue;

    const theta = eloToLogits(Number(r['theta_at'] ?? 1200));
    const labels = idx.map((i) => options[i]?.errorLabel ?? null);
    const alternatives = design.encode(labels.map((label) => ({ label, theta })));

    data.push({ alternatives, chosen: pos });
    records.push({ labels, probabilities: [], chosen: pos });
  }
  return { data, records };
}

export function runChoiceModel(
  d: DatabaseSync, vocabulary: readonly string[],
  opts: { minChoices?: number; apply?: boolean } = {},
): ChoiceResult {
  const minChoices = opts.minChoices ?? 500;
  const apply = opts.apply ?? true;
  const t0 = Date.now();

  const design = choiceDesign(vocabulary);
  const { data } = readChoices(d, vocabulary);

  if (data.length < minChoices) {
    return {
      ran: false,
      reason: `hacen falta al menos ${minChoices} elecciones y hay ${data.length}`,
      nChoices: data.length, coefficients: [], logLik: 0, converged: false,
      durationMs: Date.now() - t0, runId: null,
    };
  }

  const fit = fitChoice(data, design.size);
  if (fit === null) {
    return {
      ran: false, reason: 'el ajuste no convergió', nChoices: data.length,
      coefficients: [], logLik: 0, converged: false,
      durationMs: Date.now() - t0, runId: null,
    };
  }

  const coefficients = design.names.map((name, j) => ({
    name,
    beta: fit.beta[j] as number,
    se: fit.se[j] as number,
    odds: Math.exp(fit.beta[j] as number),
  }));

  let runId: number | null = null;
  if (apply) {
    d.prepare(`
      INSERT INTO choice_runs (n_choices, log_lik, converged, duration_ms, created_at)
      VALUES (?,?,?,?,?)
    `).run(data.length, fit.logLik, fit.converged ? 1 : 0, Date.now() - t0, now());
    runId = Number((d.prepare('SELECT last_insert_rowid() AS id').get() as Record<string, unknown>)['id']);

    const ins = d.prepare(
      'INSERT INTO choice_coefficients (run_id, name, beta, se) VALUES (?,?,?,?)',
    );
    for (const c of coefficients) {
      ins.run(runId, c.name, c.beta, Number.isFinite(c.se) ? c.se : null);
    }
  }

  return {
    ran: true,
    nChoices: data.length,
    coefficients,
    logLik: fit.logLik,
    converged: fit.converged,
    durationMs: Date.now() - t0,
    runId,
  };
}

// ─── Diagnóstico de un usuario ──────────────────────────────────────────────

/**
 * En qué se equivoca este usuario más de lo que le corresponde.
 *
 * Necesita el modelo de elección porque la pregunta no es «qué falla más» —eso lo
 * contesta un recuento y suele dar el error más atractivo para todo el mundo—
 * sino en qué se desvía de lo que su propia habilidad predice.
 */
export function diagnoseUser(
  d: DatabaseSync, userKey: string, vocabulary: readonly string[],
): Diagnosis | null {
  const design = choiceDesign(vocabulary);
  const { data } = readChoices(d, vocabulary);
  if (data.length === 0) return null;

  const fit = fitChoice(data, design.size);
  if (fit === null) return null;

  const suyas = readChoices(d, vocabulary, userKey);
  const records: ChoiceRecord[] = suyas.data.map((obs, i) => ({
    labels: (suyas.records[i] as ChoiceRecord).labels,
    probabilities: fit.predict(obs.alternatives),
    chosen: obs.chosen,
  }));

  return diagnose(records);
}
