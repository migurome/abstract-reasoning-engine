/**
 * Servicio del banco de ejercicios (lado servidor).
 *
 * Decisión de seguridad que conviene destacar: **la respuesta correcta nunca sale
 * hacia el cliente antes de que el usuario conteste.** El DTO de práctica no lleva
 * `keyIndex`; el navegador envía el índice elegido y es el servidor quien corrige.
 * Con el motor siendo determinista y el ADN reproducible por seed, mandar la clave
 * al cliente sería regalar el examen a cualquiera que abriese las herramientas de
 * desarrollo.
 */

import 'server-only';

import {
  DEFAULT_CONFIG, ENGINE_VERSION, generateBatch, type Exercise, type GenConfig,
} from '@are/engine';
import { renderScene, renderUnknown } from '@are/render';
import {
  countExercises, getDb, getExercise, saveExercise, saveGenerationRun,
  type StoredExercise,
} from '@are/persistence';
import type { Scene } from '@are/engine';

/** Lo que ve el navegador mientras resuelve. Sin la respuesta. */
export interface PracticeDTO {
  id: string;
  cells: string[];          // SVG de las casillas visibles
  unknown: string;          // SVG de la casilla incógnita
  options: string[];        // SVG de las 5 opciones
  difficulty: number;
  nRules: number;
  elo: number;
}

/** Lo que se revela DESPUÉS de contestar. */
export interface RevealDTO {
  correct: boolean;
  keyIndex: number;
  reasons: { text: string; eliminates: number[] }[];
  whyNot: { option: number; label: string | null; text: string }[];
  theta: number;
  expected: number;
}

type StoredOption = { scene: Scene; isKey: boolean; errorLabel: string | null; explanation: string };
type StoredDerivation = {
  reasons: { text: string; eliminates: number[] }[];
  whyNot: { option: number; label: string | null; text: string }[];
};

/** Firma de la COMBINACIÓN de operadores: control de sobreexposición (riesgo R9). */
function ruleSignature(e: Exercise): string {
  return e.program.bindings
    .map((b) => `${b.op}:${b.channel}`)
    .sort()
    .join('+');
}

function toSaveInput(e: Exercise): Parameters<typeof saveExercise>[1] {
  return {
    id: `${e.engineVersion}:${e.seed}`,
    seed: e.seed,
    engineVersion: e.engineVersion,
    familyId: e.config.family,
    config: e.config,
    program: e.program,
    board: e.cells,
    options: e.options,
    keyIndex: e.keyIndex,
    derivation: e.derivation,
    contentHash: e.contentHash,
    qualityScore: e.quality.quality,
    ambiguityScore: e.quality.ambiguity,
    difficultyPrior: e.quality.difficulty,
    ruleSignature: ruleSignature(e),
    nRules: e.program.bindings.length,
    mdlMin: Number.isFinite(e.solve.mdlMin) ? e.solve.mdlMin : 0,
    mdlIntended: e.mdlIntended,
    visualComplexity: e.quality.visualComplexity,
    rules: e.program.bindings.map((b, i) => ({
      bindingIdx: i,
      ruleId: b.op,
      channel: String(b.channel),
      axis: b.axis,
      params: b.params,
      eliminates: e.derivation.reasons[i]?.eliminates ?? [],
    })),
  };
}

/**
 * Asegura que el banco tiene ejercicios repartidos por nivel de dificultad.
 * Idempotente: `saveExercise` usa INSERT OR IGNORE y las seeds son deterministas,
 * así que llamarlo dos veces no duplica nada.
 */
export function ensureBank(perLevel = 6): { created: number; total: number } {
  const d = getDb();
  const before = countExercises(d);
  if (before >= perLevel * 5) return { created: 0, total: before };

  for (const difficulty of [2, 4, 6, 8, 10]) {
    const config: GenConfig = { ...DEFAULT_CONFIG, targetDifficulty: difficulty };
    const t0 = Date.now();
    const { exercises, stats } = generateBatch(`bank-d${difficulty}`, perLevel, config);

    for (const e of exercises) saveExercise(d, toSaveInput(e));

    // La telemetría de rechazos se persiste: es el diagnóstico del generador.
    saveGenerationRun(d, {
      baseSeed: `bank-d${difficulty}`,
      config,
      engineVersion: ENGINE_VERSION,
      nAttempted: stats.attempted,
      nAccepted: stats.accepted,
      rejectReasons: stats.rejections,
      durationMs: Date.now() - t0,
    });
  }

  const total = countExercises(d);
  return { created: total - before, total };
}

export function toPracticeDTO(x: StoredExercise): PracticeDTO {
  const cells = x.board as Scene[];
  const options = x.options as StoredOption[];
  return {
    id: x.id,
    cells: cells.map((c) => renderScene(c, { size: 108 })),
    unknown: renderUnknown(108),
    options: options.map((o) => renderScene(o.scene, { size: 100 })),
    difficulty: x.difficultyPrior,
    nRules: x.nRules,
    elo: Math.round(x.elo),
  };
}

export function reveal(id: string, chosenIdx: number, theta: number, expected: number): RevealDTO | null {
  const x = getExercise(getDb(), id);
  if (x === null) return null;
  const der = x.derivation as StoredDerivation;
  return {
    correct: chosenIdx === x.keyIndex,
    keyIndex: x.keyIndex,
    reasons: der.reasons,
    whyNot: der.whyNot,
    theta,
    expected,
  };
}

/** Etiqueta de error del distractor elegido: la señal de diagnóstico (doc 07.6). */
export function errorLabelOf(id: string, chosenIdx: number): string | null {
  const x = getExercise(getDb(), id);
  if (x === null) return null;
  const opt = (x.options as StoredOption[])[chosenIdx];
  return opt?.errorLabel ?? null;
}
