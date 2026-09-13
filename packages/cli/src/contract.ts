/**
 * Contrato del banco de preguntas que consume la plataforma EPSO. Formato 1.
 *
 * Este fichero NO importa nada, y es a propósito: está pensado para copiarse tal
 * cual en el proyecto consumidor. Si importase los tipos del motor, leer un JSON
 * obligaría a depender del motor entero y ataría al consumidor a tipos que
 * cambian con cada fase. Lo que el consumidor no debe interpretar —el programa y
 * la configuración con que se generó cada ítem— va tipado como opaco.
 *
 * El contrato ejecutable es `are validate`: este fichero dice la FORMA, y la
 * validación comprueba además lo que un tipo no puede expresar (textos no
 * vacíos, una sola correcta, SVG sin contenido activo, reparto de letras) y, con
 * `--deep`, que cada pregunta se regenera idéntica desde su procedencia.
 */

export const FORMAT_VERSION = 1 as const;

export const OPTION_IDS = ['A', 'B', 'C', 'D', 'E'] as const;
export type OptionId = (typeof OPTION_IDS)[number];

export type DifficultyBand = 'easy' | 'medium' | 'hard';
export type Strictness = 'draft' | 'normal' | 'exam';

/**
 * Ninguna letra puede ser la correcta en esta fracción del banco o más. Es el
 * límite con que la plataforma EPSO rechaza un bloque: un banco con la respuesta
 * casi siempre en la misma letra se aprueba sin mirar las figuras.
 */
export const LETTER_SHARE_LIMIT = 0.45;

export interface LocalizedText {
  readonly es: string;
  readonly en: string;
}

export interface BankOption {
  readonly id: OptionId;
  /** Rótulo neutro («Figura A»). La opción es sólo figura: ver `figureOnly`. */
  readonly text: LocalizedText;
  readonly isCorrect: boolean;
  /** Por qué es la correcta, o qué error comete. Se muestra DESPUÉS de contestar. */
  readonly explanation: LocalizedText;
  /** SVG autocontenido, pintado a `board.cellSize`. */
  readonly figure: string;
}

export interface BankBoard {
  /** Tamaño en píxeles con que se pintaron las casillas y las figuras de las opciones. */
  readonly cellSize: number;
  /**
   * Filas del tablero. `null` es la incógnita: la pinta el consumidor, porque el
   * «?» no forma parte de lo demostrado. En «el intruso» no hay tablero
   * (`rows: []`): las cinco candidatas son las propias opciones.
   */
  readonly rows: readonly (readonly (string | null)[])[];
}

export interface BankProvenance {
  readonly family: string;
  readonly seed: string;
  /** Dificultad estimada por el motor, 1–10. `difficulty` de la pregunta es su banda. */
  readonly difficulty: number;
  readonly contentHash: string;
  readonly engineVersion: string;
  /** OPACO para el consumidor. Es lo que `are validate --deep` usa para regenerar. */
  readonly config: Readonly<Record<string, unknown>>;
  /** OPACO para el consumidor: el ADN del ejercicio. */
  readonly program: Readonly<Record<string, unknown>>;
}

export interface BankQuestion {
  /** `abs-gen-<contentHash>`: estable, y único porque el motor ya deduplica por contenido. */
  readonly id: string;
  readonly phase: 'reasoning';
  readonly skill: 'abstract';
  readonly prompt: LocalizedText;
  /** Todas las opciones son figura; su `text` es un rótulo, no una descripción. */
  readonly figureOnly: true;
  readonly board: BankBoard;
  /** Siempre cinco, en orden A–E, con exactamente una correcta. */
  readonly options: readonly BankOption[];
  readonly difficulty: DifficultyBand;
  /** `['engine', <familia>]`. */
  readonly tags: readonly string[];
  readonly provenance: BankProvenance;
}

export interface BankEngine {
  readonly version: string;
  /** Commit del motor que generó el banco; `null` fuera de un repositorio git. */
  readonly commit: string | null;
  /** Había cambios sin commitear: el commit no basta para reproducir el banco. */
  readonly dirty: boolean;
}

/** Los argumentos del export. Misma orden + mismo commit = los mismos bytes. */
export interface BankExportArgs {
  readonly seed: string;
  readonly perFamily: number;
  readonly families: readonly string[];
  readonly strictness: Strictness;
  readonly budget: number;
  readonly figureSize: number;
}

export interface Bank {
  readonly format: typeof FORMAT_VERSION;
  readonly engine: BankEngine;
  readonly export: BankExportArgs;
  readonly questions: readonly BankQuestion[];
}

/** Banda de dificultad de la plataforma a partir de la escala 1–10 del motor. */
export function difficultyBand(d: number): DifficultyBand {
  return d <= 3 ? 'easy' : d <= 7 ? 'medium' : 'hard';
}
