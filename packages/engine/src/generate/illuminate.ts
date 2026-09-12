/**
 * Búsqueda por ILUMINACIÓN (MAP-Elites) — doc 05.5, doc 10.
 *
 * El muestreo con rechazo responde a «dame un ejercicio válido». Esa pregunta tiene
 * un defecto que sólo se ve al medir el banco entero: la distribución de lo que
 * sale es la que el muestreador produzca, y resultó estar muy concentrada — una
 * sola combinación de reglas cubría el 30 % de los ejercicios de matriz.
 *
 * La iluminación responde a otra pregunta: «dame el MEJOR ejercicio de cada TIPO».
 * Se define un espacio de descriptores, se trocea en celdas, y se guarda el mejor
 * ejemplar hallado para cada una. No optimiza un máximo: optimiza la COBERTURA, que
 * es exactamente el problema que el banco tenía.
 *
 * El mecanismo es deliberadamente simple, y esa simpleza es el argumento:
 *
 *   1. Se siembra el archivo con muestreo normal.
 *   2. Se elige un ejemplar del archivo y se MUTA su programa (`mutate.ts`).
 *   3. Se valida como cualquier otro ejercicio, con las mismas puertas.
 *   4. Se coloca en su celda si está vacía o si mejora al inquilino.
 *
 * No hay red neuronal, ni entrenamiento, ni nada que aprender de datos: es búsqueda
 * local guiada por un mapa. El doc 10 lo recomendó por eso — el problema no era de
 * predicción sino de exploración, y para explorar no hace falta un modelo.
 *
 * Descriptores (el «mapa»). Deben ser propiedades del EJERCICIO VIVIDO, no del
 * genoma, o el archivo cubriría variantes sintácticas que se resuelven igual:
 *
 *   · dificultad medida            1..10
 *   · lógicas efectivas            1..4+
 *   · combinación de reglas        la firma, como tercera dimensión implícita
 *
 * La firma entra como dimensión porque es la que el riesgo R9 mide, y dejarla fuera
 * habría dado un archivo con cobertura perfecta de dificultad y la misma monotonía
 * de siempre.
 */

import type { Rng } from '../core/rng.js';
import { makeRng } from '../core/rng.js';
import { getFamily } from '../families/registry.js';
import type { FamilyId } from '../families/types.js';
import type { RuleProgram } from '../rules/types.js';
import { generate, generateFrom, type Exercise, type GenConfig } from './generator.js';
import { mutate, type MutationKind } from './mutate.js';

/** Coordenada de una celda del mapa. */
export interface Descriptor {
  readonly difficulty: number;
  readonly rules: number;
  readonly signature: string;
}

export function describe(e: Exercise): Descriptor {
  // La firma tiene que distinguir un programa de otro, y cada clase de programa la
  // lleva en un sitio distinto. Una clase sin rama propia cae en el caso serial,
  // donde `bindings` está vacío, y TODOS sus ejercicios comparten la firma `''`:
  // acaban en la misma celda del mapa y el archivo deja de verlos como tipos
  // distintos. Ha pasado dos veces en la misma fase —con las instrucciones y con
  // el intruso—, así que el `switch` completo no es celo: es que este sitio es
  // fácil de olvidar y el síntoma es silencioso.
  //
  // La primera la cazó I52 (la iluminación entregaba 26 tipos donde el muestreo
  // entregaba 27) y la segunda el informe del demo, que decía «1 combinación
  // distinta» para una familia con siete criterios.
  const m = e.program.marker;
  const inv = e.program.invariant;
  const signature = e.program.ternary !== undefined
    ? `${e.program.ternary.op}`
    : m !== undefined
    ? `MARKER:${m.signal}>${m.target}x${m.states.length}`
    : inv !== undefined
    ? `INVARIANT:${inv.feature}`
    : e.program.bindings.map((b) => `${b.op}:${String(b.channel)}`).sort().join('+');

  return {
    difficulty: e.quality.difficulty,
    rules: Math.min(4, Math.max(1, e.quality.effectiveRules)),
    signature,
  };
}

function cellKey(d: Descriptor): string {
  return `${d.difficulty}|${d.rules}|${d.signature}`;
}

/**
 * Calidad de un ejemplar dentro de su celda.
 *
 * Es la puntuación de calidad, con un desempate a favor del que tiene la clave
 * menos destacada. Dos ejercicios de la misma celda son igual de difíciles y usan
 * la misma lógica: lo que los diferencia es lo limpios que son.
 */
function fitness(e: Exercise): number {
  return e.quality.quality - e.quality.ambiguity * 0.5;
}

export interface ArchiveEntry {
  readonly exercise: Exercise;
  readonly fitness: number;
  /** De qué mutación salió. `null` si vino del muestreo inicial. */
  readonly origin: MutationKind | null;
}

/**
 * PROFUNDIDAD del archivo: cuántos ejemplares se conservan por celda.
 *
 * MAP-Elites clásico guarda uno, porque su objetivo es iluminar el espacio y no
 * producir inventario. Aquí el archivo ES el banco, y con uno por celda las
 * familias de espacio pequeño se quedaban sin material: `countgrid`, con dos
 * operadores y una banda de dificultad de dos niveles, daba cuatro ejercicios en
 * total.
 *
 * Con profundidad se conservan los `depth` mejores de cada celda, distintos entre
 * sí por contenido. La garantía de cobertura no cambia —sigue habiendo al menos uno
 * por celda alcanzada— y el volumen deja de depender del tamaño del mapa.
 */
const DEFAULT_DEPTH = 3;

export interface IlluminationStats {
  readonly evaluated: number;
  readonly accepted: number;
  /** Celdas del mapa ocupadas: la medida que este algoritmo optimiza. */
  readonly cells: number;
  readonly fromSampling: number;
  readonly fromMutation: number;
  /**
   * En qué evaluación se OCUPÓ POR PRIMERA VEZ cada celda.
   *
   * Es la curva de descubrimiento, y sin ella el diagnóstico de la fase 14 no
   * puede decir nada: una celda vacía puede estarlo porque el catálogo de reglas
   * no sabe llegar ahí —que es información valiosa— o porque el presupuesto se
   * acabó antes de intentarlo —que no dice nada de nada—. La diferencia se ve en
   * si la búsqueda seguía encontrando celdas nuevas al terminar o ya no.
   */
  readonly firstSeen: ReadonlyMap<string, number>;
  /** Cuántas veces cada mutación colocó o mejoró un ejemplar. */
  readonly wins: Record<string, number>;
}

export interface IlluminationResult {
  /** Celda -> ejemplares conservados, del mejor al peor. */
  readonly archive: ReadonlyMap<string, readonly ArchiveEntry[]>;
  readonly stats: IlluminationStats;
}

/**
 * Ilumina el espacio de ejercicios de una familia.
 *
 * `budget` cuenta EVALUACIONES, no ejercicios aceptados, para que la comparación
 * con el muestreo con rechazo sea justa: las dos vías pagan lo mismo por intentarlo.
 */
export function illuminate(
  baseSeed: string, budget: number, config: GenConfig,
  opts: { seedFraction?: number; depth?: number } = {},
): IlluminationResult {
  const family = getFamily(config.family);
  const cells = new Map<string, ArchiveEntry[]>();
  const wins: Record<string, number> = {};
  const depth = Math.max(1, opts.depth ?? DEFAULT_DEPTH);

  // Una parte del presupuesto se gasta sembrando por muestreo. Sin semilla no hay
  // de dónde mutar; con demasiada, esto degenera en muestreo con rechazo.
  const seedFraction = opts.seedFraction ?? 0.3;
  const seedBudget = Math.max(1, Math.floor(budget * seedFraction));

  let evaluated = 0;
  let accepted = 0;
  let fromSampling = 0;
  let fromMutation = 0;
  const firstSeen = new Map<string, number>();

  const place = (e: Exercise, origin: MutationKind | null): boolean => {
    const key = cellKey(describe(e));
    if (!firstSeen.has(key)) firstSeen.set(key, evaluated);
    const f = fitness(e);
    const occupants = cells.get(key) ?? [];

    // El mismo ejercicio por dos caminos distintos no ocupa dos plazas.
    if (occupants.some((o) => o.exercise.contentHash === e.contentHash)) return false;

    if (occupants.length >= depth) {
      const worst = occupants[occupants.length - 1] as ArchiveEntry;
      if (worst.fitness >= f) return false;
      occupants.pop();
    }

    occupants.push({ exercise: e, fitness: f, origin });
    occupants.sort((a, b) => b.fitness - a.fitness);
    cells.set(key, occupants);
    return true;
  };

  // ── 1 · Siembra ───────────────────────────────────────────────────────────
  // Se recorre la dificultad objetivo en abanico: el muestreador la usa para
  // elegir cuántas lógicas pone, así que sembrar todo al mismo nivel daría un
  // archivo que sólo sabe empezar por un sitio.
  for (let i = 0; i < seedBudget; i++) {
    const target = (i % 10) + 1;
    const r = generate(`${baseSeed}:seed:${i}`, { ...config, targetDifficulty: target });
    evaluated += 1;
    if (!r.ok) continue;
    accepted += 1;
    fromSampling += 1;
    place(r.value, null);
  }

  if (cells.size === 0) {
    return {
      archive: cells,
      stats: { evaluated, accepted, cells: 0, fromSampling, fromMutation, firstSeen, wins },
    };
  }

  // ── 2 · Iluminación ───────────────────────────────────────────────────────
  const rng: Rng = makeRng(`${baseSeed}|illuminate|${config.family}`);

  /**
   * Tope de SORTEOS, aparte del de evaluaciones.
   *
   * Una mutación no aplicable no cuesta evaluación —ver abajo, y es lo correcto—
   * pero sin un tope eso es un bucle que no termina si NINGUNA mutación es
   * aplicable. Dejó de ser hipotético al añadir la familia del intruso: su
   * programa no tiene `bindings` que perturbar, `mutate` devolvía `null` siempre
   * y `ensureBank` se colgaba al arrancar. El fallo llevaba latente desde la fase
   * 10 y hacía falta exactamente eso para despertarlo: una familia cuyo genoma no
   * supiera mutar.
   *
   * El tope no sustituye a implementar la mutación que falte —eso se hizo—; es la
   * red que evita que el siguiente descuido del mismo tipo cuelgue la aplicación
   * en vez de dar un archivo pequeño.
   */
  const maxDraws = budget * 20;

  for (let i = 0; evaluated < budget && i < maxDraws; i++) {
    // Se elige primero una CELDA y luego un ejemplar suyo: así las celdas con
    // pocos ocupantes —las raras, las que interesa desarrollar— reciben tanta
    // atención como las abarrotadas.
    const keys = [...cells.keys()];
    const occupants = cells.get(keys[rng.int(keys.length)] as string) as ArchiveEntry[];
    const parent = occupants[rng.int(occupants.length)] as ArchiveEntry;

    // Una mutación no aplicable —un `axis` en una familia de un solo eje, un
    // `values` sobre un operador sin lista— no cuesta una evaluación: cuesta un
    // sorteo. Cobrársela falseaba la comparación con el muestreo con rechazo,
    // porque hacía pagar por algo que nunca llegó al validador.
    let m = mutate(parent.exercise.program as RuleProgram, rng, family);
    for (let t = 0; t < 8 && m === null; t++) {
      m = mutate(parent.exercise.program as RuleProgram, rng, family);
    }
    if (m === null) continue;

    const seed = `${baseSeed}:mut:${i}`;
    const r = generateFrom(m.program, config, seed);
    evaluated += 1;
    if (!r.ok) continue;

    accepted += 1;
    if (place(r.value, m.kind)) {
      fromMutation += 1;
      wins[m.kind] = (wins[m.kind] ?? 0) + 1;
    }
  }

  return {
    archive: cells,
    stats: { evaluated, accepted, cells: cells.size, fromSampling, fromMutation, firstSeen, wins },
  };
}

/**
 * Los ejercicios del archivo, EN ORDEN DE ABANICO: primero el mejor de cada celda,
 * después el segundo de cada celda, y así.
 *
 * El orden importa tanto como el contenido, porque quien consume el archivo suele
 * quedarse con los primeros N. Ordenarlo por calidad —que es lo que parecía
 * sensato— concentraba esos N en unas pocas celdas y tiraba por tierra la cobertura
 * que el algoritmo acababa de conseguir: `series` pasaba de 13 combinaciones
 * distintas a 7, y su banda de dificultad de 1-10 a 4-7. El archivo estaba bien; lo
 * que estaba mal era la forma de vaciarlo.
 *
 * Dentro de cada ronda se alternan las dificultades, para que un corte temprano no
 * deje el banco sin ejercicios fáciles ni difíciles. Y **alternar es repartir de uno
 * en uno, no ordenar**: la primera versión ordenaba la ronda por lo extremo de su
 * dificultad, lo que entrega BLOQUES enteros —todos los de nivel 1, después todos
 * los de nivel 10, después los de nivel 2…— y un corte a quince se los come casi
 * todos antes de llegar al medio. Medido sobre el banco sembrado: `grid3x3` guardaba
 * uno de dificultad 3, seis de 9 y ocho de 10, y **nada entre 4 y 8**, mientras su
 * archivo tenía veintitrés ejemplares de nivel 5. Es el mismo fallo del párrafo
 * anterior cometido en el otro eje: el archivo estaba bien y el vaciado lo tiraba.
 */

/** Orden de «los extremos primero»: 1, 10, 2, 9, 3, 8, 4, 7, 5, 6. */
function extremeness(d: number): number {
  return Math.min(d, 11 - d) * 2 + (d > 5 ? 1 : 0);
}
export function archiveExercises(r: IlluminationResult): Exercise[] {
  const cells = [...r.archive.values()];
  const maxDepth = Math.max(0, ...cells.map((c) => c.length));
  const out: Exercise[] = [];

  for (let rank = 0; rank < maxDepth; rank++) {
    const round = cells.map((c) => c[rank]).filter((e): e is ArchiveEntry => e !== undefined);

    // Un cubo por nivel de dificultad, cada uno con los suyos de mejor a peor.
    const buckets = new Map<number, ArchiveEntry[]>();
    for (const e of round) {
      const d = e.exercise.quality.difficulty;
      const b = buckets.get(d) ?? [];
      b.push(e);
      buckets.set(d, b);
    }
    const levels = [...buckets.keys()].sort((a, b) => extremeness(a) - extremeness(b));
    for (const lv of levels) {
      (buckets.get(lv) as ArchiveEntry[]).sort((a, b) => b.fitness - a.fitness);
    }

    // Y ahora la vuelta de reparto: uno de cada nivel antes de repetir nivel. Así
    // los primeros N tocan tantos niveles distintos como haya, que es la garantía
    // que el banco necesita para poder seleccionar por habilidad.
    const deepest = Math.max(0, ...[...buckets.values()].map((b) => b.length));
    for (let k = 0; k < deepest; k++) {
      for (const lv of levels) {
        const e = (buckets.get(lv) as ArchiveEntry[])[k];
        if (e !== undefined) out.push(e.exercise);
      }
    }
  }
  return out;
}

export type { FamilyId };
