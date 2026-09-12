/**
 * Test de singleton: anti-pistas superficiales (doc 07.5).
 *
 * EL FALLO MÁS COMÚN Y MENOS VIGILADO de la generación automática de ítems.
 * Si la clave es la única opción con, digamos, tres elementos, un candidato
 * entrenado la marca sin razonar: el ejercicio mide astucia de examen, no
 * razonamiento abstracto.
 *
 * Es barato, determinista y puramente estadístico: la mejor relación entre
 * calidad ganada y esfuerzo de implementación de todo el sistema.
 */

import { GLYPH_ALPHABET, SIZE } from '../core/lattices.js';
import type { Scene } from '../core/scene.js';
import { sceneCount, occupiedSlotsCount } from './metrics.js';

/** Rasgos observables de un vistazo, sin razonar sobre la lógica. */
const SURFACE_FEATURES: readonly { name: string; of: (s: Scene) => string }[] = [
  { name: 'nº de elementos', of: (s) => String(sceneCount(s)) },
  { name: 'forma dominante', of: (s) => dominant(s.items.map((i) => i.glyph.kind)) },
  { name: 'tono dominante', of: (s) => dominant(s.items.map((i) => String(i.attrs.tone))) },
  { name: 'relleno dominante', of: (s) => dominant(s.items.map((i) => String(i.attrs.fill))) },
  { name: 'tamaño máximo', of: (s) => String(Math.max(0, ...s.items.map((i) => i.attrs.size))) },
  { name: 'slots ocupados', of: (s) => String(occupiedSlotsCount(s)) },
  { name: 'variedad de formas', of: (s) => String(new Set(s.items.map((i) => i.glyph.kind)).size) },
  { name: 'tinta total', of: (s) => String(inkBucket(s)) },
];

function dominant(xs: readonly string[]): string {
  if (xs.length === 0) return '-';
  const counts = new Map<string, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '-';
}

/** Tinta aproximada, discretizada: el "peso visual" que se percibe de un vistazo. */
function inkBucket(s: Scene): number {
  let ink = 0;
  for (const it of s.items) {
    const r = SIZE[it.attrs.size] ?? 0.3;
    ink += r * r * (it.attrs.fill > 0 ? 1 : 0.35);
  }
  return Math.round(ink * 8);
}

export interface AnticueReport {
  /** Rasgos en los que la CLAVE es la única opción con ese valor. */
  readonly keySingletons: readonly string[];
  /** Distractores que destacan por un rasgo (descartables de un vistazo). */
  readonly distractorSingletons: readonly { index: number; feature: string }[];
  /**
   * Restricción DURA para la selección de distractores (doc 07.5).
   *
   * Que la clave destaque en cualquier rasgo superficial es descalificatorio: se
   * acertaría sin razonar. Que destaque UN distractor es tolerable; que destaquen
   * varios reduce las opciones efectivas y sube la probabilidad de acierto al azar.
   *
   * Convive a propósito con las penalizaciones graduadas de `quality/score.ts`, y
   * no son redundantes: esto decide si una COMBINACIÓN de opciones es admisible
   * mientras se busca, aquello puntúa el ítem ya construido.
   */
  readonly ok: boolean;
}

/**
 * Rasgos que dejan de ser SUPERFICIALES cuando la lógica del ejercicio los gobierna.
 *
 * El test de singleton pregunta si se puede marcar la clave sin razonar. Eso exige
 * que el rasgo sea ajeno a la lógica: si la clave es la única con tres elementos y
 * la regla habla de tamaños, quien cuente acierta sin entender nada. Pero si la
 * regla ES «la tercera casilla tiene tantos elementos como las dos primeras
 * juntas», entonces contar NO es una pista superficial: es resolver el ejercicio.
 *
 * Sin esta distinción, una familia aritmética resultaba imposible de generar —todas
 * sus opciones difieren precisamente en el número de elementos, así que las cinco
 * son singletons y la clave también— y el rechazo `SINGLETON_KEY` se llevaba el
 * 18 % de los intentos acusando a la lógica de ser una pista.
 *
 * Sólo se declaran los rasgos que la aritmética del conteo determina por completo.
 * Los conjuntistas NO entran: gobiernan qué posiciones se ocupan, y el número de
 * elementos es una consecuencia, así que ahí contar sigue siendo un atajo y conviene
 * que los distractores lo cierren.
 */
const COUNT_FEATURES: readonly string[] = ['nº de elementos', 'slots ocupados', 'tinta total'];

/**
 * Rasgo superficial que cada canal DETERMINA, cuando una lógica lo gobierna.
 *
 * Mismo razonamiento que `COUNT_FEATURES` y misma necesidad, descubierta igual: al
 * añadir las instrucciones (O16), sus distractores desplazan el canal que la orden
 * gobierna, así que las cinco opciones difieren justo en él y las cinco —clave
 * incluida— salen singletons. `SINGLETON_KEY` se llevaba el 40 % de los intentos
 * acusando a la lógica de ser una pista, que es literalmente el fallo que este
 * mecanismo existe para no cometer.
 *
 * `rot` no aparece: ningún rasgo superficial de la lista depende de la orientación,
 * así que una orden sobre el giro no gobierna ninguno y no hay nada que eximir.
 */
const CHANNEL_FEATURES: Readonly<Record<string, readonly string[]>> = {
  tone: ['tono dominante'],
  fill: ['relleno dominante', 'tinta total'],
  size: ['tamaño máximo', 'tinta total'],
  glyph: ['forma dominante', 'variedad de formas'],
  slot: ['slots ocupados'],
};

export function governedFeatures(program: {
  ternary?: { op: string };
  marker?: { target: string };
  bindings: readonly { channel: unknown }[];
}): ReadonlySet<string> {
  const out = new Set<string>();
  const arithmetic = program.ternary !== undefined && program.ternary.op.startsWith('COMBINE_');
  const countRule = program.bindings.some((b) => b.channel === 'count');
  if (arithmetic || countRule) for (const f of COUNT_FEATURES) out.add(f);

  // Una instrucción determina POR COMPLETO el canal que gobierna: leerlo no es un
  // atajo, es resolver el ejercicio. Sólo se exime el canal gobernado; los demás
  // rasgos siguen vigilados, que es lo que impide que esto se convierta en una
  // puerta abierta.
  if (program.marker !== undefined) {
    for (const f of CHANNEL_FEATURES[program.marker.target] ?? []) out.add(f);
  }
  return out;
}

export function checkAnticues(
  options: readonly Scene[], keyIndex: number, governed: ReadonlySet<string> = new Set(),
): AnticueReport {
  const keySingletons: string[] = [];
  const distractorSingletons: { index: number; feature: string }[] = [];

  for (const feat of SURFACE_FEATURES) {
    if (governed.has(feat.name)) continue;
    const values = options.map(feat.of);
    const counts = new Map<string, number>();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);

    for (let i = 0; i < values.length; i++) {
      if (counts.get(values[i] as string) !== 1) continue;
      if (i === keyIndex) keySingletons.push(feat.name);
      else distractorSingletons.push({ index: i, feature: feat.name });
    }
  }

  return {
    keySingletons,
    distractorSingletons,
    ok: keySingletons.length === 0 && distractorSingletons.length <= 2,
  };
}
