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
import { renderScene } from '@are/render';
import { cellSizeFor, renderBoardRows, type CellDTO } from './board.js';
import {
  countExercises, getDb, getExercise, saveExercise, saveGenerationRun,
  type StoredExercise,
} from '@are/persistence';
import type { FamilyId, Scene } from '@are/engine';

export type { CellDTO };

/**
 * Lo que ve el navegador mientras resuelve. Sin la respuesta.
 *
 * El tablero viaja como FILAS de casillas, no como una lista plana: así una serie
 * (una fila de seis), una matriz 3x3 (tres filas de tres) y una analogía (dos filas
 * de dos) se pintan con el mismo componente, sin que el cliente sepa nada de
 * familias.
 */
export interface PracticeDTO {
  id: string;
  family: string;
  prompt: string;
  rows: CellDTO[][];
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
  if (e.program.ternary !== undefined) return `${e.program.ternary.op}:slot`;
  return e.program.bindings
    .map((b) => `${b.op}:${b.channel}`)
    .sort()
    .join('+');
}

/**
 * Lógicas del ejercicio, ya sean seriales o conjuntistas. Un programa conjuntista
 * tiene los `bindings` vacíos y su única lógica en `ternary`: contarlos daría cero
 * lógicas y la ficha de revisión mostraría un ADN en blanco.
 */
function ruleRows(e: Exercise): Parameters<typeof saveExercise>[1]['rules'] {
  if (e.program.ternary !== undefined) {
    const t = e.program.ternary;
    return [{
      bindingIdx: 0,
      ruleId: t.op,
      channel: 'slot',
      axis: t.axis,
      params: {},
      eliminates: e.derivation.reasons[0]?.eliminates ?? [],
    }];
  }
  return e.program.bindings.map((b, i) => ({
    bindingIdx: i,
    ruleId: b.op,
    channel: String(b.channel),
    axis: b.axis,
    params: b.params,
    eliminates: e.derivation.reasons[i]?.eliminates ?? [],
  }));
}

function toSaveInput(e: Exercise): Parameters<typeof saveExercise>[1] {
  return {
    id: `${e.engineVersion}:${e.seed}`,
    seed: e.seed,
    engineVersion: e.engineVersion,
    familyId: e.familyId,
    config: e.config,
    program: e.program,
    board: e.cells,
    visualRows: e.visualRows,
    unknownIndex: e.unknownIndex,
    prompt: e.prompt,
    options: e.options,
    keyIndex: e.keyIndex,
    derivation: e.derivation,
    contentHash: e.contentHash,
    qualityScore: e.quality.quality,
    ambiguityScore: e.quality.ambiguity,
    difficultyPrior: e.quality.difficulty,
    ruleSignature: ruleSignature(e),
    nRules: e.program.ternary === undefined ? e.program.bindings.length : 1,
    mdlMin: Number.isFinite(e.solve.mdlMin) ? e.solve.mdlMin : 0,
    mdlIntended: e.mdlIntended,
    visualComplexity: e.quality.visualComplexity,
    rules: ruleRows(e),
  };
}

/**
 * Asegura que el banco tiene ejercicios repartidos por nivel de dificultad.
 * Idempotente: `saveExercise` usa INSERT OR IGNORE y las seeds son deterministas,
 * así que llamarlo dos veces no duplica nada.
 */
const FAMILIES: FamilyId[] = ['series', 'grid2x2', 'grid3x3', 'analogy', 'setgrid'];
const LEVELS = [2, 4, 6, 8, 10];

export function ensureBank(perCell = 3): { created: number; total: number } {
  const d = getDb();
  const before = countExercises(d);
  const target = perCell * LEVELS.length * FAMILIES.length;
  if (before >= target * 0.6) return { created: 0, total: before };

  for (const family of FAMILIES) {
    for (const difficulty of LEVELS) {
      const config: GenConfig = { ...DEFAULT_CONFIG, family, targetDifficulty: difficulty };
      const t0 = Date.now();
      const base = `bank-${family}-d${difficulty}`;
      const { exercises, stats } = generateBatch(base, perCell, config);

      for (const e of exercises) saveExercise(d, toSaveInput(e));

      // La telemetría de rechazos se persiste: es el diagnóstico del generador.
      saveGenerationRun(d, {
        baseSeed: base,
        config,
        engineVersion: ENGINE_VERSION,
        nAttempted: stats.attempted,
        nAccepted: stats.accepted,
        rejectReasons: stats.rejections,
        durationMs: Date.now() - t0,
      });
    }
  }

  const total = countExercises(d);
  return { created: total - before, total };
}

export function toPracticeDTO(x: StoredExercise): PracticeDTO {
  const cells = x.board as Scene[];
  const options = x.options as StoredOption[];
  const rows = x.visualRows as number[][];

  return {
    id: x.id,
    family: x.familyId,
    prompt: x.prompt,
    rows: renderBoardRows(cells, rows, x.unknownIndex, cellSizeFor(rows)),
    options: options.map((o) => renderScene(o.scene, { size: 92 })),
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
