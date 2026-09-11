/**
 * Registro de operadores. Añadir un operador nuevo es añadir una entrada aquí:
 * el generador, el solver, los distractores y el evaluador de calidad lo recogen
 * automáticamente porque todos trabajan contra `RuleOperator`, no contra nombres.
 */

import type { OperatorId, RuleOperator } from './types.js';
import { ACCEL_PROG, ALTERNATE, CONST, CYCLE, PROGRESSION } from './defs/arith.js';
import { COUNT_DELTA } from './defs/struct.js';
import { DISTRIBUTE } from './defs/distribute.js';

const ALL: readonly RuleOperator[] = [CONST, PROGRESSION, ACCEL_PROG, ALTERNATE, CYCLE, COUNT_DELTA, DISTRIBUTE];

const BY_ID = new Map<OperatorId, RuleOperator>(ALL.map((op) => [op.id, op]));

export function getOperator(id: OperatorId): RuleOperator {
  const op = BY_ID.get(id);
  if (op === undefined) throw new Error(`Operador desconocido: ${id}`);
  return op;
}

export function allOperators(): readonly RuleOperator[] {
  return ALL;
}

/** Operadores capaces de actuar sobre un canal dado. */
export function operatorsForChannel(channel: string): readonly RuleOperator[] {
  return ALL.filter((op) => op.channels === '*' || (op.channels as readonly string[]).includes(channel));
}

/**
 * Operadores que el SOLVER debe probar sobre una serie de un canal de ítem.
 * `COUNT_DELTA` se excluye: su aritmética es la de `PROGRESSION` y probarlo
 * duplicaría hipótesis equivalentes sin añadir predicciones nuevas.
 */
export function inferenceOperators(): readonly RuleOperator[] {
  return [CONST, PROGRESSION, ALTERNATE, CYCLE, DISTRIBUTE, ACCEL_PROG];
}

export { ACCEL_PROG, ALTERNATE, CONST, COUNT_DELTA, CYCLE, DISTRIBUTE, PROGRESSION };
