/**
 * Generador de ejercicios (doc 05.3) — la orquestación completa.
 *
 * Función PURA: mismo (seed, config, ENGINE_VERSION) -> mismo ejercicio, bit a bit.
 *
 * El generador está diseñado para RECHAZAR. Una tasa de rechazo del 70-90 % es
 * señal de salud, no de fallo: generar cuesta microsegundos, publicar un ítem
 * ambiguo destruye la confianza en el producto.
 */

import { canonicalJson, canonicalKey, sceneHash } from '../core/canonical.js';
import { makeRng } from '../core/rng.js';
import { fail, ok, type RejectReason, type Result } from '../core/result.js';
import type { Scene } from '../core/scene.js';
import { hashString } from '../core/rng.js';
import { buildSeries, programCost, programExplainsAll } from '../rules/apply.js';
import { getOperator } from '../rules/registry.js';
import type { ErrorLabel, RuleProgram } from '../rules/types.js';
import { channelText } from '../rules/types.js';
import { generateCandidates } from '../distract/distractors.js';
import { selectDistractors } from '../distract/select.js';
import { buildElimination } from '../quality/elimination.js';
import { checkAnticues } from '../quality/anticue.js';
import { evaluate, type QualityReport } from '../quality/score.js';
import { duplicateOptions, solveBoard, type SolveReport } from '../solve/solver.js';
import { sampleProgram } from './sampler.js';

export const ENGINE_VERSION = '0.1.0';

export interface GenConfig {
  readonly family: 'series';
  readonly visibleCells: number;      // 5 en el formato EPSO
  readonly optionCount: number;       // 5 opciones (A-E)
  readonly targetDifficulty: number;  // 1..10
  readonly maxItems: number;
  readonly strictness: 'draft' | 'normal' | 'exam';
}

export const DEFAULT_CONFIG: GenConfig = {
  family: 'series', visibleCells: 5, optionCount: 5,
  targetDifficulty: 5, maxItems: 4, strictness: 'normal',
};

export interface ExerciseOption {
  readonly scene: Scene;
  readonly isKey: boolean;
  readonly errorLabel: ErrorLabel | null;
  readonly bindingIndex: number;
  readonly explanation: string;
}

export interface Exercise {
  readonly seed: string;
  readonly engineVersion: string;
  readonly config: GenConfig;
  readonly program: RuleProgram;          // el ADN
  readonly cells: readonly Scene[];       // casillas visibles
  readonly options: readonly ExerciseOption[];
  readonly keyIndex: number;
  readonly derivation: {
    readonly reasons: readonly { text: string; eliminates: number[] }[];
    readonly whyNot: readonly { option: number; label: ErrorLabel | null; text: string }[];
  };
  readonly quality: QualityReport;
  readonly solve: SolveReport;
  readonly mdlIntended: number;
  readonly contentHash: string;
}

const QUALITY_THRESHOLD = { draft: 45, normal: 65, exam: 80 } as const;
const AMBIGUITY_THRESHOLD = { draft: 40, normal: 15, exam: 0 } as const;

/** Margen MDL por familia: a menos evidencia, criterio más estricto (doc 06.3). */
const EPSILON_BY_CELLS = (visible: number): number => (visible >= 5 ? 3 : visible >= 3 ? 5 : 6);

/** Textos legibles de los errores, para la explicación del ejercicio. */
const ERROR_TEXT: Record<ErrorLabel, string> = {
  RULE_OMITTED: 'Deja una de las lógicas sin aplicar.',
  RULE_INVERTED: 'Aplica la lógica en sentido contrario.',
  RULE_MAGNITUDE: 'Acierta la lógica pero se equivoca en la magnitud del cambio.',
  PHASE_OFF_BY_ONE: 'Va un paso desfasado respecto a la serie.',
  LAST_CELL_REPEATED: 'Repite la última casilla sin aplicar ninguna lógica.',
  CHANNEL_SWAPPED: 'Aplica la lógica al atributo equivocado.',
  WRONG_SELECTOR: 'Aplica la lógica a los elementos equivocados.',
  WRONG_AXIS: 'Aplica la lógica en la dirección equivocada.',
  ACCEL_AS_LINEAR: 'Trata como constante un cambio que se acelera en cada paso.',
  CELL_COPIED: 'Reproduce una casilla anterior de la serie.',
  LOCAL_PERTURBATION: 'Altera un detalle de la figura correcta.',
};

export function generate(seed: string, config: GenConfig = DEFAULT_CONFIG): Result<Exercise> {
  const rng = makeRng(`${seed}|${ENGINE_VERSION}`);
  const rngProgram = rng.derive('program');
  const rngDistract = rng.derive('distractors');
  const rngShuffle = rng.derive('shuffle');

  const nCells = config.visibleCells + 1;   // celdas visibles + la incógnita

  // ── FASE 2-3 · Programa y escena semilla ──────────────────────────────────
  const sampled = sampleProgram(rngProgram, {
    nCells, targetDifficulty: config.targetDifficulty, maxItems: config.maxItems,
  });
  if (sampled === null) return fail('NO_PROGRAM_FOUND');
  const program = sampled.program;

  // ── FASE 4-5 · Tablero y clave ────────────────────────────────────────────
  const built = buildSeries(program, nCells);
  if (!built.ok) return built;
  const all = built.value;
  const cells = all.slice(0, config.visibleCells);
  const key = all[config.visibleCells] as Scene;

  // Rechazo temprano: si dos casillas visibles son idénticas, la serie no evoluciona.
  const cellKeys = cells.map(canonicalKey);
  if (new Set(cellKeys).size < cells.length) return fail('DEGENERATE_BOARD');
  if (cellKeys.includes(canonicalKey(key))) return fail('DEGENERATE_BOARD');

  // ── G1 · El programa explica TODAS las transiciones ───────────────────────
  if (!programExplainsAll(program, all)) return fail('RULE_DOES_NOT_EXPLAIN');

  // ── FASE 6 · Distractores ─────────────────────────────────────────────────
  const candidates = generateCandidates(cells, program, key, rngDistract);
  if (candidates.length < config.optionCount - 1) return fail('NOT_ENOUGH_DISTRACTORS');

  const selection = selectDistractors(cells, program, key, candidates, config.optionCount - 1);
  if (selection === null) {
    // La selección falla cuando NINGUNA combinación cumple las restricciones duras:
    // cobertura de lógicas, validez y anti-pista. El motivo más informativo es el
    // anti-pista, así que se distingue para la telemetría.
    const probe = checkAnticues([key, ...candidates.slice(0, 4).map((c) => c.scene)], 0);
    return fail(probe.keySingletons.length > 0 ? 'SINGLETON_KEY' : 'NOT_ENOUGH_DISTRACTORS');
  }

  // ── FASE 9 (parcial) · Barajar: la clave debe caer en posición uniforme ───
  const order = rngShuffle.shuffle([
    { scene: key, isKey: true, label: null as ErrorLabel | null, bindingIndex: -1 },
    ...selection.chosen.map((c) => ({
      scene: c.scene, isKey: false, label: c.label, bindingIndex: c.bindingIndex,
    })),
  ]);
  const optionScenes = order.map((o) => o.scene);
  const keyIndex = order.findIndex((o) => o.isKey);

  // ── G4 · Todas las opciones distintas ─────────────────────────────────────
  if (duplicateOptions(optionScenes).length > 0) return fail('DUPLICATE_OPTIONS');

  // ── G3 · Matriz de eliminación sobre el conjunto barajado ─────────────────
  const elimination = buildElimination(cells, optionScenes, program);
  if (elimination.fullySatisfying.length !== 1) return fail('DISTRACTOR_ALSO_CORRECT');
  if (elimination.fullySatisfying[0] !== keyIndex) return fail('KEY_MISMATCH');
  if (elimination.decorativeBindings.length > 0) return fail('RULE_ELIMINATES_NOTHING');

  // ── G5 · Unicidad de hipótesis: el solver reconstruye todo sin ver el ADN ──
  const solve = solveBoard(cells, optionScenes, keyIndex, EPSILON_BY_CELLS(config.visibleCells));
  if (solve.verdict === 'AMBIGUOUS') return fail('AMBIGUOUS');
  if (solve.verdict === 'UNSOLVABLE') return fail('UNSOLVABLE');
  if (solve.verdict === 'KEY_NOT_SIMPLEST') return fail('KEY_NOT_SIMPLEST');

  // ── FASE 8 · Calidad ──────────────────────────────────────────────────────
  const anticue = checkAnticues(optionScenes, keyIndex);
  const quality = evaluate({
    cells, options: optionScenes, keyIndex, program, solve, elimination, anticue,
    distractors: selection.chosen,
  });
  if (quality.quality < QUALITY_THRESHOLD[config.strictness]) return fail('LOW_QUALITY');
  if (quality.ambiguity > AMBIGUITY_THRESHOLD[config.strictness]) return fail('AMBIGUOUS');

  // ── Derivación: subproducto de la validación, no un texto inventado ───────
  const reasons = program.bindings.map((b, j) => ({
    text: getOperator(b.op).describe(b.params, b.channel, b.selector),
    eliminates: elimination.rows.flatMap((row, i) => (row[j] === true ? [i] : [])),
  }));

  // El texto gana mucho si cita la lógica concreta que el distractor maltrata:
  // "deja sin aplicar una lógica" es vago; nombrarla convierte el distractor en
  // feedback aprovechable.
  const bindingText = (idx: number): string => {
    const b = program.bindings[idx];
    if (b === undefined) return '';
    return ` Lógica afectada: «${getOperator(b.op).describe(b.params, b.channel, b.selector)}»`;
  };

  const whyNot = order.flatMap((o, i) =>
    o.isKey ? [] : [{
      option: i,
      label: o.label,
      text: o.label === null ? '' : ERROR_TEXT[o.label] + (o.bindingIndex >= 0 ? bindingText(o.bindingIndex) : ''),
    }],
  );

  const options: ExerciseOption[] = order.map((o) => ({
    scene: o.scene,
    isKey: o.isKey,
    errorLabel: o.label,
    bindingIndex: o.bindingIndex,
    explanation: o.isKey
      ? 'Cumple todas las lógicas de la serie.'
      : o.label === null ? '' : ERROR_TEXT[o.label],

  }));

  const contentHash = hashString(
    canonicalJson({ cells: cells.map(canonicalKey), options: optionScenes.map(sceneHash), keyIndex }),
  ).toString(16);

  return ok({
    seed, engineVersion: ENGINE_VERSION, config, program, cells, options, keyIndex,
    derivation: { reasons, whyNot },
    quality, solve,
    mdlIntended: programCost(program),
    contentHash,
  });
}

export interface BatchStats {
  readonly attempted: number;
  readonly accepted: number;
  readonly rejections: Readonly<Record<string, number>>;
}

/**
 * Generación en lote. El histograma de rechazos es el instrumento de diagnóstico
 * más útil del sistema: dice qué operador está mal parametrizado sin tener que
 * inspeccionar ítems uno a uno (doc 05.3).
 */
export function generateBatch(
  baseSeed: string, n: number, config: GenConfig = DEFAULT_CONFIG, maxAttempts = n * 60,
): { exercises: Exercise[]; stats: BatchStats } {
  const exercises: Exercise[] = [];
  const rejections: Record<string, number> = {};
  let attempted = 0;

  for (let i = 0; exercises.length < n && attempted < maxAttempts; i++) {
    attempted++;
    const r = generate(`${baseSeed}:${i}`, config);
    if (r.ok) exercises.push(r.value);
    else rejections[r.reason as RejectReason] = (rejections[r.reason as RejectReason] ?? 0) + 1;
  }

  return { exercises, stats: { attempted, accepted: exercises.length, rejections } };
}

export { channelText };
