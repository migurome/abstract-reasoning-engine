/**
 * Características del ADN para el arranque en frío (doc 08.4, fase D).
 *
 * El problema que resuelven: un ejercicio recién generado no tiene datos, así que
 * su dificultad sólo se puede PREDECIR. Hoy se predice con la fórmula estructural
 * del doc 08.3, que es una suma ponderada escrita a mano. La fase D propone
 * aprender esa predicción de los ítems ya calibrados, y para aprender algo hacen
 * falta variables de entrada. Esto son las variables de entrada.
 *
 * ── POR QUÉ ESTO VIVE EN EL MOTOR Y NO EN `psych` ───────────────────────────
 *
 * Porque extraer características es leer el programa, y el programa es del motor.
 * `psych` recibe un vector de números y no sabe —ni debe saber— de dónde salió;
 * esa frontera es la que permite que la psicometría se pruebe con datos
 * simulados, sin construir un solo ejercicio.
 *
 * ── DOS REGLAS QUE NO SE PUEDEN SALTAR ──────────────────────────────────────
 *
 * 1. **Nada que dependa de las respuestas.** Si una característica se calculara a
 *    partir de intentos, el modelo predeciría la dificultad usando la dificultad,
 *    daría un error de validación excelente y no serviría para nada en el único
 *    caso que importa: un ítem que nadie ha visto. La comprobación está en el
 *    tipo de entrada, que sólo admite lo que el generador produce.
 *
 * 2. **Determinista y estable.** El mismo ejercicio da siempre el mismo vector, y
 *    el orden de las columnas no cambia entre versiones sin cambiar también el
 *    nombre. Un modelo entrenado con las columnas en otro orden no falla: acierta
 *    menos, en silencio.
 *
 * La dificultad estructural entra COMO UNA CARACTERÍSTICA MÁS. Así el modelo no
 * parte de cero sino de la mejor conjetura actual, y lo que aprende es en qué se
 * equivoca esa conjetura — que es un problema mucho mejor planteado, y necesita
 * bastantes menos datos, que aprender la dificultad desde el principio.
 */

import { ITEM_CHANNELS, SCENE_CHANNELS } from '../core/channels.js';
import { slotCount } from '../core/scene.js';
import { allFamilies } from '../families/registry.js';
import type { FamilyId } from '../families/types.js';
import { allOperators } from '../rules/registry.js';
import type { RuleProgram } from '../rules/types.js';
import type { QualityReport } from './score.js';

/** Lo que el generador sabe de un ítem antes de que nadie lo responda. */
export interface FeatureInput {
  readonly familyId: FamilyId;
  readonly program: RuleProgram;
  readonly quality: QualityReport;
  readonly mdlMin: number;
  readonly mdlActiveMin: number;
  readonly mdlIntended: number;
  readonly mdlIntendedRules: number;
  readonly nCells: number;
  readonly nOptions: number;
}

const FAMILIES = allFamilies().map((f) => f.id);
const OPERATORS = allOperators().map((o) => o.id);
const CHANNELS = [...ITEM_CHANNELS, ...SCENE_CHANNELS];

/**
 * Nombres de las columnas, en el orden exacto en que salen.
 *
 * Se exporta porque un modelo tabular sin nombres de columna es opaco: la mitad
 * del valor de esta fase es poder decir QUÉ hace difícil un ejercicio, y eso
 * exige saber a qué corresponde cada coeficiente.
 */
export const FEATURE_NAMES: readonly string[] = [
  ...FAMILIES.map((f) => `familia:${f}`),
  'dificultad_estructural',
  'reglas_declaradas',
  'reglas_efectivas',
  'canales_con_variacion',
  'complejidad_visual',
  'distancia_media_distractores',
  'mdl_min',
  'mdl_activo_min',
  'mdl_intencion',
  'mdl_intencion_reglas',
  'mdl_holgura',
  'celdas',
  'opciones',
  'ejes_usados',
  'canal_biaxial',
  'es_ternario',
  // Tres columnas para la instrucción (O16). Hacen falta las tres porque la
  // indirección no se parece a nada más del vector: `es_marcador` la señala,
  // `ordenes_del_marcador` distingue dos órdenes de tres —que es lo que cambia su
  // coste— y `variedad_de_ordenes` cuenta cuántas órdenes DISTINTAS llegan a
  // aparecer en el tablero, que no es lo mismo y es lo que se lee.
  'es_marcador',
  'ordenes_del_marcador',
  'variedad_de_ordenes',
  'ranuras_del_layout',
  'elementos_por_celda',
  ...OPERATORS.map((o) => `op:${o}`),
  ...CHANNELS.map((c) => `canal:${c}`),
];

/**
 * Vector de características de un ítem. Longitud fija, siempre `FEATURE_NAMES`.
 */
export function featuresOf(x: FeatureInput): number[] {
  const bindings = x.program.bindings;
  const ternary = x.program.ternary;
  const marker = x.program.marker;
  const layout = x.program.seedScene.layout;

  const ejes = new Set(bindings.map((b) => b.axis));
  // Un canal gobernado en los dos ejes a la vez es lo que hace que una matriz sea
  // de verdad bidimensional (doc 03.3), y no dos series pegadas. Merece columna
  // propia porque ninguna otra lo captura: el recuento de reglas no distingue
  // «dos reglas en ejes distintos» de «dos reglas sobre el mismo canal».
  const porCanal = new Map<string, Set<string>>();
  for (const b of bindings) {
    const s = porCanal.get(String(b.channel)) ?? new Set<string>();
    s.add(b.axis);
    porCanal.set(String(b.channel), s);
  }
  const biaxial = [...porCanal.values()].some((s) => s.size > 1) ? 1 : 0;

  const elementos = ternary !== undefined && ternary.freeCells.length > 0
    ? ternary.freeCells.reduce((s, c) => s + c.items.length, 0) / ternary.freeCells.length
    : x.program.seedScene.items.length;

  const opCount = new Map<string, number>();
  for (const b of bindings) opCount.set(b.op, (opCount.get(b.op) ?? 0) + 1);
  const chCount = new Map<string, number>();
  for (const b of bindings) {
    const c = String(b.channel);
    chCount.set(c, (chCount.get(c) ?? 0) + 1);
  }

  return [
    ...FAMILIES.map((f) => (f === x.familyId ? 1 : 0)),
    x.quality.difficulty,
    bindings.length,
    x.quality.effectiveRules,
    x.quality.varyingChannels,
    x.quality.visualComplexity,
    x.quality.meanDistractorDistance,
    x.mdlMin,
    x.mdlActiveMin,
    x.mdlIntended,
    x.mdlIntendedRules,
    // Holgura: cuánto más barata es la lectura del generador que la mejor rival.
    // Es la magnitud que decide si un ítem se resuelve «de un vistazo» o hay que
    // descartar lecturas, y no es ninguno de los dos MDL por separado.
    x.mdlIntended - x.mdlMin,
    x.nCells,
    x.nOptions,
    ejes.size,
    biaxial,
    ternary === undefined ? 0 : 1,
    marker === undefined ? 0 : 1,
    marker === undefined ? 0 : marker.states.length,
    marker === undefined ? 0 : new Set(marker.signals).size,
    slotCount(layout),
    elementos,
    ...OPERATORS.map((o) => opCount.get(o) ?? 0),
    ...CHANNELS.map((c) => chCount.get(c) ?? 0),
  ];
}
