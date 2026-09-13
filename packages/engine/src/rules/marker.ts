/**
 * O16 · `MARKER_OP` — un símbolo que da ÓRDENES (doc 03, O16; fase 13).
 *
 * Corresponde a las «órdenes o instrucciones» del material EPSO: dentro de cada
 * casilla hay un símbolo que no forma parte de la figura sino que dice **qué hacer
 * con ella**. Una flecha hacia arriba y el tono sube; hacia abajo, baja.
 *
 * ── POR QUÉ NO ES UN `RuleOperator` ─────────────────────────────────────────
 *
 * Un `RuleOperator` es `celda[i+1] = f(celda[i])` y su inferencia mira UNA serie de
 * UN canal. Aquí el paso depende de algo que está en la misma celda pero en OTRO
 * canal y en OTRO elemento: es una regla condicionada, y la condición no cabe en
 * `inferSeries(valores, tamaño)` por mucho que se fuerce.
 *
 * Es el mismo diagnóstico que llevó a `TernaryOperator` a tener interfaz propia, y
 * la misma respuesta: una CLASE DE HIPÓTESIS más en `H`, que compite con las otras
 * en la misma escala de MDL. El solver prueba las tres y se queda con la más
 * barata, que es lo único que mantiene con sentido la puerta de unicidad.
 *
 * ── QUÉ ES UN MARCADOR ──────────────────────────────────────────────────────
 *
 * Un elemento que se distingue de los demás a simple vista y no participa en la
 * figura: glifo propio, hueco propio, presente en todas las casillas. Los demás
 * elementos son los SUJETOS. La orden se lee en un canal del marcador (`signal`) y
 * se aplica a un canal de los sujetos (`target`).
 *
 * La orden de la casilla `i` gobierna la transición `i → i+1`. Se lee **antes** de
 * actuar, que es como se leen las instrucciones y como lo presenta el material.
 *
 * ── EL COSTE, Y QUÉ SE COBRA ────────────────────────────────────────────────
 *
 * `6` es lo que fijó el doc 03 y se respeta: es el operador más caro del catálogo
 * porque introduce una indirección semántica — hay que mirar un sitio para saber
 * qué hacer en otro.
 *
 * Lo que NO se cobra, y conviene decir por qué: la secuencia de órdenes visible.
 * Podría parecer que describir el tablero exige enunciar las seis instrucciones,
 * pero el modelo de coste de este proyecto no cobra los datos que están a la vista:
 * cobra HIPÓTESIS (`costForAxis` suma `op.cost(params)`, no los valores del
 * carril). Una persona no memoriza la secuencia, la lee de la página. Cobrarla
 * habría clavado todos estos ítems en dificultad 10 sin ninguna resolución, que es
 * lo contrario de lo que sirve para calibrar.
 */

import { channelSize, getChannel, isCyclicChannel, setChannel, type ItemChannel } from '../core/channels.js';
import { applyBoundary, ROT_DEG } from '../core/lattices.js';
import type { GlyphKind } from '../core/lattices.js';
import type { Item, Layout, Scene } from '../core/scene.js';
import { CHANNEL_NAME } from './types.js';
import { localized, type LocalizedText, type Pick } from '../core/i18n.js';

/** Coste MDL de la indirección. Lo fija el doc 03 (O16). */
export const MARKER_COST = 6;

/** Cada estado de más encarece la lectura: hay una orden más que recordar. */
export const MARKER_STATE_COST = 2;

/**
 * Una instrucción instanciada.
 *
 * Vive en un campo propio de `RuleProgram`, como `ternary`, y por la misma razón:
 * no es una regla que recorra el carril sino una que CONDICIONA lo que el carril
 * hace. Mezclarla con los `bindings` obligaría a que todo el código que los recorre
 * supiera distinguir dos semánticas.
 */
export interface MarkerBinding {
  readonly axis: 'seq';
  /** Glifo del marcador: lo que lo separa de los sujetos de un vistazo. */
  readonly glyph: GlyphKind;
  /** Hueco reservado. Ningún sujeto lo ocupa. */
  readonly slot: number;
  /** Canal del MARCADOR donde se lee la orden. */
  readonly signal: ItemChannel;
  /** Canal de los SUJETOS que la orden gobierna. */
  readonly target: ItemChannel;
  /** Estados de la orden y paso que impone cada uno, en correspondencia. */
  readonly states: readonly number[];
  readonly steps: readonly number[];
  /**
   * Orden que lleva cada casilla del carril, como índice en `states`.
   *
   * Son DATOS, igual que las celdas libres de una relación ternaria: la secuencia
   * de instrucciones no se deriva de nada, es lo que el ejercicio enuncia. Guardarla
   * en el ADN mantiene la propiedad de que el programa reproduce el ejercicio
   * entero (principio P4).
   */
  readonly signals: readonly number[];
}

export function markerCost(b: MarkerBinding): number {
  return MARKER_COST + Math.max(0, b.states.length - 1) * MARKER_STATE_COST;
}

/** ¿Es este elemento el marcador de esta instrucción? */
export function isMarker(item: Item, b: MarkerBinding): boolean {
  return item.glyph.kind === b.glyph && item.slot === b.slot;
}

export function subjectsOf(scene: Scene, b: MarkerBinding): readonly Item[] {
  return scene.items.filter((it) => !isMarker(it, b));
}

/** La escena sin el marcador: lo que queda es la figura propiamente dicha. */
export function withoutMarker(scene: Scene, b: MarkerBinding): Scene {
  return { ...scene, items: [...subjectsOf(scene, b)] };
}

/** Estado de la orden en esta casilla, o `null` si no hay marcador legible. */
export function signalOf(scene: Scene, b: MarkerBinding): number | null {
  const m = scene.items.find((it) => isMarker(it, b));
  return m === undefined ? null : getChannel(m, b.signal);
}

/**
 * Aplica la orden de `from` y produce la casilla siguiente.
 *
 * `nextIndex` dice qué orden lleva la casilla resultante: la instrucción también
 * avanza, y su valor en la casilla nueva es dato del programa, no consecuencia.
 */
export function applyMarker(
  from: Scene, b: MarkerBinding, nextIndex: number, layout: Layout,
): Scene | null {
  const state = signalOf(from, b);
  if (state === null) return null;

  const k = b.states.indexOf(state);
  const step = b.steps[k];
  if (step === undefined) return null;

  const size = channelSize(b.target, layout);
  const boundary = isCyclicChannel(b.target) ? 'wrap' : 'fail';
  const nextState = b.states[b.signals[nextIndex] ?? -1];

  const items: Item[] = [];
  for (const it of from.items) {
    if (isMarker(it, b)) {
      // La instrucción de la casilla siguiente. Si el carril se acabó, se queda
      // como estaba: no gobierna ninguna transición y no debe inventarse.
      items.push(nextState === undefined ? it : setChannel(it, b.signal, nextState));
      continue;
    }
    const cur = getChannel(it, b.target);
    if (cur === null) return null;
    const next = applyBoundary(cur + step, size, boundary);
    if (next === null) return null;
    items.push(setChannel(it, b.target, next));
  }
  return { ...from, items };
}

/**
 * ¿Se cumple la instrucción en TODAS las transiciones del carril?
 *
 * G1 para esta clase de programa. Compara por canal y no por clave canónica porque
 * el marcador cambia de estado en cada paso y eso no es asunto de la regla.
 */
export function markerHolds(
  cells: readonly Scene[], lane: readonly number[], b: MarkerBinding, layout: Layout,
): boolean {
  const size = channelSize(b.target, layout);
  const boundary = isCyclicChannel(b.target) ? 'wrap' : 'fail';

  for (let t = 0; t + 1 < lane.length; t++) {
    const a = cells[lane[t] as number];
    const c = cells[lane[t + 1] as number];
    if (a === undefined || c === undefined) return false;

    const state = signalOf(a, b);
    if (state === null) return false;
    const step = b.steps[b.states.indexOf(state)];
    if (step === undefined) return false;

    const before = subjectsOf(a, b).map((it) => getChannel(it, b.target));
    const after = subjectsOf(c, b).map((it) => getChannel(it, b.target));
    if (before.length !== after.length || before.length === 0) return false;

    const expected = before.map((v) => (v === null ? null : applyBoundary(v + step, size, boundary)));
    const sortNum = (xs: readonly (number | null)[]): string =>
      [...xs].sort((x, y) => (x ?? -1) - (y ?? -1)).join(',');
    if (expected.some((v) => v === null)) return false;
    if (sortNum(expected) !== sortNum(after)) return false;
  }
  return true;
}

/** Cómo se NOMBRA el estado de una orden, para poder decir cuál hace qué. */
function stateName(signal: ItemChannel, value: number, t: Pick): string {
  if (signal === 'rot') {
    const deg = ((value * ROT_DEG) % 360 + 360) % 360;
    const cardinal: Record<number, LocalizedText> = {
      0: { es: 'hacia arriba', en: 'up' },
      90: { es: 'hacia la derecha', en: 'right' },
      180: { es: 'hacia abajo', en: 'down' },
      270: { es: 'hacia la izquierda', en: 'left' },
    };
    const c = cardinal[deg];
    // Sin cardinal, la frase se construye con preposición —«apunta A 45°»— en vez
    // de con el participio suelto que había antes («apunta girado 45°»).
    return c !== undefined ? t(c.es, c.en) : t(`a ${deg}°`, `at ${deg}°`);
  }
  if (signal === 'tone') return named(TONE_NAME, value, t);
  if (signal === 'fill') return named(FILL_NAME, value, t);
  return t(`en el estado ${value}`, `in state ${value}`);
}

function named(table: Record<number, LocalizedText>, value: number, t: Pick): string {
  const x = table[value];
  return x === undefined ? String(value) : t(x.es, x.en);
}

const TONE_NAME: Record<number, LocalizedText> = {
  0: { es: 'blanco', en: 'white' },
  1: { es: 'gris', en: 'grey' },
  2: { es: 'negro', en: 'black' },
};
const FILL_NAME: Record<number, LocalizedText> = {
  0: { es: 'sin relleno', en: 'unfilled' },
  1: { es: 'apenas relleno', en: 'barely filled' },
  2: { es: 'medio relleno', en: 'half filled' },
  3: { es: 'muy relleno', en: 'mostly filled' },
  4: { es: 'sólido', en: 'solid' },
};

/** Qué le hace al resto un paso concreto, dicho en las unidades del canal. */
function effectName(target: ItemChannel, step: number, t: Pick): string {
  if (step === 0) return t('no cambia', 'does not change');
  if (target === 'rot') {
    return t(`gira ${Math.abs(step) * ROT_DEG}° en sentido ${step > 0 ? 'horario' : 'antihorario'}`,
             `rotates ${Math.abs(step) * ROT_DEG}° ${step > 0 ? 'clockwise' : 'anticlockwise'}`);
  }
  const mag = Math.abs(step);
  return t(`${step > 0 ? 'sube' : 'baja'} ${mag === 1 ? 'un paso' : `${mag} pasos`}`,
           `${step > 0 ? 'goes up' : 'goes down'} ${mag === 1 ? 'one step' : `${mag} steps`}`);
}

/**
 * Texto de la derivación. Es la promesa central del producto: hay que leerlo bien.
 *
 * Tiene que decir QUÉ ORDEN HACE QUÉ, emparejadas. La primera versión enumeraba los
 * efectos separados por «o» —«sube 2 o baja 1»— y con eso no se puede resolver el
 * ejercicio: quien lo lea sabe que hay dos efectos y no cuál corresponde a cada
 * símbolo, que es justamente la indirección que el ítem mide.
 */
export function describeMarker(b: MarkerBinding): LocalizedText {
  return localized((t, L) => {
    const destino = CHANNEL_NAME[b.target]?.[L] ?? b.target;
    const canal = CHANNEL_NAME[b.signal]?.[L] ?? b.signal;
    const señalado = b.signal === 'rot'
      ? t('hacia dónde apunta el símbolo', 'which way the symbol points')
      : t(`${canal} del símbolo`, `${canal} of the symbol`);

    const listado = b.states.map((v, k) => {
      const estado = stateName(b.signal, v, t);
      const efecto = effectName(b.target, b.steps[k] ?? 0, t);
      return b.signal === 'rot'
        ? t(`si apunta ${estado}, ${efecto}`, `if it points ${estado}, ${efecto}`)
        : t(`si está ${estado}, ${efecto}`, `if it is ${estado}, ${efecto}`);
    }).join('; ');

    return t(`Un símbolo aparte da la orden, y ${destino} del resto obedece: mirando ${señalado} — ${listado}.`,
             `A separate symbol gives the instruction, and ${destino} of the rest obeys: looking at ${señalado} — ${listado}.`);
  });
}

// ─── Inferencia: encontrar la instrucción sin ver el ADN ────────────────────

/** Canales donde puede leerse una orden: los que se distinguen de un vistazo. */
const SIGNAL_CHANNELS: readonly ItemChannel[] = ['rot', 'tone', 'fill'];

/** Canales que una orden puede gobernar. Sólo atributos: `slot` chocaría con el hueco reservado. */
const TARGET_CHANNELS: readonly ItemChannel[] = ['tone', 'fill', 'size', 'rot'];

/** Estados distintos que admite una instrucción legible. Más de tres ya no es una orden. */
const MAX_STATES = 3;

/**
 * ¿Hay un elemento que actúe de marcador en todas las casillas?
 *
 * El criterio es el que usaría el ojo: un glifo que aparece UNA sola vez por
 * casilla, siempre en el mismo hueco, y que ningún otro elemento comparte. Si el
 * marcador se confundiera con un sujeto, la lectura no sería legible para una
 * persona y no debe serlo para el solver.
 */
function findMarker(cells: readonly Scene[]): { glyph: GlyphKind; slot: number } | null {
  const first = cells[0];
  if (first === undefined) return null;

  for (const cand of first.items) {
    const glyph = cand.glyph.kind;
    const slot = cand.slot;
    const ok = cells.every((c) => {
      const mine = c.items.filter((it) => it.glyph.kind === glyph);
      return mine.length === 1 && mine[0]?.slot === slot && c.items.length >= 2;
    });
    if (ok) return { glyph, slot };
  }
  return null;
}

/** Multiconjunto ordenado de los valores del canal entre los sujetos. */
function subjectValues(scene: Scene, glyph: GlyphKind, slot: number, ch: ItemChannel): number[] | null {
  const out: number[] = [];
  for (const it of scene.items) {
    if (it.glyph.kind === glyph && it.slot === slot) continue;
    const v = getChannel(it, ch);
    if (v === null) return null;
    out.push(v);
  }
  return out.length === 0 ? null : out.sort((a, b) => a - b);
}

/**
 * Paso único que lleva un multiconjunto al siguiente, o `null` si no hay ninguno.
 *
 * Se enumera sobre el retículo, que es pequeño y acotado, en vez de emparejar
 * elementos: los sujetos son intercambiables y lo que se mueve es el conjunto.
 * Es el mismo razonamiento que el desplazamiento uniforme del solver.
 */
function stepBetween(
  before: readonly number[], after: readonly number[], size: number, cyclic: boolean,
): number | null {
  if (before.length !== after.length) return null;
  const target = after.join(',');
  const lo = cyclic ? 0 : -(size - 1);
  const hi = cyclic ? size - 1 : size - 1;

  for (let d = lo; d <= hi; d++) {
    const moved = before.map((v) => applyBoundary(v + d, size, cyclic ? 'wrap' : 'fail'));
    if (moved.some((v) => v === null)) continue;
    if ((moved as number[]).slice().sort((a, b) => a - b).join(',') !== target) continue;
    // Se describe con el desplazamiento de menor magnitud: +7 sobre 8 es «uno atrás».
    return cyclic && d > size / 2 ? d - size : d;
  }
  return null;
}

/**
 * Instrucciones que explican el tablero, de la más barata a la más cara.
 *
 * Devuelve una lista y no la mejor porque quien decide es el MDL del solver, que
 * suma además el resto de los canales. Una lectura de marcador barata que obligue
 * a describir el resto de forma cara puede perder contra otra.
 */
export function inferMarkers(
  cells: readonly Scene[], lanes: readonly (readonly number[])[], layout: Layout,
): readonly MarkerBinding[] {
  if (lanes.length === 0) return [];
  const flat = lanes.flat().map((i) => cells[i]);
  if (flat.some((c) => c === undefined)) return [];

  const found = findMarker(flat as Scene[]);
  if (found === null) return [];
  const { glyph, slot } = found;

  const out: MarkerBinding[] = [];

  for (const signal of SIGNAL_CHANNELS) {
    // Estados observados de la orden, en todo el tablero.
    const seen: number[] = [];
    let legible = true;
    for (const c of flat as Scene[]) {
      const m = c.items.find((it) => it.glyph.kind === glyph && it.slot === slot);
      const v = m === undefined ? null : getChannel(m, signal);
      if (v === null) { legible = false; break; }
      if (!seen.includes(v)) seen.push(v);
    }
    if (!legible || seen.length < 2 || seen.length > MAX_STATES) continue;
    const states = [...seen].sort((a, b) => a - b);

    for (const target of TARGET_CHANNELS) {
      if (target === signal) continue;
      const size = channelSize(target, layout);
      const cyclic = isCyclicChannel(target);

      // Paso observado en cada transición, agrupado por la orden que lo gobierna.
      const byState = new Map<number, number>();
      let holds = true;

      for (const lane of lanes) {
        for (let t = 0; t + 1 < lane.length && holds; t++) {
          const a = cells[lane[t] as number] as Scene;
          const c = cells[lane[t + 1] as number] as Scene;
          const before = subjectValues(a, glyph, slot, target);
          const after = subjectValues(c, glyph, slot, target);
          if (before === null || after === null) { holds = false; break; }

          const m = a.items.find((it) => it.glyph.kind === glyph && it.slot === slot);
          const state = m === undefined ? null : getChannel(m, signal);
          if (state === null) { holds = false; break; }

          const d = stepBetween(before, after, size, cyclic);
          if (d === null) { holds = false; break; }

          const prev = byState.get(state);
          if (prev === undefined) byState.set(state, d);
          else if (prev !== d) holds = false;
        }
        if (!holds) break;
      }

      // Hacen falta dos órdenes DISTINTAS con efectos DISTINTOS. Si todas hacen lo
      // mismo, no hay instrucción: hay una progresión, y la explica un operador
      // corriente mucho más barato. Ofrecerla como lectura de marcador sería
      // inventar una indirección que el tablero no tiene.
      if (!holds || byState.size < 2) continue;
      if (new Set(byState.values()).size < 2) continue;

      const steps = states.map((s) => byState.get(s));
      if (steps.some((s) => s === undefined)) continue;

      out.push({
        axis: 'seq', glyph, slot, signal, target, states,
        steps: steps as number[],
        signals: cells.map((c) => {
          const m = c.items.find((it) => it.glyph.kind === glyph && it.slot === slot);
          const v = m === undefined ? null : getChannel(m, signal);
          return v === null ? -1 : states.indexOf(v);
        }),
      });
    }
  }

  return out.sort((a, b) => markerCost(a) - markerCost(b));
}
