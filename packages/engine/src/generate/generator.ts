/**
 * Generador de ejercicios (doc 05.3) — la orquestación completa.
 *
 * Función PURA: mismo (seed, config, ENGINE_VERSION) -> mismo ejercicio, bit a bit.
 *
 * El generador está diseñado para RECHAZAR. Generar cuesta microsegundos; publicar
 * un ítem ambiguo destruye la confianza en el producto.
 *
 * No sabe qué es una serie ni una matriz: trabaja contra `Family` y sus carriles.
 * Añadir una familia no toca este fichero.
 */

import { canonicalJson, canonicalKey, sceneHash } from '../core/canonical.js';
import { sceneDistance } from '../core/matching.js';
import { makeRng, type Rng } from '../core/rng.js';
import { hash64 } from '../core/hash.js';
import { joinLocalized, localized, type LocalizedText } from '../core/i18n.js';
import { fail, ok, type RejectReason, type Result } from '../core/result.js';
import type { Scene } from '../core/scene.js';
import { programCost, programRuleCost, programExplainsAll } from '../rules/apply.js';
import { getOperator } from '../rules/registry.js';
import { getTernary, ternaryHolds } from '../rules/ternary.js';
import { describeMarker } from '../rules/marker.js';
import { readIntruders } from '../rules/invariant.js';
import type { ErrorLabel, RuleProgram } from '../rules/types.js';
import { getFamily } from '../families/registry.js';
import { unknownIsInterior, type Family, type FamilyId } from '../families/types.js';
import { generateCandidates } from '../distract/distractors.js';
import { selectDistractors } from '../distract/select.js';
import { buildElimination } from '../quality/elimination.js';
import { checkAnticues, governedFeatures } from '../quality/anticue.js';
import { evaluate, type QualityReport } from '../quality/score.js';
import { duplicateOptions, solveBoard, solveIntruder, type SolveReport } from '../solve/solver.js';
import { sampleFor } from './sampler.js';

export const ENGINE_VERSION = '0.3.0';

export interface GenConfig {
  readonly family: FamilyId;
  readonly targetDifficulty: number;  // 1..10
  readonly maxItems: number;
  readonly strictness: 'draft' | 'normal' | 'exam';
}

export const DEFAULT_CONFIG: GenConfig = {
  family: 'series', targetDifficulty: 5, maxItems: 4, strictness: 'normal',
};

export interface ExerciseOption {
  readonly scene: Scene;
  readonly isKey: boolean;
  readonly errorLabel: ErrorLabel | null;
  readonly bindingIndex: number;
  readonly explanation: LocalizedText;
}

export interface Exercise {
  readonly seed: string;
  readonly engineVersion: string;
  readonly config: GenConfig;
  readonly familyId: FamilyId;
  readonly program: RuleProgram;          // el ADN
  /** Casillas visibles, en orden de índice. La incógnita NO se incluye. */
  readonly cells: readonly Scene[];
  /** Disposición visual: filas de índices dentro de `cells`, con -1 = incógnita. */
  readonly visualRows: readonly (readonly number[])[];
  readonly unknownIndex: number;
  readonly options: readonly ExerciseOption[];
  readonly keyIndex: number;
  readonly derivation: {
    readonly reasons: readonly { text: LocalizedText; eliminates: number[] }[];
    readonly whyNot: readonly { option: number; label: ErrorLabel | null; text: LocalizedText }[];
  };
  readonly quality: QualityReport;
  readonly solve: SolveReport;
  readonly mdlIntended: number;
  /** Coste de las reglas del generador: la magnitud homóloga de `mdlActiveMin`. */
  readonly mdlIntendedRules: number;
  readonly contentHash: string;
  readonly prompt: LocalizedText;
}

const QUALITY_THRESHOLD = { draft: 45, normal: 65, exam: 80 } as const;
const AMBIGUITY_THRESHOLD = { draft: 40, normal: 15, exam: 0 } as const;

/** Textos legibles de los errores, para la explicación del ejercicio. */
const ERROR_TEXT: Record<ErrorLabel, LocalizedText> = {
  RULE_OMITTED: { es: 'Deja una de las lógicas sin aplicar.', en: 'Leaves one of the logics unapplied.' },
  RULE_INVERTED: { es: 'Aplica la lógica en sentido contrario.', en: 'Applies the logic in the opposite direction.' },
  RULE_MAGNITUDE: { es: 'Acierta la lógica pero se equivoca en la magnitud del cambio.', en: 'Gets the logic right but the size of the change wrong.' },
  PHASE_OFF_BY_ONE: { es: 'Va un paso desfasado respecto a la serie.', en: 'Is one step out of phase with the series.' },
  LAST_CELL_REPEATED: { es: 'Repite la casilla anterior sin aplicar ninguna lógica.', en: 'Repeats the previous cell without applying any logic.' },
  CHANNEL_SWAPPED: { es: 'Aplica la lógica al atributo equivocado.', en: 'Applies the logic to the wrong attribute.' },
  WRONG_SELECTOR: { es: 'Aplica la lógica a los elementos equivocados.', en: 'Applies the logic to the wrong elements.' },
  WRONG_AXIS: { es: 'Aplica la lógica en la dirección equivocada.', en: 'Applies the logic in the wrong direction.' },
  ACCEL_AS_LINEAR: { es: 'Trata como constante un cambio que se acelera en cada paso.', en: 'Treats as constant a change that accelerates at each step.' },
  CELL_COPIED: { es: 'Reproduce otra casilla del tablero.', en: 'Reproduces another cell of the board.' },
  LOCAL_PERTURBATION: { es: 'Altera un detalle de la figura correcta.', en: 'Alters a detail of the correct figure.' },
  SET_WRONG_OP: { es: 'Combina las dos primeras casillas con la operación equivocada.', en: 'Combines the first two cells with the wrong operation.' },
  SET_OPERANDS_SWAPPED: { es: 'Aplica la operación correcta pero cambiando el orden de las dos casillas.', en: 'Applies the right operation but swaps the order of the two cells.' },
};

/** Sin etiqueta no hay nada que explicar, pero el campo sigue existiendo. */
const NO_TEXT: LocalizedText = { es: '', en: '' };

export function generate(seed: string, config: GenConfig = DEFAULT_CONFIG): Result<Exercise> {
  const family: Family = getFamily(config.family);
  const rng = makeRng(`${seed}|${ENGINE_VERSION}|${config.family}`);

  // ── Programa y escena semilla ─────────────────────────────────────────────
  // La familia decide la VÍA de muestreo declarando `programKind`; el generador no
  // sabe qué familias existen. Un programa conjuntista no tiene semilla que
  // propagar: sus celdas libres son datos, no consecuencia (doc 03.4).
  const sampled = sampleFor(rng.derive('program'), {
    family, targetDifficulty: config.targetDifficulty, maxItems: config.maxItems,
  });
  if (sampled === null) return fail('NO_PROGRAM_FOUND');
  return generateFrom(sampled.program, config, seed);
}

/**
 * Construye y valida un ejercicio A PARTIR DE UN PROGRAMA YA DADO.
 *
 * `generate` muestrea un programa y llama aquí; la búsqueda por iluminación
 * (doc 05.5) trae programas MUTADOS de su archivo y llama aquí también. Separarlo
 * es lo que permite que el genoma sea el programa y no la seed, que es el requisito
 * para que mutar signifique algo: mutar una seed produce un ejercicio sin ninguna
 * relación con el anterior, y eso no es evolución sino sorteo con otro nombre.
 *
 * Sobre el principio P4, que esto matiza y conviene decirlo: el ADN reproducible es
 * el PROGRAMA más esta `seed` (que sólo gobierna distractores y barajado), no la
 * seed sola. Para los ejercicios muestreados siguen coincidiendo —la seed reproduce
 * el programa— pero para los que vienen del archivo no, y ambos se guardan en la
 * base desde la fase 5.
 */
export function generateFrom(
  program: RuleProgram, config: GenConfig, seed: string,
): Result<Exercise> {
  const family: Family = getFamily(config.family);
  const rng = makeRng(`${seed}|${ENGINE_VERSION}|${config.family}`);
  const rngDistract = rng.derive('distractors');
  const rngShuffle = rng.derive('shuffle');

  // Rasgos que la lógica de ESTE ejercicio determina: no pueden contar como pistas
  // superficiales, porque leerlos es resolverlo (doc 07.5).
  const governed = governedFeatures(program);

  // ── Tablero completo (la incógnita incluida) ──────────────────────────────
  const built = family.build(program);
  if (!built.ok) return built;
  const board = built.value;

  // La pregunta invertida tiene su propia vía. Es la ÚNICA ramificación por
  // `questionKind` del motor, y está aquí porque a partir de este punto todo lo
  // que sigue presupone una casilla tapada: quién es la clave, quiénes son las
  // opciones, qué significa que la clave aparezca en el tablero.
  if (family.questionKind === 'intruder') {
    return finishIntruder(program, config, seed, family, board, rngShuffle);
  }

  const key = board[family.unknownIndex] as Scene;

  // Rechazo temprano: si dos casillas visibles son idénticas, el tablero no evoluciona.
  // En familias de carriles independientes la repetición se comprueba sólo DENTRO
  // de cada carril: entre carriles no pierde información (ver `independentLanes`).
  const visible = board.filter((_, i) => i !== family.unknownIndex);
  const visibleKeys = visible.map(canonicalKey);
  const keyKey = canonicalKey(key);

  if (family.independentLanes === true) {
    // La repetición se comprueba sólo DENTRO de cada carril: entre carriles no
    // pierde información (ver `independentLanes`). Eso incluye a la clave: que
    // coincida con una celda de OTRA fila no regala nada, porque no hay forma de
    // saber cuál copiar. En una familia aritmética es además inevitable —con seis
    // cuentas posibles y nueve celdas, el palomar decide— y exigirlo tiraba el
    // 28 % de los tableros.
    for (const axis of family.axes) {
      for (const lane of family.lanes(axis)) {
        const ks = lane.map((i) => canonicalKey(board[i] as Scene));
        if (new Set(ks).size < ks.length) return fail('DEGENERATE_BOARD', 'celdas repetidas en un carril');
      }
    }
  } else {
    if (new Set(visibleKeys).size < visible.length) return fail('DEGENERATE_BOARD');
    // Si la clave ya está a la vista, «cópiala» resuelve el ítem sin razonar.
    if (visibleKeys.includes(keyKey)) return fail('DEGENERATE_BOARD', 'la clave ya aparece en el tablero');
  }

  // ── G1 · El programa explica TODAS las transiciones de TODOS los carriles ──
  // Para un programa conjuntista, G1 es la relación cumplida en TODOS los carriles,
  // no sólo en el de la incógnita: es lo que convierte las dos primeras filas en
  // demostraciones y no en decorado.
  if (program.ternary !== undefined) {
    const t = program.ternary;
    const op = getTernary(t.op);
    const allHold = family.lanes(t.axis).every((lane) => {
      if (lane.length !== 3) return false;
      const [i0, i1, i2] = lane as [number, number, number];
      const a = board[i0], b = board[i1], c = board[i2];
      return a !== undefined && b !== undefined && c !== undefined && ternaryHolds(op, a, b, c);
    });
    if (!allHold) return fail('RULE_DOES_NOT_EXPLAIN');
  } else if (!programExplainsAll(program, board, (axis) => family.lanes(axis))) {
    return fail('RULE_DOES_NOT_EXPLAIN');
  }

  // ── Distractores ──────────────────────────────────────────────────────────
  const candidates = generateCandidates(board, family, program, key, rngDistract);
  if (candidates.length < family.optionCount - 1) return fail('NOT_ENOUGH_DISTRACTORS');

  const selection = selectDistractors(board, family, program, key, candidates, family.optionCount - 1);
  if (selection === null) {
    // Ninguna combinación cumple las restricciones duras. El motivo más informativo
    // es el anti-pista, así que se distingue para la telemetría.
    const probe = checkAnticues([key, ...candidates.slice(0, 4).map((c) => c.scene)], 0, governed);
    return fail(probe.keySingletons.length > 0 ? 'SINGLETON_KEY' : 'NOT_ENOUGH_DISTRACTORS');
  }

  // ── Barajar: la clave debe caer en posición uniforme ──────────────────────
  const order = rngShuffle.shuffle([
    { scene: key, isKey: true, label: null as ErrorLabel | null, bindingIndex: -1 },
    ...selection.chosen.map((c) => ({
      scene: c.scene, isKey: false, label: c.label, bindingIndex: c.bindingIndex,
    })),
  ]);
  const optionScenes = order.map((o) => o.scene);
  const keyIndex = order.findIndex((o) => o.isKey);

  // ── G4 · Todas las opciones distintas ─────────────────────────────────────
  if (duplicateOptions(optionScenes).length > 0) return fail('DUPLICATE_OPTIONS');

  // ── G3 · Matriz de eliminación sobre el conjunto barajado ─────────────────
  const elimination = buildElimination(board, family, optionScenes, program);
  if (elimination.fullySatisfying.length !== 1) return fail('DISTRACTOR_ALSO_CORRECT');
  if (elimination.fullySatisfying[0] !== keyIndex) return fail('KEY_MISMATCH');
  if (elimination.decorativeBindings.length > 0) return fail('RULE_ELIMINATES_NOTHING');

  // ── G5 · Unicidad: el solver reconstruye todo sin ver el ADN ──────────────
  const solve = solveBoard(board, family, optionScenes, keyIndex);
  // El motivo se afina con el detalle: `AMBIGUOUS` tapaba dos diagnósticos muy
  // distintos —hay otra opción defendible, o la correspondencia entre elementos no
  // es única— y el histograma de rechazos, que es el instrumento de diagnóstico
  // principal (doc 05.3), los daba como uno solo.
  if (solve.verdict === 'AMBIGUOUS') {
    // Qué canal sostiene la lectura rival, no sólo cuántas hay: sin eso, un rechazo
    // que apunta a una hipótesis demasiado laxa del catálogo es indistinguible de
    // uno legítimo. Las dos veces que la puerta resultó estar mal —`wrap` sobre una
    // magnitud, `DISTRIBUTE` sobre un carril único— se vieron precisamente así.
    const rival = solve.defensible.find((i) => i !== keyIndex);
    const worst = rival === undefined ? undefined : solve.explanations[rival]?.channels
      .filter((c) => c.opId !== 'CONST')
      .sort((a, b) => b.cost - a.cost)[0];
    return fail('AMBIGUOUS', `${solve.defensible.length} lecturas defendibles`
      + (worst === undefined ? '' : `; la rival se apoya en ${worst.channel}:${worst.opId}`));
  }
  if (solve.verdict === 'UNSOLVABLE') {
    // Qué canal bloqueó la lectura de la clave: sin esto, un rechazo que apunta a
    // un hueco del catálogo de operadores es indistinguible de uno legítimo.
    const blocked = solve.explanations[keyIndex]?.blockedBy;
    return fail('UNSOLVABLE', blocked === undefined ? undefined : `canal bloqueante: ${String(blocked)}`);
  }
  if (solve.verdict === 'KEY_NOT_SIMPLEST') return fail('KEY_NOT_SIMPLEST');

  // ── Calidad ───────────────────────────────────────────────────────────────
  const anticue = checkAnticues(optionScenes, keyIndex, governed);
  const quality = evaluate({
    cells: visible, options: optionScenes, keyIndex, program, solve, elimination, anticue,
    distractors: selection.chosen,
    interiorUnknown: unknownIsInterior(family),
  });
  if (quality.quality < QUALITY_THRESHOLD[config.strictness]) return fail('LOW_QUALITY');
  if (quality.ambiguity > AMBIGUITY_THRESHOLD[config.strictness]) {
    return fail('AMBIGUOUS', solve.perceptuallyAmbiguous
      ? 'correspondencia entre elementos ambigua'
      : `puntuación de ambigüedad ${quality.ambiguity}`);
  }

  // ── Derivación: subproducto de la validación, no un texto inventado ───────
  const unaSola = (text: LocalizedText): { text: LocalizedText; eliminates: number[] }[] => [{
    text,
    eliminates: elimination.rows.flatMap((row, i) => (row[0] === true ? [i] : [])),
  }];

  const ternaria = program.ternary;
  const reasons = ternaria !== undefined
    ? unaSola(localized((t, L) =>
        t(`En cada fila, ${getTernary(ternaria.op).text[L]}.`,
          `In each row, ${getTernary(ternaria.op).text[L]}.`)))
    : program.marker !== undefined
    ? unaSola(describeMarker(program.marker))
    : program.bindings.map((b, j) => ({
        text: getOperator(b.op).describe(b.params, b.channel, b.selector),
        eliminates: elimination.rows.flatMap((row, i) => (row[j] === true ? [i] : [])),
      }));

  const bindingText = (idx: number): LocalizedText => {
    const b = program.bindings[idx];
    if (b === undefined) return NO_TEXT;
    const d = getOperator(b.op).describe(b.params, b.channel, b.selector);
    return localized((t, L) => t(` Lógica afectada: «${d[L]}»`, ` Logic involved: «${d[L]}»`));
  };

  const whyNot = order.flatMap((o, i) =>
    o.isKey ? [] : [{
      option: i,
      label: o.label,
      text: o.label === null
        ? NO_TEXT
        : joinLocalized([ERROR_TEXT[o.label], o.bindingIndex >= 0 ? bindingText(o.bindingIndex) : NO_TEXT], ''),
    }],
  );

  const options: ExerciseOption[] = order.map((o) => ({
    scene: o.scene,
    isKey: o.isKey,
    errorLabel: o.label,
    bindingIndex: o.bindingIndex,
    explanation: o.isKey
      ? { es: 'Cumple todas las lógicas del tablero.', en: 'It satisfies every logic on the board.' }
      : o.label === null ? NO_TEXT : ERROR_TEXT[o.label],
  }));

  const contentHash = hash64(
    canonicalJson({
      family: family.id,
      cells: board.map(canonicalKey),
      options: optionScenes.map(sceneHash),
      keyIndex,
    }),
  );

  return ok({
    seed, engineVersion: ENGINE_VERSION, config, familyId: family.id,
    program,
    cells: board,
    visualRows: family.visualRows(),
    unknownIndex: family.unknownIndex,
    options, keyIndex,
    derivation: { reasons, whyNot },
    quality, solve,
    mdlIntended: programCost(program),
    mdlIntendedRules: programRuleCost(program),
    contentHash,
    prompt: family.prompt(),
  });
}

/**
 * La vía del INTRUSO (doc 04, F5). Mecánica invertida: la respuesta es una de las
 * celdas a la vista.
 *
 * Comparte con la vía normal todo lo que se puede compartir —la evaluación de
 * calidad, el hash de contenido, los umbrales— y se separa en lo que realmente es
 * distinto, que es más de lo que parece:
 *
 *  · **No hay distractores que fabricar.** Las otras cuatro celdas SON las otras
 *    cuatro opciones. Toda la capa del doc 07 sobra aquí, y eso no es un atajo:
 *    un distractor es «el resultado de ejecutar un programa equivocado», y en un
 *    intruso no hay programa que ejecutar mal, hay un criterio que no se ve.
 *  · **Que la clave aparezca en el tablero no es un defecto: es la definición.**
 *    La comprobación que en las demás familias rechaza el ítem aquí lo describe.
 *  · **La puerta de unicidad es otra pregunta.** `solveIntruder` quita cada opción
 *    del conjunto en vez de sustituir una incógnita por ella.
 *
 * Lo que sí se conserva íntegro es la exigencia: el ítem se rechaza salvo que
 * exista UNA sola lectura defendible, y sobre el espacio completo de predicados,
 * no sólo sobre el que el muestreador sabe construir.
 */
function finishIntruder(
  program: RuleProgram, config: GenConfig, seed: string,
  family: Family, board: readonly Scene[], rngShuffle: Rng,
): Result<Exercise> {
  const inv = program.invariant;
  if (inv === undefined) return fail('NO_PROGRAM_FOUND', 'falta el invariante');

  // G4 · las cinco figuras han de ser distinguibles entre sí. Dos idénticas no
  // sólo son feas: harían imposible señalar a una de ellas.
  if (duplicateOptions(board).length > 0) return fail('DUPLICATE_OPTIONS');

  // ── Barajar: el intruso debe caer en posición uniforme ────────────────────
  const order = rngShuffle.shuffle(board.map((scene, i) => ({ scene, isKey: i === inv.oddIndex })));
  const optionScenes = order.map((o) => o.scene);
  const keyIndex = order.findIndex((o) => o.isKey);
  if (keyIndex < 0) return fail('KEY_MISMATCH');

  // ── G5 · Unicidad: ¿señala algún otro criterio a otra celda? ──────────────
  const solve = solveIntruder(board, family, optionScenes, keyIndex);
  if (solve.verdict === 'UNSOLVABLE') {
    return fail('UNSOLVABLE', 'ningún rasgo separa a una sola celda de las demás');
  }
  if (solve.verdict === 'AMBIGUOUS') {
    return fail('AMBIGUOUS', `${solve.defensible.length} celdas defendibles como intruso`);
  }
  if (solve.verdict === 'KEY_NOT_SIMPLEST') return fail('KEY_NOT_SIMPLEST');

  // ── G1 · El criterio DECLARADO es el que señala al intruso ───────────────
  //
  // Independiente de G5 y necesario, aunque al principio no lo pusiera: G5 busca
  // en todo `H_pred` y se conforma con que haya UNA lectura: si el muestreador se
  // equivocara y construyera un tablero donde el rasgo que separa no es el que el
  // programa dice, G5 lo aceptaría igual y el ejercicio saldría con una derivación
  // que habla de otra cosa. La derivación es la promesa central del producto, así
  // que tiene que comprobarse contra el ADN y no contra lo que se encuentre.
  const declarada = readIntruders(optionScenes).find((l) => l.feature === inv.feature);
  if (declarada === undefined) {
    return fail('RULE_DOES_NOT_EXPLAIN', `el rasgo «${inv.feature}» no separa a ninguna celda`);
  }
  if (declarada.index !== keyIndex) return fail('KEY_MISMATCH');

  // ── G3 · El criterio declarado descarta a las otras cuatro y sólo a ellas ─
  // La misma matriz de eliminación que el resto del motor, con una columna: la
  // construye `buildElimination`, no este bloque, para que la vía del intruso y
  // la que revalida el gauntlet no puedan divergir.
  const elimination = buildElimination(board, family, optionScenes, program);
  if (elimination.fullySatisfying.length !== 1) return fail('DISTRACTOR_ALSO_CORRECT');
  if (elimination.fullySatisfying[0] !== keyIndex) return fail('KEY_MISMATCH');
  if (elimination.decorativeBindings.length > 0) return fail('RULE_ELIMINATES_NOTHING');
  const rows = elimination.rows;

  // ── Calidad ───────────────────────────────────────────────────────────────
  // El anti-pistas NO se aplica aquí, y conviene decir por qué en vez de dejarlo
  // en silencio: su pregunta es «¿destaca la clave por un rasgo que la lógica no
  // gobierna?», y en un intruso la clave destaca POR DEFINICIÓN — destacar es lo
  // que la hace clave. Lo que en las demás familias vigila el test de singleton,
  // aquí lo vigila G5, que es más estricto: no basta con que ningún otro rasgo
  // destaque, es que ningún otro rasgo puede señalar a otra celda.
  const anticue = { keySingletons: [], distractorSingletons: [], ok: true };
  // Las «distancias de los distractores» aquí son lo parecidas que son al intruso
  // las otras cuatro. No es una analogía forzada: es exactamente la magnitud que
  // decide si el ítem se ve de un golpe o hay que compararlas una a una, y sin
  // pasarla la fórmula daba el mismo valor a todos los intrusos.
  const otras = optionScenes.flatMap((s, i) =>
    (i === keyIndex ? [] : [{
      label: null,
      distance: sceneDistance(optionScenes[keyIndex] as Scene, s),
    }]));
  const quality = evaluate({
    cells: board, options: optionScenes, keyIndex, program, solve, elimination, anticue,
    distractors: otras,
  });
  if (quality.quality < QUALITY_THRESHOLD[config.strictness]) return fail('LOW_QUALITY');
  if (quality.ambiguity > AMBIGUITY_THRESHOLD[config.strictness]) {
    return fail('AMBIGUOUS', `puntuación de ambigüedad ${quality.ambiguity}`);
  }

  // ── Derivación ────────────────────────────────────────────────────────────
  const criterio = declarada.text;
  const reasons = [{
    text: localized((t, L) => t(`En las otras cuatro, ${criterio[L]}.`, `In the other four, ${criterio[L]}.`)),
    // Las que el criterio DESCARTA son las que lo cumplen: las cuatro conformes.
    // La que queda es la respuesta, y así es como se resuelve un intruso.
    eliminates: rows.flatMap((r, i) => (r[0] === true ? [i] : [])),
  }];
  const whyNot = order.flatMap((o, i) => (o.isKey ? [] : [{
    option: i,
    label: null as ErrorLabel | null,
    text: localized((t, L) => t(`Cumple el criterio: ${criterio[L]}.`, `It meets the criterion: ${criterio[L]}.`)),
  }]));

  const options: ExerciseOption[] = order.map((o) => ({
    scene: o.scene,
    isKey: o.isKey,
    errorLabel: null,
    bindingIndex: -1,
    explanation: o.isKey
      ? localized((t, L) => t(`Es la única que no cumple el criterio: en las demás, ${criterio[L]}.`,
                              `It is the only one that fails the criterion: in the others, ${criterio[L]}.`))
      : { es: 'Cumple el criterio, así que no es la intrusa.', en: 'It meets the criterion, so it is not the odd one out.' },
  }));

  const contentHash = hash64(canonicalJson({
    family: family.id,
    cells: board.map(canonicalKey),
    options: optionScenes.map(sceneHash),
    keyIndex,
  }));

  return ok({
    seed, engineVersion: ENGINE_VERSION, config, familyId: family.id,
    program,
    cells: board,
    visualRows: family.visualRows(),
    unknownIndex: family.unknownIndex,
    options, keyIndex,
    derivation: { reasons, whyNot },
    quality, solve,
    mdlIntended: programCost(program),
    mdlIntendedRules: programRuleCost(program),
    contentHash,
    prompt: family.prompt(),
  });
}

export interface BatchStats {
  readonly attempted: number;
  readonly accepted: number;
  readonly rejections: Readonly<Record<string, number>>;
}

/**
 * Generación en lote. El histograma de rechazos es el instrumento de diagnóstico
 * más útil del sistema: dice qué operador está mal parametrizado sin tener que
 * inspeccionar ítems uno a uno (doc 05.3).
 */
export function generateBatch(
  baseSeed: string, n: number, config: GenConfig = DEFAULT_CONFIG, maxAttempts = n * 60,
): { exercises: Exercise[]; stats: BatchStats } {
  const exercises: Exercise[] = [];
  const rejections: Record<string, number> = {};
  let attempted = 0;

  for (let i = 0; exercises.length < n && attempted < maxAttempts; i++) {
    attempted++;
    const r = generate(`${baseSeed}:${i}`, config);
    if (r.ok) exercises.push(r.value);
    else rejections[r.reason as RejectReason] = (rejections[r.reason as RejectReason] ?? 0) + 1;
  }

  return { exercises, stats: { attempted, accepted: exercises.length, rejections } };
}
