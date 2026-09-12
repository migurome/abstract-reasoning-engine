/**
 * De un `Exercise` del motor a una fila del banco.
 *
 * ── POR QUÉ ESTO VIVE AQUÍ ──────────────────────────────────────────────────
 *
 * Estaba en `apps/web/lib/bank.ts`, y decidir CÓMO SE GUARDA un ejercicio no es
 * una preocupación de la capa web: es de la capa que guarda. Tenerlo arriba tenía
 * dos consecuencias, y las dos aparecieron en la auditoría del doc 13:
 *
 *   · `packages/persistence` no se podía probar sin arrastrar la aplicación web,
 *     así que no se probaba: 1.546 líneas con cero tests.
 *   · Las decisiones sobre el ADN guardado —qué firma, cuántas reglas, qué se
 *     poda— quedaban lejos de la tabla que las consume, y se desincronizaron.
 *
 * La firma y el recuento de lógicas se piden AL MOTOR (`programSignature`,
 * `programRuleCount`) en vez de calcularse aquí. Antes se calculaban aquí con un
 * `switch` propio que no conocía las clases `marker` ni `invariant`, y el efecto
 * no era cosmético: la firma salía vacía, el tope de sobreexposición agrupaba
 * todos esos ítems como uno solo, y el banco guardaba 4 ítems de intruso de los 15
 * que le tocaban.
 */

import {
  featuresOf, programRuleCount, programSignature,
  type Exercise, type Scene,
} from '@are/engine';

import type { SaveExerciseInput } from './db.js';

/**
 * Lógicas del ejercicio, para la ficha de revisión.
 *
 * Las clases que no son seriales tienen una sola lógica y cero `bindings`: se
 * emite una fila que la describa, o el ADN de la ficha sale en blanco.
 */
function ruleRows(e: Exercise): SaveExerciseInput['rules'] {
  const eliminates = (i: number): number[] => e.derivation.reasons[i]?.eliminates ?? [];

  if (e.program.ternary !== undefined) {
    const t = e.program.ternary;
    return [{ bindingIdx: 0, ruleId: t.op, channel: 'slot', axis: t.axis, params: {}, eliminates: eliminates(0) }];
  }

  if (e.program.marker !== undefined) {
    const m = e.program.marker;
    return [{
      bindingIdx: 0,
      ruleId: 'MARKER_OP',
      channel: String(m.target),
      axis: m.axis,
      params: { signal: m.signal, states: m.states, steps: m.steps },
      eliminates: eliminates(0),
    }];
  }

  if (e.program.invariant !== undefined) {
    return [{
      bindingIdx: 0,
      ruleId: 'INVARIANT',
      channel: e.program.invariant.feature,
      axis: 'seq',
      params: {},
      eliminates: eliminates(0),
    }];
  }

  return e.program.bindings.map((b, i) => ({
    bindingIdx: i,
    ruleId: b.op,
    channel: String(b.channel),
    axis: b.axis,
    params: b.params,
    eliminates: eliminates(i),
  }));
}

/**
 * ADN a guardar, sin las celdas que ya están en el tablero.
 *
 * `TernaryBinding.freeCells` lleva seis escenas completas que YA están en `board`:
 * el programa de un ítem `setgrid` ocupaba 3.392 bytes frente a los ~600 de las
 * demás familias, un 5,6x, para duplicar datos que nadie vuelve a leer. Y no hacían
 * falta para el principio P4: la seed las regenera, porque el muestreo es
 * determinista.
 *
 * Lo mismo vale para `InvariantBinding.cells`, que son las cinco celdas del
 * intruso: están enteras en `board`.
 */
function programToSave(program: Exercise['program']): unknown {
  if (program.ternary !== undefined) {
    const { freeCells, ...rest } = program.ternary;
    void freeCells;
    return { ...program, ternary: rest };
  }
  if (program.invariant !== undefined) {
    const { cells, ...rest } = program.invariant;
    void cells;
    return { ...program, invariant: rest };
  }
  return program;
}

/** Un número finito, o el valor de repuesto. Los MDL pueden salir infinitos. */
function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

export function toSaveInput(e: Exercise): SaveExerciseInput {
  const mdlMin = finite(e.solve.mdlMin);
  const mdlActiveMin = finite(e.solve.mdlActiveMin);

  return {
    id: `${e.engineVersion}:${e.seed}`,
    seed: e.seed,
    engineVersion: e.engineVersion,
    familyId: e.familyId,
    config: e.config,
    program: programToSave(e.program),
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
    // Del motor, no de aquí: es la misma función que usa el mapa del archivo.
    ruleSignature: programSignature(e.program, (e.cells[0] as Scene | undefined)?.layout),
    nRules: programRuleCount(e.program),
    mdlMin,
    mdlIntended: e.mdlIntended,
    mdlIntendedRules: e.mdlIntendedRules,
    mdlActiveMin,
    visualComplexity: e.quality.visualComplexity,
    // Calculadas en el único sitio donde un ítem entra en la base. Es lo que
    // garantiza que el modelo de arranque en frío entrene y prediga con las mismas
    // columnas (doc 08.4, fase D).
    features: featuresOf({
      familyId: e.familyId,
      program: e.program,
      quality: e.quality,
      mdlMin,
      mdlActiveMin,
      mdlIntended: e.mdlIntended,
      mdlIntendedRules: e.mdlIntendedRules,
      nCells: e.cells.length,
      nOptions: e.options.length,
    }),
    rules: ruleRows(e),
  };
}
