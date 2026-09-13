/**
 * Capa de persistencia (doc 09).
 *
 * Implementada sobre `node:sqlite`, integrado en Node 22: cero dependencias y SQL
 * explícito. El doc 09 especifica PostgreSQL para producción; la desviación es
 * deliberada y está contenida: el SQL se mantiene cerca del DDL de Postgres y
 * NINGÚN consumidor ve SQL, sólo las funciones de este módulo. Migrar significa
 * reescribir este fichero, no la aplicación.
 */

import type { LocalizedText } from '@are/engine';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ELO_PER_LOGIT, eloToLogits, pickMostInformative, rankByInformation,
  type Candidate, type ItemParams,
  type ObservedAttempt as PsychAttempt, type Response as PsychResponse,
} from '@are/psych';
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
  prompt: LocalizedText;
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

export const now = (): string => new Date().toISOString();

/**
 * El mapeo de `Exercise` a fila del banco. Se reexporta desde aquí porque `db.ts`
 * es el punto de entrada del paquete y quien guarda un ejercicio no tiene por qué
 * saber en qué fichero está.
 */
export { toSaveInput } from './store.js';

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
  prompt: LocalizedText;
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
  /** Vector de características del ADN (doc 08.4 fase D). Ver el DDL. */
  features?: readonly number[];
  rules: { bindingIdx: number; ruleId: string; channel: string; axis: string; params: unknown; eliminates: number[] }[];
}

/**
 * Enunciado de una fila, tolerando las filas ANTERIORES al bilingüe.
 *
 * Una fila vieja guarda el enunciado como texto plano en español. Traducirla
 * aquí es imposible y copiar el español en el hueco del inglés sería peor que
 * dejarlo vacío: el exportador comprueba que los dos idiomas tengan texto y una
 * copia silenciosa pasaría esa comprobación enseñando español a quien practica
 * en inglés. Se deja el hueco vacío, que es lo que de verdad hay, y quien lo
 * consuma decide — el exportador, por ejemplo, se niega a exportarla.
 */
function readPrompt(raw: unknown): LocalizedText {
  const s = String(raw ?? '');
  if (!s.startsWith('{')) return { es: s, en: '' };
  try {
    const parsed = JSON.parse(s) as Partial<LocalizedText>;
    return { es: String(parsed.es ?? ''), en: String(parsed.en ?? '') };
  } catch {
    return { es: s, en: '' };
  }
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
      visual_complexity, features, elo, elo_n, status, created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,'published',?)
  `).run(
    x.id, x.seed, x.engineVersion, x.familyId,
    JSON.stringify(x.config), JSON.stringify(x.program),
    JSON.stringify(x.board),
    JSON.stringify(x.visualRows), x.unknownIndex, JSON.stringify(x.prompt),
    JSON.stringify(x.options),
    x.keyIndex, JSON.stringify(x.derivation), x.contentHash,
    x.qualityScore, x.ambiguityScore, x.difficultyPrior, x.ruleSignature,
    x.nRules, x.mdlMin, x.mdlIntended, x.mdlIntendedRules, x.mdlActiveMin,
    x.visualComplexity,
    x.features === undefined ? null : JSON.stringify(x.features),
    elo, now(),
  );

  const ins = d.prepare(`
    INSERT OR IGNORE INTO exercise_rules (exercise_id, binding_idx, rule_id, channel, axis, params, eliminates)
    VALUES (?,?,?,?,?,?,?)
  `);
  for (const r of x.rules) {
    ins.run(x.id, r.bindingIdx, r.ruleId, r.channel, r.axis, JSON.stringify(r.params), JSON.stringify(r.eliminates));
  }
}

/**
 * Textos de opciones y derivación de las filas ANTERIORES al bilingüe.
 *
 * Mismo criterio que `readPrompt`: la fila vieja trae una cadena en español y se
 * lee como `{ es, en: '' }`. Sin esto la web —que ahora lee `texto.es`— habría
 * pintado en blanco las explicaciones de toda la base existente, porque sobre una
 * cadena `.es` es `undefined`. Ningún tipo lo habría avisado: estas dos columnas
 * se leen como `unknown` y cada consumidor las convierte a su forma.
 */
function legacyText(v: unknown): unknown {
  return typeof v === 'string' ? { es: v, en: '' } : v;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readOptions(raw: unknown): unknown {
  if (!Array.isArray(raw)) return raw;
  return raw.map((o) => (isRecord(o) && 'explanation' in o
    ? { ...o, explanation: legacyText(o['explanation']) }
    : o));
}

function readDerivation(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const texts = (xs: unknown): unknown => (Array.isArray(xs)
    ? xs.map((x) => (isRecord(x) ? { ...x, text: legacyText(x['text']) } : x))
    : xs);
  return { ...raw, reasons: texts(raw['reasons']), whyNot: texts(raw['whyNot']) };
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
    prompt: readPrompt(r['prompt']),
    options: readOptions(JSON.parse(r['options'] as string)),
    keyIndex: Number(r['key_index']),
    derivation: readDerivation(JSON.parse(r['derivation'] as string)),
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
 * Selección adaptativa por MÁXIMA INFORMACIÓN DE FISHER (doc 10.2, fase 11).
 *
 * Antes se elegía por `|elo − θ|` mínimo, que es la respuesta correcta mientras
 * todos los ítems discriminen igual. En cuanto se estima `a`, deja de serlo: un
 * ítem de pendiente alta algo desviado del blanco informa más que uno plano justo
 * encima. La regla vieja no podía ver esa diferencia porque no tenía dónde
 * guardarla; ahora `item_irt` la guarda.
 *
 * Se hace en dos pasos, y el primero existe por una razón de escala, no de
 * conveniencia. La información de Fisher no es monótona en ninguna columna, así
 * que no hay índice que la ordene: calcularla en SQL obligaría a recorrer el
 * banco entero en cada entrega. El primer paso usa el índice para traerse una
 * VENTANA de candidatos por cercanía de dificultad —que sí es indexable y es una
 * buena aproximación de por dónde anda el máximo— y el segundo los ordena bien.
 *
 * Un ítem sin calibrar no toma otro camino: entra como un 2PL con `a = 1` y `b`
 * leído de su Elo. Elo es Rasch, y Rasch es 2PL con la pendiente fijada.
 */

/** Cuántos candidatos trae la ventana por cada ítem pedido. */
const WINDOW_FACTOR = 40;

/**
 * Cuántos de los mejores entran en el sorteo (método «randomesque»).
 *
 * Sin sorteo, los ítems de discriminación alta cerca de la habilidad media se
 * servirían a todo el mundo y el resto no se serviría nunca. Eso es el riesgo R9
 * en la entrega, y además se muerde la cola: un ítem que no se sirve no acumula
 * respuestas, no se calibra, conserva `a = 1` y nunca compite.
 */
const TOP_M = 5;

/**
 * Fracción de entregas dedicadas a EXPLORAR en vez de a medir.
 *
 * Medido sobre una cohorte simulada de 900 usuarios y 23.400 respuestas, sin esto
 * se servían 48 de los 86 ítems del banco: la mitad no se entregó nunca. Y lo
 * grave no era la cobertura sino a quién le tocaba quedarse fuera. Un ítem con
 * doble solución recibió 5 respuestas de 23.400, así que la vigilancia no pudo
 * juzgarlo — y lo que lo apartó fue precisamente su defecto: como los usuarios
 * buenos lo fallan, su Elo sube, parece durísimo, y deja de parecerse a la
 * habilidad de nadie. El ítem corrupto se esconde solo.
 *
 * Es el problema de bandits que el doc 10.2 dejó apuntado: explotar (servir lo
 * informativo) contra explorar (acumular datos donde no los hay). La solución
 * estándar es reservar una fracción de las entregas para lo menos observado, y es
 * barata: cuesta algo de precisión en unas pocas entregas y es lo único que hace
 * que la vigilancia tenga de qué hablar.
 */
const EXPLORE_RATE = 0.15;

/** Respuestas a partir de las cuales un ítem ya no necesita que se le explore. */
const CALIBRATION_TARGET = 250;

/** Una entrega de exploración: el ítem menos observado que quede disponible. */
function pickUnderExposed(
  d: DatabaseSync, exclude: readonly string[], random: () => number,
): Record<string, unknown> | null {
  const placeholders = exclude.map(() => '?').join(',');
  // Se traen los menos observados y el desempate se hace AQUÍ, no con RANDOM()
  // de SQL, para que la fuente de azar sea una sola y se pueda inyectar. Con el
  // sorteo dentro de la consulta, `npm run cohorte` daba números distintos en
  // cada pasada —el error medido saltaba de 0,53 a 0,66— y esos números estaban
  // publicados en los documentos como si fueran mediciones.
  const rows = d.prepare(`
    SELECT e.*, i.a AS irt_a, i.b AS irt_b, i.c AS irt_c, c.b AS cold_b
    FROM exercises e
    LEFT JOIN item_irt i ON i.exercise_id = e.id
    LEFT JOIN item_coldstart c ON c.exercise_id = e.id
    WHERE e.status = 'published' AND e.elo_n < ?
      ${exclude.length > 0 ? `AND e.id NOT IN (${placeholders})` : ''}
    ORDER BY e.elo_n ASC
    LIMIT 24
  `).all(CALIBRATION_TARGET, ...exclude) as Record<string, unknown>[];
  if (rows.length === 0) return null;

  // Entre los empatados en el mínimo, uno al azar: si no, el mismo ítem se
  // serviría una y otra vez hasta alcanzar al siguiente.
  const min = Number((rows[0] as Record<string, unknown>)['elo_n']);
  const empatados = rows.filter((r) => Number(r['elo_n']) === min);
  return empatados[Math.floor(random() * empatados.length)] ?? (rows[0] as Record<string, unknown>);
}

/**
 * PRECEDENCIA de la dificultad de un ítem: medido, predicho, estructural.
 *
 *   1. `item_irt`       — calibrado con respuestas reales. Trae `a` y `b`.
 *   2. `item_coldstart` — predicho del ADN (fase 12). Trae `b`; la pendiente se
 *                         deja en 1 porque el modelo no predice discriminación, y
 *                         fingir una sería peor que no tenerla: la información de
 *                         Fisher es proporcional a `a²`, así que una pendiente
 *                         inventada movería el orden de entrega sin sostén.
 *   3. `elo`            — estructural, corregido por los intentos que haya.
 *
 * Las tres viven en sitios distintos precisamente para que esta precedencia se
 * pueda leer aquí en cuatro líneas en vez de deducirse de qué columna se escribió
 * la última.
 */
function toCandidate(r: Record<string, unknown>): Candidate {
  const a = r['irt_a'];
  if (a !== null && a !== undefined) {
    return {
      id: r['id'] as string,
      elo: Number(r['elo']),
      params: { a: Number(a), b: Number(r['irt_b']), c: Number(r['irt_c']) },
    };
  }

  const cold = r['cold_b'];
  if (cold !== null && cold !== undefined) {
    return {
      id: r['id'] as string,
      elo: Number(r['elo']),
      params: { a: 1, b: Number(cold), c: 0.2 },
    };
  }

  return { id: r['id'] as string, elo: Number(r['elo']), params: null };
}

export function pickForAbility(
  d: DatabaseSync, theta: number, exclude: readonly string[], limit = 1,
  opts: { random?: () => number } = {},
): StoredExercise[] {
  // La fuente de azar se inyecta para que una simulación pueda fijarla. No es un
  // detalle de tests: sin ella, el guion que mide el efecto de estas fases no es
  // reproducible, y sus cifras no son mediciones sino anécdotas.
  const random = opts.random ?? Math.random;
  const window = Math.max(limit * WINDOW_FACTOR, 20);
  // La habilidad se guarda en escala Elo; el modelo trabaja en logits.
  const thetaLogits = eloToLogits(theta);

  const out: StoredExercise[] = [];
  const taken = [...exclude];

  for (let i = 0; i < limit; i++) {
    if (random() < EXPLORE_RATE) {
      const row = pickUnderExposed(d, taken, random);
      if (row !== null) {
        out.push(rowToExercise(row));
        taken.push(row['id'] as string);
        continue;
      }
      // Sin ítems poco observados, la exploración no tiene nada que aportar y la
      // entrega se decide como cualquier otra.
    }

    const placeholders = taken.map(() => '?').join(',');
    const rows = d.prepare(`
      SELECT e.*, i.a AS irt_a, i.b AS irt_b, i.c AS irt_c, c.b AS cold_b
      FROM exercises e
      LEFT JOIN item_irt i ON i.exercise_id = e.id
      LEFT JOIN item_coldstart c ON c.exercise_id = e.id
      WHERE e.status = 'published'
        ${taken.length > 0 ? `AND e.id NOT IN (${placeholders})` : ''}
      ORDER BY abs(COALESCE(? + COALESCE(i.b, c.b) * ?, e.elo) - ?) ASC
      LIMIT ?
    `).all(...taken, ELO_CENTER_SQL, ELO_PER_LOGIT, theta, window) as Record<string, unknown>[];
    if (rows.length === 0) break;

    const byId = new Map(rows.map((r) => [r['id'] as string, r]));
    const pick = pickMostInformative(rows.map(toCandidate), thetaLogits, { topM: TOP_M, random });
    if (pick === null) break;

    out.push(rowToExercise(byId.get(pick.id) as Record<string, unknown>));
    taken.push(pick.id);
  }

  return out;
}

/** Centro de la escala Elo, para el filtro SQL. Debe coincidir con `ELO_CENTER`. */
const ELO_CENTER_SQL = 1200;

/**
 * Los candidatos que la selección consideraría, con su información. Sirve para
 * poder EXPLICAR una entrega, que es la misma exigencia que el proyecto se impone
 * con los ejercicios: si no se puede demostrar por qué se sirvió éste, es magia.
 */
export function explainSelection(
  d: DatabaseSync, theta: number, exclude: readonly string[] = [], top = 5,
): { id: string; information: number; calibrated: boolean; a: number; b: number }[] {
  const picked = pickForAbility(d, theta, exclude, 1);
  if (picked.length === 0) return [];

  const placeholders = exclude.map(() => '?').join(',');
  const rows = d.prepare(`
    SELECT e.id, e.elo, i.a AS irt_a, i.b AS irt_b, i.c AS irt_c, c.b AS cold_b
    FROM exercises e
    LEFT JOIN item_irt i ON i.exercise_id = e.id
    LEFT JOIN item_coldstart c ON c.exercise_id = e.id
    WHERE e.status = 'published'
      ${exclude.length > 0 ? `AND e.id NOT IN (${placeholders})` : ''}
  `).all(...exclude) as Record<string, unknown>[];

  const candidates: Candidate[] = rows.map(toCandidate);

  return rankByInformation(candidates, eloToLogits(theta))
    .slice(0, top)
    .map((s) => ({
      id: s.id, information: s.information, calibrated: s.calibrated,
      a: s.params.a, b: s.params.b,
    }));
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
  // LO RETIRADO VA PRIMERO, y esto faltaba.
  //
  // Esta consulta se escribió antes de que existiera la cuarentena y nunca se
  // actualizó, así que un ítem retirado por la vigilancia —la señal más fuerte
  // que el sistema sabe emitir sobre un ejercicio— entraba en la cola ordenado
  // por su puntuación de calidad como cualquier otro. Como los ítems corruptos
  // suelen puntuar alto (pasaron las cinco puertas: por eso son corruptos y no
  // rechazados), quedaban al final de una cola que nadie termina.
  //
  // El detector empírico del doc 08.5 disparaba, en fin, contra nadie.
  const rows = d.prepare(`
    WITH ranked AS (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY family_id ORDER BY quality_score ASC, ambiguity_score DESC
      ) AS rk
      FROM exercises
    )
    SELECT * FROM ranked
    ORDER BY (status = 'published') ASC, rk ASC, quality_score ASC, ambiguity_score DESC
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
  opts: { quarantine?: boolean } = {},
): void {
  d.prepare('INSERT INTO reviews (exercise_id, reviewer_key, verdict, notes, created_at) VALUES (?,?,?,?,?)')
    .run(exerciseId, reviewerKey, verdict, notes, now());

  // Un veredicto descalificatorio retira el ítem de circulación de inmediato.
  //
  // `quarantine` separa GUARDAR LA OPINIÓN de EJERCER LA PALANCA, que es la
  // distinción que la ruta necesita para poder recoger reseñas de cualquiera sin
  // dejar que cualquiera vacíe el banco. Por defecto sigue retirando: quien llama
  // desde un guion o desde un test no está detrás de una petición HTTP.
  if (opts.quarantine === false) return;
  if (verdict === 'ambiguous' || verdict === 'logic_error' || verdict === 'visual_defect') {
    quarantineExercise(d, exerciseId, `revisión humana: ${verdict}`);
    return;
  }

  // Y la vuelta atrás, que es la mitad que faltaba: si un revisor mira un ítem
  // RETIRADO y dice que está bien, eso es la decisión de devolverlo. Sin esto, la
  // cola de revisión —que desde la fase 12 pone los retirados primero— era un sitio
  // donde mirar ítems sobre los que no se podía hacer nada.
  //
  // Sólo actúa sobre los retirados: un `valid` sobre uno publicado no cambia nada,
  // que es lo correcto. Los veredictos intermedios (`too_easy`, `too_hard`,
  // `bad_distractor`) no restauran: son juicios sobre la calidad, no sobre la
  // validez, y no contradicen el motivo de la retirada.
  if (verdict === 'valid') {
    const row = d.prepare('SELECT status FROM exercises WHERE id = ?').get(exerciseId) as
      Record<string, unknown> | undefined;
    if (row !== undefined && row['status'] === 'quarantined') {
      restoreExercise(d, exerciseId, `revisión humana: ${reviewerKey}`);
    }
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

// ─── Calibración IRT (doc 08.4 fase C, doc 08.5) ─────────────────────────────

/**
 * Las respuestas en la forma que espera el calibrador.
 *
 * Los ABANDONOS se excluyen, y no es una decisión menor. Un abandono no es un
 * fallo: es la ausencia de un dato. Contarlo como fallo haría que los ítems más
 * largos parecieran más difíciles por el mero hecho de cansar, confundiendo la
 * dificultad con la tolerancia del usuario. Lo que sí se hace con los abandonos
 * es vigilarlos aparte (`ABANDONO_ALTO`), porque una tasa alta dice algo del
 * ítem — pero no dice que sea difícil.
 */
export function responsesForCalibration(d: DatabaseSync): PsychResponse[] {
  const rows = d.prepare(`
    SELECT user_key, exercise_id, is_correct
    FROM attempts
    WHERE abandoned = 0 AND is_correct IS NOT NULL
  `).all() as Record<string, unknown>[];

  return rows.map((r) => ({
    person: r['user_key'] as string,
    item: r['exercise_id'] as string,
    correct: Number(r['is_correct']) === 1,
  }));
}

/** Los intentos con todo lo que la vigilancia mira, abandonos incluidos. */
export function attemptsForSurveillance(d: DatabaseSync): PsychAttempt[] {
  const rows = d.prepare(`
    SELECT user_key, exercise_id, chosen_idx, is_correct, latency_ms, abandoned
    FROM attempts
  `).all() as Record<string, unknown>[];

  return rows.map((r) => ({
    person: r['user_key'] as string,
    item: r['exercise_id'] as string,
    chosen: r['chosen_idx'] === null ? null : Number(r['chosen_idx']),
    correct: r['is_correct'] === null ? null : Number(r['is_correct']) === 1,
    latencyMs: r['latency_ms'] === null ? null : Number(r['latency_ms']),
    abandoned: Number(r['abandoned']) === 1,
  }));
}

/** Índice de la opción correcta de cada ítem publicado. */
export function keyIndexMap(d: DatabaseSync): Map<string, number> {
  const rows = d.prepare('SELECT id, key_index FROM exercises').all() as Record<string, unknown>[];
  return new Map(rows.map((r) => [r['id'] as string, Number(r['key_index'])]));
}

export interface CalibrationRunInput {
  nResponses: number;
  nPersons: number;
  nItems: number;
  nCalibrated: number;
  nQuarantined: number;
  iterations: number;
  converged: boolean;
  logLik: number;
  minResponses: number;
  durationMs: number;
}

export interface IrtRow {
  exerciseId: string;
  a: number;
  b: number;
  c: number;
  seA: number | null;
  seB: number | null;
  nResponses: number;
  rPbis: number | null;
}

/**
 * Guarda una calibración completa.
 *
 * Reemplaza los parámetros anteriores en vez de acumular versiones: quien
 * necesite la historia la tiene en `calibration_runs` y en los intentos, que son
 * el dato primario y nunca se tocan. Guardar N versiones de cada ítem obligaría a
 * decidir en cada consulta cuál es la buena, y esa decisión ya está tomada: la
 * última.
 */
export function saveCalibration(
  d: DatabaseSync, run: CalibrationRunInput, items: readonly IrtRow[],
): number {
  d.prepare(`
    INSERT INTO calibration_runs (
      n_responses, n_persons, n_items, n_calibrated, n_quarantined,
      iterations, converged, log_lik, min_responses, duration_ms, created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    run.nResponses, run.nPersons, run.nItems, run.nCalibrated, run.nQuarantined,
    run.iterations, run.converged ? 1 : 0, run.logLik, run.minResponses,
    run.durationMs, now(),
  );
  const runId = Number((d.prepare('SELECT last_insert_rowid() AS id').get() as Record<string, unknown>)['id']);

  const ins = d.prepare(`
    INSERT INTO item_irt (exercise_id, a, b, c, se_a, se_b, n_responses, r_pbis, run_id, fitted_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(exercise_id) DO UPDATE SET
      a = excluded.a, b = excluded.b, c = excluded.c,
      se_a = excluded.se_a, se_b = excluded.se_b,
      n_responses = excluded.n_responses, r_pbis = excluded.r_pbis,
      run_id = excluded.run_id, fitted_at = excluded.fitted_at
  `);
  const stamp = now();
  for (const it of items) {
    ins.run(
      it.exerciseId, it.a, it.b, it.c,
      Number.isFinite(it.seA ?? NaN) ? it.seA : null,
      Number.isFinite(it.seB ?? NaN) ? it.seB : null,
      it.nResponses, it.rPbis, runId, stamp,
    );
  }
  return runId;
}

/**
 * Retira un ítem de circulación.
 *
 * `quarantined` y no `deleted`: el ítem sigue existiendo, sus intentos siguen
 * contando para calibrar a las personas que lo respondieron, y el caso queda
 * abierto para el validador. Borrarlo perdería la evidencia de que el motor
 * produjo algo defectuoso, que es justo lo que hay que conservar para arreglarlo.
 */
export function quarantineExercise(d: DatabaseSync, id: string, reason: string): void {
  d.prepare("UPDATE exercises SET status = 'quarantined', status_reason = ? WHERE id = ?")
    .run(reason, id);
}

/**
 * Devuelve un ítem a circulación. La vuelta atrás de la retirada.
 *
 * No existía, y la cabecera de `quarantineExercise` daba a entender que sí: dice
 * que el ítem «sigue existiendo» y que «el caso queda abierto», que es un argumento
 * sobre poder revisar la decisión. Pero ninguna ruta, ninguna función y ninguna
 * consulta del proyecto devolvía un ítem a `published`: la retirada era definitiva
 * en todo el código.
 *
 * Importa porque la vigilancia automática RETIRA POR ESTADÍSTICA y se equivoca. En
 * la fase 11 llegó a retirar 23 ítems sanos de 86 por umbrales mal puestos; con
 * los umbrales corregidos el falso positivo es raro, no imposible — la puerta está
 * calibrada a un z por familia de contrastes, no a cero. Un falso positivo
 * irreversible es material que el motor produjo bien y el banco pierde para
 * siempre.
 *
 * El motivo se conserva en `status_reason` en vez de borrarse: quien mire el ítem
 * después tiene que poder ver que estuvo retirado y por qué se le devolvió.
 */
export function restoreExercise(d: DatabaseSync, id: string, reason: string): void {
  d.prepare("UPDATE exercises SET status = 'published', status_reason = ? WHERE id = ?")
    .run(`restaurado: ${reason}`, id);
}

export function countByStatus(d: DatabaseSync): Record<string, number> {
  const rows = d.prepare('SELECT status, count(*) AS n FROM exercises GROUP BY status')
    .all() as Record<string, unknown>[];
  return Object.fromEntries(rows.map((r) => [r['status'] as string, Number(r['n'])]));
}
