/**
 * Interfaz de los operadores de regla (doc 03.2).
 *
 * REGLA CONCRETA = OPERADOR x CANAL x SELECTOR x EJE x PARÁMETROS
 *
 * El operador es lo único que se implementa en código. 8 operadores x ~10 canales
 * x ~4 selectores generan cientos de reglas concretas, y el solver sólo necesita
 * entender 8 formas.
 */

import type { Locale, LocalizedText } from '../core/i18n.js';
import type { Channel, ItemChannel } from '../core/channels.js';
import type { TernaryOperatorId } from './ternary.js';
import type { MarkerBinding } from './marker.js';
import type { Layout, Scene } from '../core/scene.js';
import type { Result } from '../core/result.js';
import type { Rng } from '../core/rng.js';

export type Axis = 'seq' | 'row' | 'col' | 'diag';

export type Selector =
  | { readonly kind: 'all' }
  | { readonly kind: 'glyph'; readonly glyph: string }
  | { readonly kind: 'slot'; readonly slot: number }
  | { readonly kind: 'index'; readonly i: number };

export const SELECTOR_COST: Record<Selector['kind'], number> = {
  all: 0, glyph: 1, slot: 2, index: 2,
};

export const AXIS_COST: Record<Axis, number> = { seq: 0, row: 0, col: 1, diag: 2 };

/**
 * Parámetros de una regla. Se admite `undefined` como valor porque TypeScript
 * infiere propiedades opcionales al unir literales de objeto con formas distintas
 * ({delta} y {values}); prohibirlo obligaría a anotar cada literal de parámetros
 * en todo el código, sin ganar ninguna garantía real: los accesores (`num`, `list`)
 * ya validan el tipo en tiempo de ejecución.
 */
export type Params = Readonly<Record<string, number | readonly number[] | string | undefined>>;

/**
 * Operadores del MVP. REFLECT (O11) y GRID_SHIFT 2D quedan para la fase 2:
 * en una serie, una simetría se manifiesta como ALTERNATE sobre `slot` o sobre
 * `flip`, que ya está cubierto, de modo que el MVP no pierde expresividad real.
 */
export type OperatorId =
  | 'CONST' | 'PROGRESSION' | 'ACCEL_PROG' | 'ALTERNATE' | 'CYCLE' | 'COUNT_DELTA'
  | 'DISTRIBUTE';

/** Una regla instanciada dentro de un programa. */
export interface Binding {
  readonly op: OperatorId;
  readonly channel: Channel;
  readonly selector: Selector;
  readonly axis: Axis;
  readonly params: Params;
}

/**
 * Una relación conjuntista instanciada (doc 03.4).
 *
 * Va en un campo aparte y no en `bindings` porque no es una regla del mismo tipo:
 * no se aplica a lo largo del carril sino que RELACIONA sus tres celdas. Mezclarla
 * con los bindings obligaría a que todo el código que recorre `bindings` supiera
 * distinguir dos semánticas, que es justo lo que se quiere evitar.
 */
export interface TernaryBinding {
  readonly op: TernaryOperatorId;
  readonly axis: Axis;
  /**
   * Las celdas LIBRES de cada carril, en orden: `[A₀,B₀, A₁,B₁, A₂,B₂]`.
   *
   * Viven en el ADN y no se derivan de la semilla porque en un ejercicio
   * conjuntista **no hay** semilla que propagar: dos de cada tres celdas son
   * datos de entrada y sólo la tercera es consecuencia. Guardarlas aquí mantiene
   * la propiedad que sostiene todo el sistema — el ADN reproduce el ejercicio
   * entero (principio P4) — sin inventar una semilla ficticia.
   */
  readonly freeCells: readonly Scene[];
}

/**
 * El ADN de un ejercicio.
 *
 * Un programa es SERIAL (bindings), CONJUNTISTA (ternary) o de INSTRUCCIÓN
 * (marker), nunca dos a la vez. No es una limitación de implementación sino de
 * legibilidad del ejercicio: si la presencia de los elementos sigue un XOR y además
 * su tono progresa, hay dos lógicas de naturaleza distinta compitiendo por la
 * atención, y el ítem deja de medir razonamiento para medir resistencia al ruido.
 */
export interface RuleProgram {
  readonly seedScene: Scene;
  readonly bindings: readonly Binding[];
  readonly ternary?: TernaryBinding;
  /**
   * Una INSTRUCCIÓN: un símbolo de la casilla dice qué le pasa al resto (O16).
   *
   * Tercera y última clase de programa, excluyente con las otras dos por el mismo
   * motivo de legibilidad: si además de obedecer al marcador la figura siguiera una
   * progresión propia, habría dos lógicas de naturaleza distinta compitiendo por la
   * atención y el ítem mediría resistencia al ruido.
   */
  readonly marker?: MarkerBinding;
  /**
   * Un INVARIANTE que cuatro celdas cumplen y una viola (doc 04, F5).
   *
   * La única clase de programa donde no hay nada tapado: la respuesta es una de
   * las celdas a la vista. Por eso guarda las celdas enteras, como las libres de
   * un ternario — no hay semilla que propagar ni transición que aplicar, sólo un
   * conjunto y un rasgo que lo parte en cuatro y uno.
   */
  readonly invariant?: InvariantBinding;
}

/** El invariante instanciado: el rasgo criterial, las celdas y cuál sobra. */
export interface InvariantBinding {
  /** Identificador del rasgo de `CELL_FEATURES` que separa al intruso. */
  readonly feature: string;
  /** Las cinco celdas, en orden de construcción. El barajado viene después. */
  readonly cells: readonly Scene[];
  readonly oddIndex: number;
}

/** Qué clase de programa es éste. Las cuatro son excluyentes. */
export function programKindOf(p: RuleProgram): 'serial' | 'ternary' | 'marker' | 'invariant' {
  if (p.ternary !== undefined) return 'ternary';
  if (p.marker !== undefined) return 'marker';
  if (p.invariant !== undefined) return 'invariant';
  return 'serial';
}

/**
 * FIRMA del programa: qué combinación de lógicas usa, en una cadena.
 *
 * ── POR QUÉ ESTÁ AQUÍ Y NO EN CADA SITIO QUE LA NECESITA ────────────────────
 *
 * Porque la escribieron dos veces y las dos se quedaron cortas. La misma pregunta
 * —«¿qué clase de lógica es ésta?»— la contestaban el descriptor del archivo
 * (`illuminate.describe`) y el almacenamiento (`rule_signature`), cada uno con su
 * `switch`, y ninguno de los dos conocía las clases que añadió la fase 13. El
 * síntoma es silencioso: se cae en el caso serial, `bindings` está vacío, y la
 * firma sale como la cadena VACÍA.
 *
 * En el archivo eso metía todos los ítems de una clase en la misma celda del mapa.
 * En el almacenamiento fue peor, porque `rule_signature` alimenta el tope de
 * sobreexposición (riesgo R9): como todos los ítems de intruso compartían la firma
 * vacía, el tope los trataba como UN solo tipo y el banco guardaba **4 de los 15**
 * que le tocaban. Una familia entera servida al 27 %, sin que nada fallase.
 *
 * `layout` es opcional porque los dos llamantes quieren cosas distintas y las dos
 * son legítimas: el mapa del archivo agrupa por lógica, y el almacenamiento
 * distingue además la disposición.
 *
 * Que la disposición cuente para una relación conjuntista no es un adorno, y viene
 * de una medición anterior: la firma tiene que capturar «qué hace que este
 * ejercicio se parezca a aquél», y con sólo cuatro operadores conjuntistas —dos en
 * el tramo alto— daba 2 valores distintos en 75 ejercicios, así que el tope de
 * sobreexposición medía algo que no era el problema. Lo que de verdad distingue dos
 * ítems conjuntistas es la forma de la rejilla: un XOR sobre cuatro posiciones y
 * otro sobre nueve no se parecen en nada al resolverlos. Incluirla subió el
 * recuento a trece combinaciones reales.
 */
export function programSignature(p: RuleProgram, layout?: Layout): string {
  if (p.ternary !== undefined) {
    if (layout === undefined) return p.ternary.op;
    const shape = layout.kind === 'grid' ? `${layout.rows}x${layout.cols}`
      : layout.kind === 'row' ? `fila${layout.n}`
      : layout.kind;
    return `${p.ternary.op}@${shape}`;
  }
  if (p.marker !== undefined) {
    const m = p.marker;
    return `MARKER:${m.signal}>${m.target}x${m.states.length}`;
  }
  if (p.invariant !== undefined) return `INVARIANT:${p.invariant.feature}`;
  return p.bindings.map((b) => `${b.op}:${String(b.channel)}`).sort().join('+');
}

/**
 * Cuántas lógicas EFECTIVAS declara el programa.
 *
 * Las tres clases que no son serial tienen una sola lógica y cero `bindings`, así
 * que contar `bindings.length` las dejaba a cero — y con ella la ficha de revisión
 * mostraba un ADN en blanco y el banco guardaba `n_rules = 0`.
 */
export function programRuleCount(p: RuleProgram): number {
  return programKindOf(p) === 'serial' ? p.bindings.length : 1;
}

export interface Ctx {
  readonly layout: Layout;
  /** Celdas ya construidas del eje actual. La nueva celda será la `history.length`. */
  readonly history: readonly Scene[];
}

/** Mutación de parámetros para generar un distractor (doc 07.2). */
export interface Perturbation {
  readonly params: Params;
  readonly label: ErrorLabel;
}

export type ErrorLabel =
  | 'RULE_OMITTED' | 'RULE_INVERTED' | 'RULE_MAGNITUDE' | 'PHASE_OFF_BY_ONE'
  | 'LAST_CELL_REPEATED' | 'CHANNEL_SWAPPED' | 'WRONG_SELECTOR' | 'WRONG_AXIS'
  | 'ACCEL_AS_LINEAR' | 'CELL_COPIED' | 'LOCAL_PERTURBATION'
  // conjuntistas
  | 'SET_WRONG_OP' | 'SET_OPERANDS_SWAPPED';

/** Explicación estructurada de una regla, para la derivación (doc 06.4). */
export interface Derivation {
  readonly op: OperatorId;
  readonly channel: Channel;
  readonly text: string;
}

export interface RuleOperator {
  readonly id: OperatorId;
  readonly category: 'const' | 'arith' | 'geom' | 'attr' | 'struct';
  readonly baseCost: number;
  /** `struct` altera el conjunto de elementos; `attr` sólo sus atributos. */
  readonly kind: 'attr' | 'struct';
  /** Canales admitidos. `'*'` = cualquier canal de ítem. */
  readonly channels: readonly Channel[] | '*';

  /**
   * ¿Necesita esta hipótesis MÁS DE UN CARRIL para poder ser falsa?
   *
   * Hay operadores cuyos parámetros se leen de la propia serie que explican, y
   * entonces sobre un solo carril no afirman nada. `DISTRIBUTE` toma el conjunto de
   * valores del carril que está mirando, así que «estos k valores aparecen una vez
   * cada uno» se cumple SIEMPRE en un carril de k valores distintos, diga lo que
   * diga la casilla que falta. Peor aún para la puerta de unicidad: el solver
   * infiere los parámetros del tablero CON LA OPCIÓN YA PUESTA, así que la
   * hipótesis se ajusta a la respuesta que tendría que juzgar.
   *
   * Lo que la vuelve falsable es otro CARRIL, no otra traza: un carril distinto no
   * contiene la incógnita, así que puede desmentir el conjunto de valores. Dos
   * elementos de la misma fila no sirven —el muestreador les da la misma
   * orientación inicial y sus series son copias— y ahí estaba la trampa: contar
   * series parecía equivalente y no lo es. Eso es exactamente un cuadrado latino:
   * una afirmación sobre varias filas a la vez.
   *
   * Sin esta marca, el solver defendía opciones falsas a coste 15 frente a 12 de la
   * clave: dentro del margen de `series` por un bit, y dentro del de
   * `missing_middle` —un carril más corto abarata la lectura— en el 16 % de los
   * intentos. El defecto llevaba ahí desde el principio; lo que hizo la familia
   * nueva fue sacarlo del margen.
   *
   * Lo declara el operador y no lo comprueba el solver mirando nombres, por la
   * misma razón de siempre: añadir un operador no debe obligar a tocar el núcleo.
   */
  readonly needsSeveralLanes?: boolean;

  /**
   * ADELANTE, sólo para operadores estructurales (los que cambian el CONJUNTO de
   * elementos). Los operadores de atributo no lo implementan: su aplicación es
   * genérica y vive en `rules/apply.ts`, derivada de `predict`. Así la aritmética
   * de cada operador se escribe UNA vez y se reutiliza para generar, para validar
   * y para inferir, lo que hace imposible que esas tres vías diverjan.
   */
  applyStruct?(ctx: Ctx, binding: Binding): Result<Scene>;

  /**
   * ATRÁS. Dada una serie de valores observada para UN elemento seguido a lo largo
   * del eje, propone los parámetros compatibles. Devolver [] significa
   * "este operador no explica esta serie".
   *
   * Es lo que convierte la búsqueda de hipótesis en enumeración dirigida por los
   * datos en vez de fuerza bruta (doc 03.2, mitigación del riesgo R2).
   */
  inferSeries(values: readonly (number | null)[], size: number): readonly Params[];

  /** ¿Explican estos parámetros TODA la serie? Implementación independiente de `apply`. */
  holdsSeries(values: readonly (number | null)[], params: Params, size: number): boolean;

  /** Siguiente valor predicho de la serie, exigiendo que la serie sea coherente. */
  predict(values: readonly (number | null)[], params: Params, size: number): number | null;

  /**
   * Aplicación CIEGA de la regla al último valor, sin exigir que el pasado la
   * cumpla. Es lo que hace una persona que ha leído mal la lógica: coge la última
   * casilla y le aplica la regla que cree haber visto.
   *
   * `predict` y `step` coinciden cuando la serie es coherente; se separan sólo
   * cuando no lo es, que es exactamente el caso de un distractor. Sin esta
   * distinción, generar un distractor por inversión de sentido sería imposible:
   * la guarda de coherencia de `predict` lo rechazaría por no explicar el pasado.
   */
  step(lastValue: number, index: number, params: Params, size: number): number | null;

  perturb(params: Params, rng: Rng, size: number): readonly Perturbation[];

  cost(params: Params): number;

  describe(params: Params, channel: Channel, selector: Selector): LocalizedText;
}

// ─── Selectores ─────────────────────────────────────────────────────────────

/** Índices de los ítems de `scene` que selecciona `sel`. */
export function resolveSelector(scene: Scene, sel: Selector): readonly number[] {
  switch (sel.kind) {
    case 'all':
      return scene.items.map((_, i) => i);
    case 'glyph':
      return scene.items.flatMap((it, i) => (it.glyph.kind === sel.glyph ? [i] : []));
    case 'slot':
      return scene.items.flatMap((it, i) => (it.slot === sel.slot ? [i] : []));
    case 'index':
      return sel.i < scene.items.length ? [sel.i] : [];
  }
}

export function selectorText(sel: Selector, L: Locale): string {
  switch (sel.kind) {
    case 'all':
      return L === 'es' ? 'todos los elementos' : 'all the elements';
    case 'glyph':
      return L === 'es'
        ? `los elementos de tipo «${glyphText(sel.glyph, L)}»`
        : `the «${glyphText(sel.glyph, L)}» elements`;
    case 'slot':
      return L === 'es' ? `el elemento de la posición ${sel.slot}` : `the element in position ${sel.slot}`;
    case 'index':
      return L === 'es' ? `el elemento ${sel.i + 1}` : `element ${sel.i + 1}`;
  }
}

/**
 * Concordancia gramatical de los textos de derivación.
 *
 * La derivación es la promesa central del producto —demostrar por qué una
 * respuesta es correcta— así que un texto mal construido no es un detalle
 * cosmético: es el producto saliendo mal. Había tres fallos, todos visibles en
 * `/practice` tras contestar:
 *
 *   «todos los elementos GIRA 90°»            sujeto plural, verbo singular
 *   «el tamaño DE EL elemento de la posición»  falta la contracción «del»
 *   mayúscula inicial inconsistente entre operadores
 *
 * Se resuelven aquí, en un solo sitio, en vez de en cada `describe`.
 */
export function selectorIsPlural(sel: Selector): boolean {
  return sel.kind === 'all' || sel.kind === 'glyph';
}

/** Verbo concordado con el sujeto del selector: `agree(sel, 'gira', 'giran')`. */
export function agree(sel: Selector, singular: string, plural: string): string {
  return selectorIsPlural(sel) ? plural : singular;
}

/**
 * Complemento «de …».
 *
 * En español hay que contraer —«del elemento», nunca «de el»—; en inglés el
 * complemento es siempre «of …» y no hay nada que contraer. La asimetría se
 * resuelve aquí y no en cada `describe`, que es donde estaba el fallo original.
 */
export function ofSelector(sel: Selector, L: Locale): string {
  const t = selectorText(sel, L);
  if (L === 'en') return `of ${t}`;
  return t.startsWith('el ') ? `del ${t.slice(3)}` : `de ${t}`;
}

/** Primera letra en mayúscula: las derivaciones se muestran como frases sueltas. */
export function sentence(text: string): string {
  return text.length === 0 ? text : text[0]!.toUpperCase() + text.slice(1);
}

/** Coste MDL de un binding completo (doc 03.3). */
export function bindingCost(op: RuleOperator, b: Binding): number {
  return op.cost(b.params) + SELECTOR_COST[b.selector.kind] + AXIS_COST[b.axis];
}

export const CHANNEL_NAME: Record<string, LocalizedText> = {
  size: { es: 'el tamaño', en: 'the size' },
  rot: { es: 'la orientación', en: 'the orientation' },
  fill: { es: 'el relleno', en: 'the fill' },
  tone: { es: 'el tono', en: 'the tone' },
  stroke: { es: 'el grosor del trazo', en: 'the line thickness' },
  hatch: { es: 'la trama', en: 'the hatching' },
  flip: { es: 'la reflexión', en: 'the reflection' },
  slot: { es: 'la posición', en: 'the position' },
  glyph: { es: 'la forma', en: 'the shape' },
  sides: { es: 'el número de lados', en: 'the number of sides' },
  count: { es: 'el número de elementos', en: 'the number of elements' },
};

export function channelText(ch: Channel, L: Locale): string {
  return CHANNEL_NAME[ch]?.[L] ?? ch;
}

/**
 * Nombre de un tipo de glifo.
 *
 * Los identificadores del alfabeto son palabras inglesas porque son código
 * (`'triangle'`, `'arrow'`), y la derivación en español los venía enseñando tal
 * cual: «los elementos de tipo “arrow”». Es la clase de detalle que delata que
 * el texto no está escrito para quien lo lee.
 */
export const GLYPH_NAME: Record<string, LocalizedText> = {
  dot: { es: 'punto', en: 'dot' },
  circle: { es: 'círculo', en: 'circle' },
  triangle: { es: 'triángulo', en: 'triangle' },
  square: { es: 'cuadrado', en: 'square' },
  polygon: { es: 'polígono', en: 'polygon' },
  star: { es: 'estrella', en: 'star' },
  line: { es: 'línea', en: 'line' },
  arrow: { es: 'flecha', en: 'arrow' },
  cross: { es: 'cruz', en: 'cross' },
  arc: { es: 'arco', en: 'arc' },
};

export function glyphText(kind: string, L: Locale): string {
  return GLYPH_NAME[kind]?.[L] ?? kind;
}

export type { ItemChannel };
