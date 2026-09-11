/**
 * Capa de persistencia (doc 09).
 *
 * Implementada sobre `node:sqlite`, integrado en Node 22: cero dependencias y SQL
 * explícito. El doc 09 especifica PostgreSQL para producción; la desviación es
 * deliberada y está contenida: el SQL se mantiene cerca del DDL de Postgres y
 * NINGÚN consumidor ve SQL, sólo las funciones de este módulo. Migrar significa
 * reescribir este fichero, no la aplicación.
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA_SQL } from './schema.js';

export interface StoredExercise {
  id: string;
  seed: string;
  engineVersion: string;
  familyId: string;
  config: unknown;
  program: unknown;
  board: unknown;
  visualRows: unknown;
  unknownIndex: number;
  prompt: string;
  options: unknown;
  keyIndex: number;
  derivation: unknown;
  contentHash: string;
  qualityScore: number;
  ambiguityScore: number;
  difficultyPrior: number;
  ruleSignature: string;
  nRules: number;
  mdlMin: number;
  mdlIntended: number;
  mdlIntendedRules: number;
  mdlActiveMin: number;
  visualComplexity: number;
  elo: number;
  eloN: number;
  status: string;
  createdAt: string;
}

let db: DatabaseSync | null = null;

export function getDb(path = process.env['ARE_DB'] ?? 'data/are.db'): DatabaseSync {
  if (db !== null) return db;
  mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec(SCHEMA_SQL);
  return db;
}

/** Sólo para tests: base en memoria, aislada. */
export function openMemoryDb(): DatabaseSync {
  const mem = new DatabaseSync(':memory:');
  mem.exec(SCHEMA_SQL);
  return mem;
}

const now = (): string => new Date().toISOString();

// ─── Ejercicios ─────────────────────────────────────────────────────────────

export interface SaveExerciseInput {
  id: string;
  seed: string;
  engineVersion: string;
  familyId: string;
  config: unknown;
  program: unknown;
  board: unknown;
  visualRows: unknown;
  unknownIndex: number;
  prompt: string;
  options: unknown;
  keyIndex: number;
  derivation: unknown;
  contentHash: string;
  qualityScore: number;
  ambiguityScore: number;
  difficultyPrior: number;
  ruleSignature: string;
  nRules: number;
  mdlMin: number;
  mdlIntended: number;
  mdlIntendedRules: number;
  mdlActiveMin: number;
  visualComplexity: number;
  rules: { bindingIdx: number; ruleId: string; channel: string; axis: string; params: unknown; eliminates: number[] }[];
}

export function saveExercise(d: DatabaseSync, x: SaveExerciseInput): void {
  // Elo inicial derivado de la dificultad estructural: resuelve el arranque en
  // frío (doc 08.4). Un ítem nuevo no empieza en el vacío, empieza en su
  // predicción estructural y se corrige con datos.
  const elo = 800 + x.difficultyPrior * 120;

  d.prepare(`
    INSERT OR IGNORE INTO exercises (
      id, seed, engine_version, family_id, config, program, board,
      visual_rows, unknown_index, prompt, options,
      key_index, derivation, content_hash, quality_score, ambiguity_score,
      difficulty_prior, rule_signature, n_rules, mdl_min, mdl_intended,
      mdl_intended_rules, mdl_active_min,
      visual_complexity, elo, elo_n, status, created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,'published',?)
  `).run(
    x.id, x.seed, x.engineVersion, x.familyId,
    JSON.stringify(x.config), JSON.stringify(x.program),
    JSON.stringify(x.board),
    JSON.stringify(x.visualRows), x.unknownIndex, x.prompt,
    JSON.stringify(x.options),
    x.keyIndex, JSON.stringify(x.derivation), x.contentHash,
    x.qualityScore, x.ambiguityScore, x.difficultyPrior, x.ruleSignature,
    x.nRules, x.mdlMin, x.mdlIntended, x.mdlIntendedRules, x.mdlActiveMin,
    x.visualComplexity, elo, now(),
  );

  const ins = d.prepare(`
    INSERT OR IGNORE INTO exercise_rules (exercise_id, binding_idx, rule_id, channel, axis, params, eliminates)
    VALUES (?,?,?,?,?,?,?)
  `);
  for (const r of x.rules) {
    ins.run(x.id, r.bindingIdx, r.ruleId, r.channel, r.axis, JSON.stringify(r.params), JSON.stringify(r.eliminates));
  }
}

function rowToExercise(r: Record<string, unknown>): StoredExercise {
  return {
    id: r['id'] as string,
    seed: r['seed'] as string,
    engineVersion: r['engine_version'] as string,
    familyId: r['family_id'] as string,
    config: JSON.parse(r['config'] as string),
    program: JSON.parse(r['program'] as string),
    board: JSON.parse(r['board'] as string),
    visualRows: JSON.parse(r['visual_rows'] as string),
    unknownIndex: Number(r['unknown_index']),
    prompt: r['prompt'] as string,
    options: JSON.parse(r['options'] as string),
    keyIndex: Number(r['key_index']),
    derivation: JSON.parse(r['derivation'] as string),
    contentHash: r['content_hash'] as string,
    qualityScore: Number(r['quality_score']),
    ambiguityScore: Number(r['ambiguity_score']),
    difficultyPrior: Number(r['difficulty_prior']),
    ruleSignature: r['rule_signature'] as string,
    nRules: Number(r['n_rules']),
    mdlMin: Number(r['mdl_min']),
    mdlIntended: Number(r['mdl_intended']),
    mdlIntendedRules: Number(r['mdl_intended_rules']),
    mdlActiveMin: Number(r['mdl_active_min']),
    visualComplexity: Number(r['visual_complexity']),
    elo: Number(r['elo']),
    eloN: Number(r['elo_n']),
    status: r['status'] as string,
    createdAt: r['created_at'] as string,
  };
}

export function getExercise(d: DatabaseSync, id: string): StoredExercise | null {
  const r = d.prepare('SELECT * FROM exercises WHERE id = ?').get(id);
  return r === undefined ? null : rowToExercise(r as Record<string, unknown>);
}

/**
 * ¿Existe ya un ejercicio con este contenido, venga de la seed que venga?
 *
 * El índice sobre `content_hash` llevaba desde la fase 5 escrito, creado y sin
 * consultar: el doc 09 decía que el banco era «caché verificable por content_hash»
 * y nada lo verificaba. Ahora la unicidad la impone la base y esto permite además
 * contarlo, que es lo que hace medible el riesgo de repetir ejercicios.
 */
export function contentExists(d: DatabaseSync, contentHash: string): boolean {
  const r = d.prepare('SELECT 1 AS x FROM exercises WHERE content_hash = ? LIMIT 1').get(contentHash);
  return r !== undefined;
}

export function countExercises(d: DatabaseSync, familyId?: string): number {
  const r = familyId === undefined
    ? d.prepare("SELECT count(*) AS n FROM exercises WHERE status = 'published'").get()
    : d.prepare("SELECT count(*) AS n FROM exercises WHERE status = 'published' AND family_id = ?").get(familyId);
  return Number((r as Record<string, unknown>)['n'] ?? 0);
}

/**
 * Selección adaptativa (doc 10.2): el ítem más informativo para una habilidad `theta`
 * es el de dificultad más próxima. Con un modelo IRT sería el máximo de la
 * información de Fisher; con Elo, su equivalente es |elo - theta| mínimo.
 * No hace falta aprendizaje por refuerzo para esto: es una fórmula cerrada.
 *
 * `exclude` evita reexponer ítems ya vistos en la sesión (riesgo R9).
 */
/**
 * El ítem más informativo es el de dificultad más cercana a la habilidad estimada.
 *
 * El desempate es ALEATORIO a propósito. Sin él, el orden lo fijaba SQLite y era
 * idéntico para dos usuarios con la misma habilidad; peor aún, los ítems con el
 * mismo Elo se servían siempre en el mismo orden, así que unos acumulaban todos
 * los intentos y otros no recibían ninguno — y un ítem que nunca se sirve nunca
 * corrige su Elo inicial.
 */
export function pickForAbility(
  d: DatabaseSync, theta: number, exclude: readonly string[], limit = 1,
): StoredExercise[] {
  const placeholders = exclude.map(() => '?').join(',');
  const sql = `
    SELECT * FROM exercises
    WHERE status = 'published'
      ${exclude.length > 0 ? `AND id NOT IN (${placeholders})` : ''}
    ORDER BY abs(elo - ?) ASC, RANDOM()
    LIMIT ?`;
  const rows = d.prepare(sql).all(...exclude, theta, limit);
  return (rows as Record<string, unknown>[]).map(rowToExercise);
}

/**
 * Cola de revisión: lo más sospechoso primero, pero SIN dejar familias fuera.
 *
 * La ordenación global por calidad ascendente parecía obviamente correcta —el
 * revisor es el recurso caro y hay que gastarlo en lo peor— hasta que se midió la
 * calidad por familia. Los ítems conjuntistas puntúan 95 casi sin varianza, así que
 * con veinte huecos y cinco familias un ordenamiento global los deja **siempre**
 * fuera: la familia entera no se revisaría nunca.
 *
 * Que una familia puntúe alto no es prueba de que esté bien; es, como mucho, prueba
 * de que las penalizaciones que se le aplican no la discriminan. Esa es justamente
 * la hipótesis que un revisor humano tiene que poder falsar.
 *
 * Así que se reparte por familias con `ROW_NUMBER` y dentro de cada una se ordena
 * por calidad ascendente: el resultado sigue siendo «lo más sospechoso primero»,
 * pero de cada cosa.
 */
export function listForReview(d: DatabaseSync, limit = 50): StoredExercise[] {
  const rows = d.prepare(`
    WITH ranked AS (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY family_id ORDER BY quality_score ASC, ambiguity_score DESC
      ) AS rk
      FROM exercises
    )
    SELECT * FROM ranked
    ORDER BY rk ASC, quality_score ASC, ambiguity_score DESC
    LIMIT ?`).all(limit);
  return (rows as Record<string, unknown>[]).map(rowToExercise);
}

/**
 * Reparto del banco por firma de reglas: la medida del riesgo R9 (sobreexposición).
 *
 * `rule_signature` se escribía y se indexaba desde la fase 5 y **no se consultaba
 * nunca**, así que el riesgo se daba por mitigado sin medirlo. Al medirlo resultó
 * ser grande: en `grid3x3` una sola firma cubría el 30 % del banco y sólo había 26
 * firmas distintas en 200 ítems; en `setgrid` sólo existen cuatro firmas posibles,
 * una por operador.
 *
 * Importa porque un usuario que practique veinte matrices se encontrará la misma
 * lógica en seis de ellas, y entonces el banco mide memoria de patrones en vez de
 * razonamiento.
 */
export interface SignatureShare {
  readonly familyId: string;
  readonly signature: string;
  readonly n: number;
  readonly share: number;
}

export function signatureShares(d: DatabaseSync, familyId?: string): SignatureShare[] {
  const rows = d.prepare(`
    SELECT family_id, rule_signature, COUNT(*) AS n,
           COUNT(*) * 1.0 / SUM(COUNT(*)) OVER (PARTITION BY family_id) AS share
    FROM exercises
    WHERE status = 'published' ${familyId === undefined ? '' : 'AND family_id = ?'}
    GROUP BY family_id, rule_signature
    ORDER BY family_id, n DESC`).all(...(familyId === undefined ? [] : [familyId]));

  return (rows as Record<string, unknown>[]).map((r) => ({
    familyId: r['family_id'] as string,
    signature: r['rule_signature'] as string,
    n: Number(r['n']),
    share: Number(r['share']),
  }));
}

/** Cuántos ítems publicados comparten ya esta firma dentro de su familia. */
export function countBySignature(d: DatabaseSync, familyId: string, signature: string): number {
  const r = d.prepare(`
    SELECT COUNT(*) AS n FROM exercises
    WHERE status = 'published' AND family_id = ? AND rule_signature = ?`)
    .get(familyId, signature) as Record<string, unknown> | undefined;
  return r === undefined ? 0 : Number(r['n']);
}

// ─── Habilidad y Elo ────────────────────────────────────────────────────────

export function getAbility(d: DatabaseSync, userKey: string, scope = 'global'): { theta: number; n: number } {
  const r = d.prepare('SELECT theta, n_attempts FROM user_ability WHERE user_key = ? AND scope = ?')
    .get(userKey, scope) as Record<string, unknown> | undefined;
  return r === undefined
    ? { theta: 1200, n: 0 }
    : { theta: Number(r['theta']), n: Number(r['n_attempts']) };
}

function setAbility(d: DatabaseSync, userKey: string, scope: string, theta: number, n: number): void {
  d.prepare(`
    INSERT INTO user_ability (user_key, scope, theta, n_attempts, updated_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(user_key, scope) DO UPDATE SET theta = ?, n_attempts = ?, updated_at = ?
  `).run(userKey, scope, theta, n, now(), theta, n, now());
}

/**
 * Actualización Elo online (doc 08.4, fase B).
 *
 * Elo no es un parche a la espera del "modelo de verdad": es el modelo de Rasch
 * (IRT 1PL) en su forma incremental por descenso de gradiente. Cuesta O(1) por
 * intento, no necesita reentrenamiento y converge al mismo sitio.
 */
export function updateElo(
  d: DatabaseSync, userKey: string, exerciseId: string, correct: boolean,
): { theta: number; itemElo: number; expected: number } {
  const ab = getAbility(d, userKey);
  const ex = getExercise(d, exerciseId);
  if (ex === null) return { theta: ab.theta, itemElo: 1200, expected: 0.5 };

  const expected = 1 / (1 + Math.pow(10, (ex.elo - ab.theta) / 400));
  const result = correct ? 1 : 0;

  const kUser = ab.n < 30 ? 40 : 20;
  const kItem = ex.eloN < 50 ? 30 : 10;

  const theta = ab.theta + kUser * (result - expected);
  const itemElo = ex.elo - kItem * (result - expected);

  setAbility(d, userKey, 'global', theta, ab.n + 1);
  d.prepare('UPDATE exercises SET elo = ?, elo_n = elo_n + 1 WHERE id = ?').run(itemElo, exerciseId);

  return { theta, itemElo, expected };
}

// ─── Intentos ───────────────────────────────────────────────────────────────

export interface AttemptInput {
  userKey: string;
  sessionId: string;
  exerciseId: string;
  chosenIdx: number | null;
  isCorrect: boolean | null;
  latencyMs: number | null;
  nChanges: number;
  abandoned: boolean;
  errorLabel: string | null;
  positionInSet: number | null;
  engineVersion: string;
}

export function recordAttempt(d: DatabaseSync, a: AttemptInput): { theta: number; expected: number } {
  const ab = getAbility(d, a.userKey);
  const ex = getExercise(d, a.exerciseId);

  d.prepare(`
    INSERT INTO attempts (
      user_key, session_id, exercise_id, chosen_idx, is_correct, latency_ms,
      n_changes, abandoned, error_label, theta_at, difficulty_at,
      position_in_set, engine_version, created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    a.userKey, a.sessionId, a.exerciseId, a.chosenIdx,
    a.isCorrect === null ? null : a.isCorrect ? 1 : 0,
    a.latencyMs, a.nChanges, a.abandoned ? 1 : 0, a.errorLabel,
    ab.theta, ex?.difficultyPrior ?? null, a.positionInSet, a.engineVersion, now(),
  );

  if (a.abandoned || a.isCorrect === null) return { theta: ab.theta, expected: 0.5 };
  const r = updateElo(d, a.userKey, a.exerciseId, a.isCorrect);
  return { theta: r.theta, expected: r.expected };
}

// ─── Estadísticos de ítem (doc 08.5) ────────────────────────────────────────

export interface ItemStats {
  n: number;
  pCorrect: number;
  medianMs: number;
  abandonRate: number;
  /** Correlación acierto-habilidad: proxy de discriminación. Baja o negativa
   *  es la firma empírica de un ítem defectuoso. */
  /** `null` = aún no se puede saber (pocos intentos, o todos con la misma habilidad). */
  rPbis: number | null;
  optionCounts: number[];
}

export function itemStats(d: DatabaseSync, exerciseId: string, nOptions = 5): ItemStats {
  const rows = d.prepare(`
    SELECT chosen_idx, is_correct, latency_ms, abandoned, theta_at
    FROM attempts WHERE exercise_id = ?`).all(exerciseId) as Record<string, unknown>[];

  const answered = rows.filter((r) => r['chosen_idx'] !== null);
  const n = answered.length;
  const optionCounts = new Array<number>(nOptions).fill(0);
  for (const r of answered) {
    const i = Number(r['chosen_idx']);
    if (i >= 0 && i < nOptions) optionCounts[i] = (optionCounts[i] as number) + 1;
  }

  const correct = answered.map((r) => Number(r['is_correct'] ?? 0));
  const thetas = answered.map((r) => Number(r['theta_at'] ?? 1200));
  const lat = answered.map((r) => Number(r['latency_ms'] ?? 0)).sort((a, b) => a - b);

  return {
    n,
    pCorrect: n === 0 ? 0 : correct.reduce((a, b) => a + b, 0) / n,
    medianMs: n === 0 ? 0 : (lat[Math.floor(n / 2)] as number),
    abandonRate: rows.length === 0 ? 0 : rows.filter((r) => Number(r['abandoned']) === 1).length / rows.length,
    rPbis: pearson(correct, thetas),
    optionCounts,
  };
}

function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = (xs[i] as number) - mx;
    const b = (ys[i] as number) - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  // Varianza nula significa SIN INFORMACIÓN, no discriminación nula. Devolver 0
  // hacía que el panel de revisión acusara de «doble solución» a cualquier ítem
  // contestado por cinco usuarios nuevos, que tienen todos la misma habilidad
  // inicial. Es una acusación falsa que manda al revisor a buscar un defecto
  // inexistente, y `null` es la única respuesta honesta.
  return den === 0 ? null : num / den;
}

/** Distribución de errores por etiqueta: base del diagnóstico personalizado. */
export function errorProfile(d: DatabaseSync, userKey: string): { label: string; n: number }[] {
  const rows = d.prepare(`
    SELECT error_label AS label, count(*) AS n
    FROM attempts
    WHERE user_key = ? AND is_correct = 0 AND error_label IS NOT NULL
    GROUP BY error_label ORDER BY n DESC`).all(userKey) as Record<string, unknown>[];
  return rows.map((r) => ({ label: r['label'] as string, n: Number(r['n']) }));
}

// ─── Revisión y telemetría ──────────────────────────────────────────────────

export function saveReview(
  d: DatabaseSync, exerciseId: string, reviewerKey: string, verdict: string, notes: string | null,
): void {
  d.prepare('INSERT INTO reviews (exercise_id, reviewer_key, verdict, notes, created_at) VALUES (?,?,?,?,?)')
    .run(exerciseId, reviewerKey, verdict, notes, now());

  // Un veredicto descalificatorio retira el ítem de circulación de inmediato.
  if (verdict === 'ambiguous' || verdict === 'logic_error' || verdict === 'visual_defect') {
    d.prepare("UPDATE exercises SET status = 'quarantined', status_reason = ? WHERE id = ?")
      .run(`revisión humana: ${verdict}`, exerciseId);
  }
}

export function reviewsFor(d: DatabaseSync, exerciseId: string): { verdict: string; notes: string | null }[] {
  const rows = d.prepare('SELECT verdict, notes FROM reviews WHERE exercise_id = ? ORDER BY id DESC')
    .all(exerciseId) as Record<string, unknown>[];
  return rows.map((r) => ({ verdict: r['verdict'] as string, notes: (r['notes'] ?? null) as string | null }));
}

export function saveGenerationRun(
  d: DatabaseSync,
  run: { baseSeed: string; config: unknown; engineVersion: string; nAttempted: number; nAccepted: number; rejectReasons: unknown; durationMs: number },
): void {
  d.prepare(`
    INSERT INTO generation_runs (base_seed, config, engine_version, n_attempted, n_accepted, reject_reasons, duration_ms, created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(
    run.baseSeed, JSON.stringify(run.config), run.engineVersion,
    run.nAttempted, run.nAccepted, JSON.stringify(run.rejectReasons), run.durationMs, now(),
  );
}

export function generationSummary(d: DatabaseSync): { attempted: number; accepted: number; reasons: Record<string, number> } {
  const rows = d.prepare('SELECT n_attempted, n_accepted, reject_reasons FROM generation_runs').all() as Record<string, unknown>[];
  const reasons: Record<string, number> = {};
  let attempted = 0, accepted = 0;
  for (const r of rows) {
    attempted += Number(r['n_attempted']);
    accepted += Number(r['n_accepted']);
    const rr = JSON.parse(r['reject_reasons'] as string) as Record<string, number>;
    for (const [k, v] of Object.entries(rr)) reasons[k] = (reasons[k] ?? 0) + v;
  }
  return { attempted, accepted, reasons };
}
