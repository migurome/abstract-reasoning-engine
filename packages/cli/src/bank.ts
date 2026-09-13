/**
 * Construcción del banco para la plataforma EPSO.
 *
 * Todo lo que decide QUÉ se publica y CÓMO se presenta vive aquí; el motor sólo
 * genera y valida. Tres decisiones que no son obvias y que están congeladas en
 * el contrato (docs/14):
 *
 *  · Las figuras van pintadas, no como escena. Las cinco puertas, la unicidad
 *    por MDL y el anti-pistas se calculan sobre la escena del motor: si otro
 *    renderizador la redibujase, lo que ve el candidato dejaría de ser aquello
 *    sobre lo que se demostró que hay una sola respuesta.
 *
 *  · La posición de la clave la asigna un cupo, no el azar del motor. Medido:
 *    dentro de una familia el motor reparte mal —en `analogy` la A salía correcta
 *    el 27 % de las veces—, y la plataforma rechaza un bloque cuya letra correcta
 *    se concentra. El cupo garantiza que las letras difieren como mucho en una,
 *    en el banco y dentro de cada familia.
 *
 *  · Un texto incompleto ABORTA el export. Nunca se copia un idioma en el hueco
 *    del otro: pasaría la comprobación del consumidor enseñando español a quien
 *    practica en inglés, que es peor que no publicar la pregunta.
 */

import {
  allFamilies, archiveExercises, DEFAULT_CONFIG, getFamily, illuminate, isComplete,
  joinLocalized, makeRng, programSignature, signatureCap,
  type Exercise, type FamilyId, type LocalizedText as EngineText,
} from '@are/engine';
import { renderBoardRows, renderScene } from '@are/render';

import {
  difficultyBand, FORMAT_VERSION, OPTION_IDS,
  type Bank, type BankEngine, type BankOption, type BankQuestion, type DifficultyBand,
  type LocalizedText, type OptionId, type Strictness,
} from './contract.js';

export const DEFAULT_FIGURE_SIZE = 100;

/** Una pregunta no puede cumplir el contrato. `where` dice cuál y qué campo. */
export class ContractError extends Error {
  constructor(readonly where: string, problem: string) {
    super(`${where}: ${problem}`);
  }
}

function complete(text: EngineText, where: string): LocalizedText {
  for (const L of ['es', 'en'] as const) {
    if (text[L].trim().length === 0) throw new ContractError(where, `vacío en '${L}'`);
  }
  // Copia explícita: el contrato son estos dos campos y nada más.
  return { es: text.es, en: text.en };
}

/** El programa como JSON puro, igual al que se leerá del fichero. */
function plain(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

/**
 * Un ejercicio del motor como pregunta del banco, con la clave en `keyPosition`.
 *
 * Es una función PURA y es la misma que usa `validate --deep`: la verificación
 * profunda regenera el ejercicio desde su procedencia, vuelve a llamar aquí con la
 * posición de clave que trae el fichero y exige igualdad exacta. Si la regla de
 * presentación viviera en dos sitios, la verificación podría dar por buena una
 * pregunta que no es la que se generó.
 */
export function toBankQuestion(e: Exercise, keyPosition: number, figureSize = DEFAULT_FIGURE_SIZE): BankQuestion {
  const id = `abs-gen-${e.contentHash}`;
  const n = e.options.length;
  if (n !== OPTION_IDS.length) {
    throw new ContractError(id, `${n} opciones; el formato exige ${OPTION_IDS.length}`);
  }
  if (!Number.isInteger(keyPosition) || keyPosition < 0 || keyPosition >= n) {
    throw new ContractError(id, `posición de clave ${keyPosition} fuera de rango`);
  }

  // Regla de la clave, congelada en el contrato: la correcta se INTERCAMBIA con la
  // opción que ocupa la posición asignada, y las demás conservan su orden.
  // `order[j]` es el índice del motor que se enseña en la posición `j`.
  const order = e.options.map((_, i) => i);
  order[e.keyIndex] = keyPosition;
  order[keyPosition] = e.keyIndex;

  const intruder = getFamily(e.familyId).questionKind === 'intruder';
  const reasons = e.derivation.reasons.map((r) => r.text);

  const options: BankOption[] = order.map((src, j) => {
    const o = e.options[src] as Exercise['options'][number];
    const letter = OPTION_IDS[j] as OptionId;
    let explanation: EngineText;
    if (o.isKey) {
      // En un intruso, la explicación de la clave ya enuncia el criterio; en las
      // demás familias sólo dice «cumple todas las lógicas», y son las razones
      // las que dicen cuáles.
      explanation = intruder ? o.explanation : joinLocalized([o.explanation, ...reasons]);
    } else {
      // El porqué del descarte es más rico que la etiqueta de error: nombra la
      // lógica afectada. Si existe se usa y se EXIGE completo; volver a la
      // etiqueta cuando le falta un idioma escondería justo el fallo de traducción
      // que esta comprobación está para cazar.
      const why = e.derivation.whyNot.find((w) => w.option === src);
      explanation = why !== undefined ? why.text : o.explanation;
    }
    return {
      id: letter,
      text: { es: `Figura ${letter}`, en: `Figure ${letter}` },
      isCorrect: o.isKey,
      explanation: complete(explanation, `${id} · opción ${letter} · explicación`),
      figure: renderScene(o.scene, { size: figureSize }),
    };
  });

  const rows = renderBoardRows(e.cells, e.visualRows, e.unknownIndex, figureSize)
    .map((row) => row.map((cell) => (cell.isUnknown ? null : cell.svg)));

  return {
    id,
    phase: 'reasoning',
    skill: 'abstract',
    prompt: complete(e.prompt, `${id} · enunciado`),
    figureOnly: true,
    board: { cellSize: figureSize, rows },
    options,
    difficulty: difficultyBand(e.quality.difficulty),
    tags: ['engine', e.familyId],
    provenance: {
      family: e.familyId,
      seed: e.seed,
      difficulty: e.quality.difficulty,
      contentHash: e.contentHash,
      engineVersion: e.engineVersion,
      config: plain(e.config),
      program: plain(e.program),
    },
  };
}

export interface ExportOptions {
  readonly seed: string;
  readonly perFamily: number;
  readonly families: readonly FamilyId[];
  readonly strictness: Strictness;
  /** Evaluaciones de la iluminación POR FAMILIA: el coste real del export. */
  readonly budget: number;
  readonly figureSize: number;
}

export const DEFAULT_EXPORT: ExportOptions = {
  seed: 'epso',
  perFamily: 10,
  families: allFamilies().map((f) => f.id),
  // El banco es material de examen: el rigor máximo, ambigüedad cero.
  strictness: 'exam',
  budget: 300,
  figureSize: DEFAULT_FIGURE_SIZE,
};

export interface FamilyReport {
  readonly family: FamilyId;
  readonly evaluated: number;
  /** Ejercicios distintos que dejó la iluminación: el techo de lo publicable. */
  readonly archive: number;
  readonly selected: number;
  /** Cuántos faltan para `perFamily`. No se rellena bajando el rigor. */
  readonly shortfall: number;
  /** Descartados por el tope de firma (riesgo R9). */
  readonly cappedBySignature: number;
}

export interface ExportReport {
  readonly questions: number;
  readonly families: readonly FamilyReport[];
  readonly letters: Readonly<Record<OptionId, number>>;
  readonly difficulty: Readonly<Record<DifficultyBand, number>>;
}

export function buildBank(
  opts: ExportOptions, engine: BankEngine, progress: (line: string) => void = () => {},
): { bank: Bank; report: ExportReport } {
  const seen = new Set<string>();
  const families: FamilyReport[] = [];
  const questions: BankQuestion[] = [];
  const cap = signatureCap(opts.perFamily);

  // El cupo de letras es un flujo cíclico A,B,C,D,E que CONTINÚA de una familia a
  // la siguiente, y que se baraja dentro de cada familia con semilla. Continuar el
  // flujo es lo que garantiza el reparto en el banco entero; barajar, que no se
  // vea la secuencia. Un reparto por familia empezando siempre en A daría a la A
  // un exceso de hasta una pregunta por familia.
  let cursor = 0;

  for (const family of opts.families) {
    const t0 = Date.now();
    const result = illuminate(`${opts.seed}:${family}`, opts.budget, {
      ...DEFAULT_CONFIG, family, strictness: opts.strictness,
    });
    const archive = archiveExercises(result);

    const bySignature = new Map<string, number>();
    const chosen: Exercise[] = [];
    let capped = 0;
    for (const e of archive) {
      if (chosen.length >= opts.perFamily) break;
      if (seen.has(e.contentHash)) continue;
      const sig = programSignature(e.program, e.cells[0]?.layout);
      const used = bySignature.get(sig) ?? 0;
      if (used >= cap) { capped += 1; continue; }
      bySignature.set(sig, used + 1);
      seen.add(e.contentHash);
      chosen.push(e);
    }

    const letters = chosen.map(() => (cursor++) % OPTION_IDS.length);
    const positions = makeRng(`${opts.seed}|claves|${family}`).shuffle(letters);
    chosen.forEach((e, i) => {
      questions.push(toBankQuestion(e, positions[i] as number, opts.figureSize));
    });

    families.push({
      family,
      evaluated: result.stats.evaluated,
      archive: archive.length,
      selected: chosen.length,
      shortfall: Math.max(0, opts.perFamily - chosen.length),
      cappedBySignature: capped,
    });
    progress(`${family}: ${chosen.length}/${opts.perFamily} (archivo ${archive.length}, ${Date.now() - t0} ms)`);
  }

  const letters = Object.fromEntries(OPTION_IDS.map((l) => [l, 0])) as Record<OptionId, number>;
  const difficulty: Record<DifficultyBand, number> = { easy: 0, medium: 0, hard: 0 };
  for (const q of questions) {
    const k = q.options.findIndex((o) => o.isCorrect);
    letters[OPTION_IDS[k] as OptionId] += 1;
    difficulty[q.difficulty] += 1;
  }

  const bank: Bank = {
    format: FORMAT_VERSION,
    engine,
    export: {
      seed: opts.seed,
      perFamily: opts.perFamily,
      families: [...opts.families],
      strictness: opts.strictness,
      budget: opts.budget,
      figureSize: opts.figureSize,
    },
    questions,
  };
  return { bank, report: { questions: questions.length, families, letters, difficulty } };
}
