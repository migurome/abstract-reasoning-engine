/**
 * El trabajo en lote de calibración: leer, ajustar, vigilar, guardar, retirar.
 *
 * Está aquí y no en `psych` porque `psych` no sabe qué es una base de datos, y no
 * debe saberlo: allí un ítem es un identificador y una respuesta. Esto es la
 * costura, y como toda costura su trabajo es no tener ideas propias.
 *
 * ── CUÁNDO SE PUEDE EJECUTAR ESTO ───────────────────────────────────────────
 *
 * Nunca antes de tener datos, y ésa es la parte que no se puede acelerar. Un
 * ajuste sobre veinte respuestas no da parámetros malos: da parámetros CON PINTA
 * de buenos —un número, un error estándar, todo en su sitio— que no significan
 * nada. Publicarlos sería peor que no tenerlos, porque la selección los usaría
 * como si fueran conocimiento.
 *
 * Por eso el mínimo de respuestas es un parámetro explícito, la calibración se
 * niega a correr por debajo de un mínimo global, y los ítems que no llegan al
 * umbral se quedan SIN parámetros en vez de recibir unos provisionales. Un ítem
 * sin calibrar ya tiene un comportamiento definido y correcto: se le trata como
 * un Rasch con su Elo (ver `select.ts` en `psych`).
 */

import type { DatabaseSync } from 'node:sqlite';

import { calibrate, surveil, type ItemSurveillance } from '@are/psych';

import {
  attemptsForSurveillance, keyIndexMap, quarantineExercise, responsesForCalibration,
  saveCalibration, type IrtRow,
} from './db.js';

export interface CalibrationJobOptions {
  /** Respuestas mínimas por ítem para darle parámetros propios. */
  readonly minResponses?: number;
  /** Respuestas totales por debajo de las cuales ni se intenta. */
  readonly minTotal?: number;
  /** Opciones por ítem: fija el suelo de adivinación. */
  readonly options?: number;
  /**
   * Si es `false`, se calcula todo y se informa pero no se escribe nada. Es el
   * modo por defecto de la primera vez que se corre sobre datos reales: una
   * retirada automática de ítems debe poder verse antes de que ocurra.
   */
  readonly apply?: boolean;
}

export interface CalibrationJobResult {
  readonly ran: boolean;
  /** Por qué no se ejecutó, si no se ejecutó. */
  readonly reason?: string;
  readonly nResponses: number;
  readonly nPersons: number;
  readonly nItems: number;
  readonly nCalibrated: number;
  readonly iterations: number;
  readonly converged: boolean;
  readonly logLik: number;
  readonly durationMs: number;
  readonly surveillance: readonly ItemSurveillance[];
  /** Ítems retirados, con el motivo. Vacío si `apply` era `false`. */
  readonly quarantined: readonly { id: string; reason: string }[];
  readonly runId: number | null;
}

const DEFAULTS = { minResponses: 200, minTotal: 500, options: 5, apply: true } as const;

export function runCalibration(
  d: DatabaseSync, opts: CalibrationJobOptions = {},
): CalibrationJobResult {
  const o = { ...DEFAULTS, ...opts };
  const t0 = Date.now();

  const responses = responsesForCalibration(d);
  const nPersons = new Set(responses.map((r) => r.person)).size;
  const nItems = new Set(responses.map((r) => r.item)).size;

  const vacio = {
    nResponses: responses.length, nPersons, nItems, nCalibrated: 0,
    iterations: 0, converged: false, logLik: 0, durationMs: Date.now() - t0,
    surveillance: [], quarantined: [], runId: null,
  };

  if (responses.length < o.minTotal) {
    return {
      ran: false,
      reason: `hacen falta al menos ${o.minTotal} respuestas y hay ${responses.length}`,
      ...vacio,
    };
  }

  const fit = calibrate(responses, { options: o.options, minResponses: o.minResponses });

  // La vigilancia usa la habilidad que acaba de salir del calibrador: es lo que
  // sustituye a la puntuación total, que aquí no significa nada (doc 08.5).
  const stats = surveil({
    attempts: attemptsForSurveillance(d),
    abilities: fit.abilities,
    keyIndex: keyIndexMap(d),
    options: o.options,
  });
  const byItem = new Map(stats.map((s) => [s.item, s]));

  const rows: IrtRow[] = fit.items
    .filter((x) => x.calibrated)
    .map((x) => ({
      exerciseId: x.item,
      a: x.a, b: x.b, c: x.c,
      seA: Number.isFinite(x.seA) ? x.seA : null,
      seB: Number.isFinite(x.seB) ? x.seB : null,
      nResponses: x.nResponses,
      rPbis: byItem.get(x.item)?.rPbis ?? null,
    }));

  const aRetirar = stats.filter((s) => s.quarantine);
  const quarantined: { id: string; reason: string }[] = aRetirar.map((s) => ({
    id: s.item,
    reason: s.flags.filter((f) => f.quarantine).map((f) => f.text).join(' · '),
  }));

  let runId: number | null = null;
  if (o.apply) {
    runId = saveCalibration(d, {
      nResponses: responses.length, nPersons, nItems,
      nCalibrated: rows.length, nQuarantined: quarantined.length,
      iterations: fit.iterations, converged: fit.converged, logLik: fit.logLik,
      minResponses: o.minResponses, durationMs: Date.now() - t0,
    }, rows);

    for (const q of quarantined) quarantineExercise(d, q.id, q.reason);
  }

  return {
    ran: true,
    nResponses: responses.length,
    nPersons,
    nItems,
    nCalibrated: rows.length,
    iterations: fit.iterations,
    converged: fit.converged,
    logLik: fit.logLik,
    durationMs: Date.now() - t0,
    surveillance: stats,
    quarantined: o.apply ? quarantined : [],
    runId,
  };
}
