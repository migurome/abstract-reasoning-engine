/**
 * Evaluador de calidad y dificultad a priori (doc 08).
 *
 * Tres puntuaciones con naturalezas distintas, que conviene no mezclar:
 *   quality    0-100  determinista, estructural
 *   ambiguity  0-100  determinista, salida del solver
 *   difficulty 0-10   híbrida: aquí sólo la parte a priori; la calibrada llega
 *                     después con datos de usuarios (Elo -> IRT).
 *
 * Un ítem puede ser excelente y muy difícil. La dificultad NO es un defecto;
 * la ambigüedad sí.
 */

import type { Scene } from '../core/scene.js';
import { sceneDistance } from '../core/matching.js';
import { getOperator } from '../rules/registry.js';
import { getTernary } from '../rules/ternary.js';
import { markerCost } from '../rules/marker.js';
import type { ErrorLabel, RuleProgram } from '../rules/types.js';
import type { SolveReport } from '../solve/solver.js';
import type { EliminationMatrix } from './elimination.js';
import type { AnticueReport } from './anticue.js';
import { visualComplexity } from './metrics.js';
import { channelVaries } from '../core/channels.js';
import { ITEM_CHANNELS } from '../core/channels.js';

export interface QualityReport {
  readonly quality: number;      // 0-100
  readonly ambiguity: number;    // 0-100
  readonly difficulty: number;   // 0-10
  readonly penalties: readonly { reason: string; amount: number }[];
  readonly effectiveRules: number;
  readonly varyingChannels: number;
  readonly visualComplexity: number;
  readonly meanDistractorDistance: number;
}

/**
 * Pesos de la dificultad a priori (doc 08.4, fase A).
 *
 * Estaban escritos dentro de la fórmula, que es donde deben estar mientras nadie
 * más los necesite. Se sacan aquí porque el diagnóstico del catálogo de reglas
 * (fase 14) tiene que INVERTIR la fórmula para decir cuánto coste haría falta para
 * alcanzar una dificultad que hoy no se alcanza, y dos copias de los mismos
 * coeficientes divergirían en el primer recalibrado — que es el fallo que este
 * proyecto se ha encontrado ya varias veces y siempre en silencio.
 *
 * Cambiar un número de aquí cambia la escala de dificultad del banco entero, con
 * lo que deja de ser comparable con lo ya calibrado. No se toca sin medir.
 */
export const DIFFICULTY_WEIGHTS = {
  rules: 1.2,
  activeMdl: 0.55,
  varyingChannels: 0.5,
  expensiveRule: 1.2,
  visual: 0.6,
  closeDistractors: 1.2,
  interiorUnknown: 0.6,
  constRule: 1.0,
  offset: 2.5,
} as const;

export function evaluate(args: {
  cells: readonly Scene[];
  options: readonly Scene[];
  keyIndex: number;
  program: RuleProgram;
  solve: SolveReport;
  elimination: EliminationMatrix;
  anticue: AnticueReport;
  /**
   * Las opciones que no son la clave, con su etiqueta de error y su distancia.
   *
   * `label: null` significa que la opción no se FABRICÓ a partir de un programa
   * equivocado: es el caso del intruso, donde las otras cuatro opciones son celdas
   * legítimas del tablero. Las penalizaciones que hablan de la variedad de errores
   * no se aplican entonces —no hay errores que variar—, pero la de distancias sí,
   * y ahí es donde más importa: una intrusa que se distingue de un vistazo es un
   * ejercicio fácil, y una que se parece mucho a las demás es difícil.
   */
  distractors: readonly { label: ErrorLabel | null; distance: number }[];
  /**
   * ¿Tiene la incógnita celdas a los dos lados? (doc 08.4, término de +0,60).
   *
   * Lo decide la geometría del tablero, no el nombre de la familia: quien resuelve
   * un hueco interior no puede extrapolar, tiene que verificar hacia atrás y hacia
   * adelante a la vez. Opcional para no romper a los llamantes que evalúan un
   * tablero suelto; ausente equivale a «la incógnita está al final», que es lo que
   * ocurría en todas las familias hasta `missing_middle`.
   */
  interiorUnknown?: boolean;
}): QualityReport {
  const { cells, options, keyIndex, program, solve, elimination, anticue, distractors } = args;
  const penalties: { reason: string; amount: number }[] = [];
  const pen = (reason: string, amount: number): void => {
    if (amount > 0) penalties.push({ reason, amount });
  };

  // ── Ambigüedad ────────────────────────────────────────────────────────────
  const rivals = Math.max(0, solve.defensible.length - 1);
  let ambiguity = rivals === 0 ? 0 : Math.min(100, 50 + 25 * rivals);
  if (solve.perceptuallyAmbiguous) ambiguity += 25;
  if (solve.verdict === 'KEY_NOT_SIMPLEST') ambiguity += 15;
  ambiguity = Math.min(100, ambiguity);

  pen('ambigüedad', rivals === 0 ? 0 : Math.min(40, 20 * rivals));
  pen('correspondencia entre celdas ambigua', solve.perceptuallyAmbiguous ? 12 : 0);

  // ── Distractores ──────────────────────────────────────────────────────────
  const fabricados = distractors.filter((d) => d.label !== null);
  const labels = new Set(fabricados.map((d) => d.label)).size;
  pen('poca variedad de errores', 3 * Math.max(0, fabricados.length - labels));

  const foils = distractors.filter((d) => d.label === 'LOCAL_PERTURBATION').length;
  pen('distractores arbitrarios', 5 * foils);

  const dists = distractors.map((d) => d.distance);
  const meanDist = dists.length === 0 ? 0 : dists.reduce((a, b) => a + b, 0) / dists.length;
  const spread = dists.length === 0 ? 0 : Math.max(...dists) - Math.min(...dists);
  // Distancias agolpadas: o todas cerca (ejercicio de agudeza visual, no de
  // razonamiento) o todas lejos (se resuelve por descarte sin entender la regla).
  pen('perfil de distancias plano', spread < 3 ? 8 : spread < 5 ? 4 : 0);

  const minPairwise = minPairDistance(options);
  pen('opciones demasiado parecidas', minPairwise <= 1 ? 20 : minPairwise <= 2 ? 8 : 0);

  // ── Anti-pistas ───────────────────────────────────────────────────────────
  pen('la clave destaca por un rasgo superficial', anticue.keySingletons.length * 20);
  pen('distractores descartables de un vistazo', Math.max(0, anticue.distractorSingletons.length - 2) * 5);

  // ── Lógicas decorativas ───────────────────────────────────────────────────
  pen('lógicas que no descartan ninguna opción', elimination.decorativeBindings.length * 10);

  // ── Complejidad visual ────────────────────────────────────────────────────
  const vc = Math.max(...cells.map(visualComplexity));
  pen('complejidad visual excesiva', vc > 10 ? Math.min(10, (vc - 10) * 2) : 0);

  // ── Degeneración ──────────────────────────────────────────────────────────
  const uniqueCells = new Set(cells.map((c) => JSON.stringify(c.items.map((i) => i.slot).sort()))).size;
  pen('tablero poco evolutivo', uniqueCells <= 1 ? 10 : 0);

  const quality = Math.max(0, Math.min(100, 100 - penalties.reduce((a, p) => a + p.amount, 0)));

  // ── Dificultad a priori (doc 08.4, fase A) ────────────────────────────────
  // Un programa conjuntista tiene UNA lógica y cero `bindings`: la relación vive en
  // `ternary`. Contar `bindings.length` dejaba estos ítems con cero lógicas
  // efectivas y sin el término de «lógica cara», pese a que un XOR o una diferencia
  // son de los operadores más caros del catálogo. Los dos términos se quedaban a
  // cero en silencio, que es la peor forma de equivocarse en una fórmula. Lo mismo
  // vale para un programa de INSTRUCCIÓN, que también tiene una sola lógica.
  const ruleCount = program.ternary !== undefined || program.marker !== undefined
    ? 1 : program.bindings.length;
  const effectiveRules = ruleCount - elimination.decorativeBindings.length;
  const varying = ITEM_CHANNELS.filter((ch) => channelVaries(cells, ch)).length;
  const hasExpensiveRule = program.ternary !== undefined
    ? getTernary(program.ternary.op).cost >= 5
    : program.marker !== undefined
    ? markerCost(program.marker) >= 5
    : program.bindings.some((b) => getOperator(b.op).cost(b.params) >= 5);
  const hasConst = program.bindings.some((b) => b.op === 'CONST');

  // Dos decisiones de calibración, ambas aprendidas midiendo y no supuestas:
  //
  // 1. Se usa la lectura MÁS SIMPLE hallada por el solver, no el coste del programa
  //    del generador. Un ítem construido con tres reglas que admite una lectura
  //    equivalente de una sola regla ES FÁCIL. Usar el ADN sobreestimaría siempre.
  //
  // 2. Se usa `mdlActiveMin` (la parte no constante) y no `mdlMin`. Los ~8 canales
  //    constantes aportan un suelo idéntico en todos los ítems; con el coste total,
  //    ejercicios de 1 y de 3 reglas daban 12,6 frente a 14,1 y la escala entera se
  //    comprimía entre 7 y 9, sin un solo ejercicio fácil.
  const mdlActive = Number.isFinite(solve.mdlActiveMin) ? solve.mdlActiveMin : 4;

  const raw =
    DIFFICULTY_WEIGHTS.rules * effectiveRules +
    DIFFICULTY_WEIGHTS.activeMdl * mdlActive +
    DIFFICULTY_WEIGHTS.varyingChannels * varying +
    (hasExpensiveRule ? DIFFICULTY_WEIGHTS.expensiveRule : 0) +
    DIFFICULTY_WEIGHTS.visual * Math.min(2, vc / 6) +
    DIFFICULTY_WEIGHTS.closeDistractors * (1 - Math.min(1, meanDist / 14)) +
    // El hueco interior prohíbe extrapolar: hay que cuadrar los dos lados a la vez.
    // El término estaba escrito en el doc 08.4 desde el principio y no en el código,
    // porque hasta ahora ninguna familia lo activaba. No cambia ni un ítem de las
    // seis familias anteriores: en todas ellas la incógnita cierra su carril.
    (args.interiorUnknown === true ? DIFFICULTY_WEIGHTS.interiorUnknown : 0) -
    (hasConst ? DIFFICULTY_WEIGHTS.constRule : 0);

  const difficulty = Math.max(1, Math.min(10, Math.round(raw - DIFFICULTY_WEIGHTS.offset)));

  void keyIndex;
  return {
    quality, ambiguity, difficulty, penalties,
    effectiveRules, varyingChannels: varying,
    visualComplexity: vc, meanDistractorDistance: meanDist,
  };
}

function minPairDistance(options: readonly Scene[]): number {
  let min = Infinity;
  for (let i = 0; i < options.length; i++) {
    for (let j = i + 1; j < options.length; j++) {
      min = Math.min(min, sceneDistance(options[i] as Scene, options[j] as Scene));
    }
  }
  return Number.isFinite(min) ? min : 0;
}
