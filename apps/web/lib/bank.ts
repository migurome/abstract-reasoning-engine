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
  allFamilies, archiveExercises, DEFAULT_CONFIG, ENGINE_VERSION, featuresOf, illuminate,
  type Exercise, type GenConfig,
} from '@are/engine';
import { renderScene } from '@are/render';
import { cellSizeFor, renderBoardRows, type CellDTO } from './board.js';
import {
  countBySignature, countExercises, getDb, getExercise, saveExercise, saveGenerationRun,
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

/**
 * Firma del ejercicio: control de sobreexposición (riesgo R9).
 *
 * Debe capturar «qué hace que este ejercicio se parezca a aquél». Para un programa
 * serial eso es la combinación de operadores y canales, que ya da decenas de firmas
 * distintas. Para uno conjuntista NO basta: sólo hay cuatro operadores en total, y
 * en el tramo alto sólo dos, así que la firma daba 2 valores distintos en 75
 * ejercicios y el tope de R9 medía algo que no era el problema.
 *
 * Lo que distingue de verdad dos ítems conjuntistas es la FORMA DE LA REJILLA: un
 * XOR sobre cuatro posiciones y otro sobre nueve no se parecen en nada al
 * resolverlos. Incluirla sube el recuento a trece combinaciones reales.
 */
function ruleSignature(e: Exercise): string {
  if (e.program.ternary !== undefined) {
    const l = e.cells[0]?.layout;
    const shape = l === undefined ? 'n/a'
      : l.kind === 'grid' ? `${l.rows}x${l.cols}`
      : l.kind === 'row' ? `fila${l.n}`
      : l.kind;
    return `${e.program.ternary.op}@${shape}`;
  }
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

/**
 * ADN a guardar, sin las celdas libres de un programa conjuntista.
 *
 * `TernaryBinding.freeCells` lleva seis escenas completas que YA están en `board`:
 * el programa de un ítem `setgrid` ocupaba 3.392 bytes frente a los ~600 de las
 * demás familias, un 5,6x, para duplicar datos que nadie vuelve a leer. Y no hacían
 * falta para el principio P4: la seed las regenera, porque `sampleSetProgram` es
 * determinista.
 */
function programToSave(program: Exercise['program']): unknown {
  if (program.ternary === undefined) return program;
  const { freeCells, ...rest } = program.ternary;
  void freeCells;
  return { ...program, ternary: rest };
}

function toSaveInput(e: Exercise): Parameters<typeof saveExercise>[1] {
  return {
    id: `${e.engineVersion}:${e.seed}`,
    seed: e.seed,
    engineVersion: e.engineVersion,
    familyId: e.familyId,
    config: e.config,
    program: programToSave(e.program) as never,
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
    mdlIntendedRules: e.mdlIntendedRules,
    mdlActiveMin: Number.isFinite(e.solve.mdlActiveMin) ? e.solve.mdlActiveMin : 0,
    visualComplexity: e.quality.visualComplexity,
    // Calculadas aquí, en el único sitio donde un ítem entra en la base. Es lo
    // que garantiza que el modelo de arranque en frío entrene y prediga con las
    // mismas columnas (doc 08.4, fase D).
    features: featuresOf({
      familyId: e.familyId,
      program: e.program,
      quality: e.quality,
      mdlMin: Number.isFinite(e.solve.mdlMin) ? e.solve.mdlMin : 0,
      mdlActiveMin: Number.isFinite(e.solve.mdlActiveMin) ? e.solve.mdlActiveMin : 0,
      mdlIntended: e.mdlIntended,
      mdlIntendedRules: e.mdlIntendedRules,
      nCells: e.cells.length,
      nOptions: e.options.length,
    }),
    rules: ruleRows(e),
  };
}

/**
 * Asegura que el banco tiene ejercicios repartidos por nivel de dificultad.
 * Idempotente: `saveExercise` usa INSERT OR IGNORE y las seeds son deterministas,
 * así que llamarlo dos veces no duplica nada.
 */
/**
 * Se pregunta al registro en vez de repetir la lista aquí.
 *
 * Estaba escrita a mano, y era la única copia de la lista de familias fuera del
 * motor: al añadir `missing_middle` el laboratorio la ofrecía —usa `allFamilies()`—
 * y el banco no la sembraba, sin que nada fallase. El criterio del doc 04.4 dice
 * que añadir una familia no debe obligar a tocar nada fuera de `families/`, y una
 * lista duplicada lo incumple aunque el día que se escribió estuviera al día.
 */
const FAMILIES: readonly FamilyId[] = allFamilies().map((f) => f.id);
const LEVELS = [2, 4, 6, 8, 10];

/**
 * Tope de sobreexposición (riesgo R9).
 *
 * Ninguna combinación de operadores debe acaparar el banco de su familia. Medido
 * antes de existir este tope: en `grid3x3` una sola firma cubría el 30 % de los
 * ítems. Un usuario que practique veinte matrices se encontraría la misma lógica
 * en seis, y el banco pasaría a medir memoria de patrones en vez de razonamiento.
 *
 * El tope no se puede aplicar dentro del motor porque depende de lo que YA hay en
 * el banco, que es estado, no una propiedad del ejercicio. Vive aquí, donde se
 * decide qué se publica.
 */
const MAX_SIGNATURE_SHARE = 0.25;

/** Cuántos ítems debería tener cada familia cuando el banco está completo. */
function targetPerFamily(perCell: number): number {
  return perCell * LEVELS.length;
}

/**
 * Presupuesto de evaluaciones por familia.
 *
 * La iluminación cuenta intentos, no aceptados, así que esta cifra es el coste real
 * de sembrar el banco. Medido: con 600 evaluaciones por familia se cubren unas 100
 * celdas del mapa en `grid3x3`, pero tardaría minuto y medio en el primer arranque.
 * 250 da una cobertura holgada para un banco de práctica —seis familias en unos
 * diez segundos— muy por debajo de lo que costaba el muestreo con rechazo que
 * sustituye.
 */
const BUDGET_PER_FAMILY = 250;

export function ensureBank(perCell = 3): { created: number; total: number } {
  const d = getDb();
  const before = countExercises(d);
  const perFamily = targetPerFamily(perCell);
  // El tope se calcula sobre el objetivo, no sobre lo ya guardado: si no, los
  // primeros ítems de una familia vacía lo agotarían solos.
  const capPerSignature = Math.max(2, Math.ceil(perFamily * MAX_SIGNATURE_SHARE));

  for (const family of FAMILIES) {
    // Reposición POR FAMILIA. El guardia global anterior (`total >= objetivo·0,6`)
    // se cumplía con el banco viejo, así que al añadir una familia nueva no se
    // sembraba nunca y había que borrar la base a mano.
    if (countExercises(d, family) >= perFamily) continue;

    const config: GenConfig = { ...DEFAULT_CONFIG, family };
    const t0 = Date.now();
    const base = `bank-${family}`;

    // ILUMINACIÓN en vez de muestreo con rechazo (doc 05.5). La diferencia no está
    // en cuántos ejercicios salen sino en cómo se reparten: a igual presupuesto,
    // `grid3x3` pasa de 62 a 101 tipos distintos y su combinación de reglas más
    // repetida baja del 7 % al 2 % del banco. Es el riesgo R9 atacado en el origen.
    const result = illuminate(base, BUDGET_PER_FAMILY, config);
    const candidates = archiveExercises(result);

    let saved = 0;
    for (const e of candidates) {
      if (saved >= perFamily) break;
      const sig = ruleSignature(e);
      if (countBySignature(d, family, sig) >= capPerSignature) continue;
      saveExercise(d, toSaveInput(e));
      saved += 1;
    }

    saveGenerationRun(d, {
      baseSeed: base,
      config,
      engineVersion: ENGINE_VERSION,
      nAttempted: result.stats.evaluated,
      nAccepted: result.stats.accepted,
      rejectReasons: {
        celdas: result.stats.cells,
        porMuestreo: result.stats.fromSampling,
        porMutacion: result.stats.fromMutation,
      },
      durationMs: Date.now() - t0,
    });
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
