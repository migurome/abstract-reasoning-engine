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

import type { Locale, LocalizedText } from '@are/engine';
import 'server-only';

import {
  allFamilies, archiveExercises, DEFAULT_CONFIG, ENGINE_VERSION, illuminate, programSignature,
  signatureCap, type GenConfig,
} from '@are/engine';
import { cellSizeFor, renderBoardRows, renderScene, type CellDTO } from '@are/render';
import {
  countBySignature, countExercises, getDb, getExercise, saveExercise, saveGenerationRun,
  toSaveInput, type StoredExercise,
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

type StoredOption = { scene: Scene; isKey: boolean; errorLabel: string | null; explanation: LocalizedText };
type StoredDerivation = {
  reasons: { text: LocalizedText; eliminates: number[] }[];
  whyNot: { option: number; label: string | null; text: LocalizedText }[];
};

/**
 * Idioma de esta web.
 *
 * El motor produce cada texto en español y en inglés porque su consumidor —la
 * plataforma EPSO— rechaza el contenido incompleto. Esta web es otra cosa: la
 * herramienta interna con la que se practica, se revisa y se inspecciona, y está
 * en español entera. Se aplana aquí, en la frontera, para que el cliente siga
 * recibiendo cadenas y la decisión de qué idioma se enseña viva en UN sitio.
 */
const WEB_LOCALE: Locale = 'es';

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

// El tope de sobreexposición (riesgo R9) es política compartida con el exportador
// del banco EPSO y vive en el motor: `signatureCap`. Lo que queda aquí es CONTAR,
// porque depende de lo que ya hay en la base, que es estado de esta web.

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
  const capPerSignature = signatureCap(perFamily);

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
      const sig = programSignature(e.program, e.cells[0]?.layout);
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
    prompt: x.prompt[WEB_LOCALE],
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
    reasons: der.reasons.map((r) => ({ text: r.text[WEB_LOCALE], eliminates: r.eliminates })),
    whyNot: der.whyNot.map((w) => ({ option: w.option, label: w.label, text: w.text[WEB_LOCALE] })),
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
