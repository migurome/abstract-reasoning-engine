/**
 * Resultado explícito. El motor NUNCA lanza excepciones para señalar rechazos:
 * un rechazo es un dato (se cuenta, se agrupa y se analiza, doc 05.3).
 * Las excepciones quedan reservadas para errores de programación.
 */

export type Result<T, E = RejectReason> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: E; readonly detail?: string };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const fail = <E>(reason: E, detail?: string): Result<never, E> =>
  detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };

/** Motivos de rechazo. Su histograma es el principal instrumento de diagnóstico. */
export type RejectReason =
  // generación
  | 'NO_PROGRAM_FOUND'        // el muestreo no halló un programa con el presupuesto MDL
  | 'SEED_SCENE_UNSAT'        // el CSP de la escena semilla es insatisfacible
  | 'RULE_FAILED'             // una regla desbordó su retículo con boundary='fail'
  | 'DEGENERATE_BOARD'        // dos celdas idénticas: la serie no evoluciona
  | 'TOO_COMPLEX'             // demasiados elementos o solape excesivo
  | 'OCCLUDED'                // tinta oculta por encima del umbral
  // validación
  | 'RULE_DOES_NOT_EXPLAIN'   // G1: el programa no explica todas las transiciones
  | 'KEY_MISMATCH'            // G2: la clave no satisface el programa
  | 'DISTRACTOR_ALSO_CORRECT' // G3: doble solución
  | 'RULE_ELIMINATES_NOTHING' // G3: una lógica es decorativa
  | 'DUPLICATE_OPTIONS'       // G4: dos opciones indistinguibles
  | 'AMBIGUOUS'               // G5: otra hipótesis simple predice otra opción
  | 'UNSOLVABLE'              // G5: ninguna hipótesis de H explica el tablero
  | 'KEY_NOT_SIMPLEST'        // G5: la lectura más simple no es la clave
  // distractores
  | 'NOT_ENOUGH_DISTRACTORS'
  | 'SINGLETON_KEY'           // la clave destaca por un rasgo superficial
  // calidad
  | 'LOW_QUALITY'
  | 'DIFFICULTY_OFF_TARGET';

export function unwrap<T>(r: Result<T, unknown>): T {
  if (!r.ok) throw new Error(`unwrap() sobre un fallo: ${String(r.reason)}${r.detail ? ` (${r.detail})` : ''}`);
  return r.value;
}
