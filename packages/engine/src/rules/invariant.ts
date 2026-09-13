/**
 * El INTRUSO: predicados de celda y la condición que hace válido el ejercicio
 * (doc 04, F5; fase 13).
 *
 * ── POR QUÉ ESTA FAMILIA ESTABA APLAZADA ────────────────────────────────────
 *
 * El doc 12.4 la dejó fuera del MVP por «alto riesgo de ambigüedad», y el doc 04
 * es más concreto: *es trivialmente fácil que varias celdas sean «la rara» por
 * criterios distintos*. Cinco figuras y una docena de rasgos observables dan
 * sesenta oportunidades de que algo, en alguna celda, sea único sin querer. Un
 * generador ingenuo produce ítems con dos respuestas defendibles casi siempre, y
 * lo peor es que **parecen bien**: el autor ve su criterio y no ve el otro.
 *
 * ── LA MECÁNICA ES OTRA, Y ESO CAMBIA LA PREGUNTA DEL SOLVER ────────────────
 *
 * En las siete familias anteriores hay una casilla tapada y la pregunta es «si la
 * respuesta fuese ésta, ¿se explicaría el tablero?». Aquí no hay nada tapado: la
 * respuesta ES una de las celdas a la vista. La pregunta se invierte:
 *
 *     «Si el intruso fuese ÉSTE, ¿qué comparten las otras cuatro, y cuánto cuesta
 *      decirlo?»
 *
 * Misma estrategia de «explicar y contrastar», misma escala de MDL, distinta
 * construcción del tablero que se explica: en vez de SUSTITUIR la incógnita por la
 * opción, se QUITA la opción del conjunto.
 *
 * ── H_pred: EL ESPACIO DE PREDICADOS, DECLARADO Y ACOTADO ───────────────────
 *
 * El doc 00.2 exige que el espacio de hipótesis esté declarado para que la
 * unicidad signifique algo. Aquí son rasgos de CELDA —no de elemento— porque lo
 * que se compara son celdas enteras, y cada uno tiene coste MDL: los que se leen
 * de un vistazo cuestan poco; los que exigen una abstracción, más.
 *
 * Un rasgo puede no aplicar a una celda (`null`): «todos los elementos tienen el
 * mismo tono» no está definido si los tonos difieren dentro de la celda. Eso no
 * es un fallo, es información — y se trata como tal: un rasgo indefinido en
 * cualquiera de las cinco celdas no puede sostener ninguna lectura.
 */

import { getChannel, sceneCount, type ItemChannel } from '../core/channels.js';
import { GLYPH_ALPHABET } from '../core/lattices.js';
import { localized, type LocalizedText } from '../core/i18n.js';
import { glyphText } from './types.js';
import { occupiedSlots, slotCount, type Scene } from '../core/scene.js';

/**
 * Un rasgo de CELDA: algo que se puede afirmar de una casilla entera.
 *
 * `cost` es MDL y ordena las lecturas rivales. No son todos iguales y la
 * diferencia es psicológica, no formal: «todos son triángulos» se ve; «todos
 * tienen un número par de elementos» hay que pensarlo, y un ítem cuya única
 * lectura barata es la primera no es el mismo ejercicio que otro cuya única
 * lectura es la segunda.
 */
export interface CellFeature {
  readonly id: string;
  readonly cost: number;
  /** Valor del rasgo en esta celda, o `null` si el rasgo no está definido aquí. */
  of(scene: Scene): number | null;
  /** Cómo se dice. Es la derivación que verá el usuario. */
  text(value: number): LocalizedText;
}

/** Valor compartido de un canal dentro de la celda, o `null` si no lo comparten. */
function shared(scene: Scene, ch: ItemChannel): number | null {
  if (scene.items.length === 0) return null;
  let v: number | null = null;
  for (const it of scene.items) {
    const x = getChannel(it, ch);
    if (x === null) return null;
    if (v === null) v = x;
    else if (v !== x) return null;
  }
  return v;
}

// El sujeto de estas frases es «las figuras», en femenino. La lista estaba en
// masculino y la derivación salía diciendo «todas las figuras son blancos».
const TONE_TEXT: readonly LocalizedText[] = [
  { es: 'blancas', en: 'white' }, { es: 'grises', en: 'grey' }, { es: 'negras', en: 'black' },
];
const SIZE_TEXT: readonly LocalizedText[] = [
  { es: 'diminutas', en: 'tiny' }, { es: 'muy pequeñas', en: 'very small' },
  { es: 'pequeñas', en: 'small' }, { es: 'medianas', en: 'medium-sized' },
  { es: 'grandes', en: 'large' }, { es: 'enormes', en: 'huge' },
];

/**
 * ¿Es simétrico el conjunto de posiciones ocupadas respecto al eje vertical?
 *
 * Es uno de los tres criterios que el doc 04 pone de ejemplo, y el único que no
 * es el valor de un canal: habla de la DISPOSICIÓN. Sobre un anillo de `n`
 * sectores, reflejar es `s → (n − s) mod n`; sobre una fila, `s → n − 1 − s`.
 */
function mirroredSlot(slot: number, scene: Scene): number {
  const n = slotCount(scene.layout);
  return scene.layout.kind === 'ring' ? ((n - slot) % n + n) % n : n - 1 - slot;
}

function isMirrorSymmetric(scene: Scene): number | null {
  if (scene.items.length === 0) return null;
  const occ = occupiedSlots(scene);
  for (const s of occ) if (!occ.has(mirroredSlot(s, scene))) return 0;
  return 1;
}

/**
 * H_pred completo. El orden no importa; el coste sí.
 *
 * Los rasgos de canal cuestan 1 porque se leen directamente. Los DERIVADOS —la
 * paridad, la simetría, la variedad— cuestan más porque hay que construirlos: son
 * los que hacen difícil un intruso, y también los que hacen falso a uno mal
 * generado, así que tienen que estar en `H` aunque el generador no los use.
 */
export const CELL_FEATURES: readonly CellFeature[] = [
  {
    id: 'glifo', cost: 1,
    of: (s) => {
      if (s.items.length === 0) return null;
      const k = s.items[0]?.glyph.kind;
      return s.items.every((it) => it.glyph.kind === k)
        ? GLYPH_ALPHABET.indexOf(k as never) : null;
    },
    text: (v) => localized((t, L) => {
      const g = glyphText(String(GLYPH_ALPHABET[v] ?? v), L);
      return t(`todas las figuras son de tipo «${g}»`, `every figure is a «${g}»`);
    }),
  },
  {
    id: 'lados', cost: 1,
    of: (s) => shared(s, 'sides'),
    text: (v) => localized((t) => t(`todas las figuras tienen ${v + 3} lados`,
                                    `every figure has ${v + 3} sides`)),
  },
  {
    id: 'tono', cost: 1,
    of: (s) => shared(s, 'tone'),
    text: (v) => localized((t, L) => {
      const n = TONE_TEXT[v]?.[L] ?? String(v);
      return t(`todas las figuras son ${n}`, `every figure is ${n}`);
    }),
  },
  {
    id: 'relleno', cost: 1,
    of: (s) => shared(s, 'fill'),
    text: (v) => localized((t) => t(`todas las figuras tienen el mismo relleno (${v})`,
                                    `every figure has the same fill (${v})`)),
  },
  {
    id: 'tamaño', cost: 1,
    of: (s) => shared(s, 'size'),
    text: (v) => localized((t, L) => {
      const n = SIZE_TEXT[v]?.[L] ?? String(v);
      return t(`todas las figuras son ${n}`, `every figure is ${n}`);
    }),
  },
  {
    id: 'n_elementos', cost: 1,
    of: (s) => sceneCount(s),
    text: (v) => localized((t) => t(`hay ${v} ${v === 1 ? 'figura' : 'figuras'}`,
                                    `there ${v === 1 ? 'is' : 'are'} ${v} ${v === 1 ? 'figure' : 'figures'}`)),
  },
  {
    id: 'variedad_formas', cost: 2,
    of: (s) => (s.items.length === 0 ? null : new Set(s.items.map((i) => i.glyph.kind)).size),
    text: (v) => localized((t) => t(`hay ${v} ${v === 1 ? 'forma distinta' : 'formas distintas'}`,
                                    `there ${v === 1 ? 'is' : 'are'} ${v} distinct shape${v === 1 ? '' : 's'}`)),
  },
  {
    id: 'slots_ocupados', cost: 2,
    of: (s) => (s.items.length === 0 ? null : occupiedSlots(s).size),
    text: (v) => localized((t) => t(`se ocupan ${v} posiciones`,
                                    `${v} positions are occupied`)),
  },
  {
    id: 'paridad', cost: 3,
    of: (s) => sceneCount(s) % 2,
    text: (v) => localized((t) => t(`el número de figuras es ${v === 0 ? 'par' : 'impar'}`,
                                    `the number of figures is ${v === 0 ? 'even' : 'odd'}`)),
  },
  {
    id: 'simetria', cost: 3,
    of: isMirrorSymmetric,
    text: (v) => localized((t) => t(v === 1 ? 'la disposición es simétrica' : 'la disposición no es simétrica',
                                    v === 1 ? 'the arrangement is symmetrical' : 'the arrangement is not symmetrical')),
  },
];

/** Una lectura del ítem: «el intruso es éste, y lo que comparten los demás es esto». */
export interface IntruderReading {
  readonly index: number;
  readonly feature: string;
  readonly cost: number;
  /** Lo que comparten las otras cuatro, ya redactado. */
  readonly text: LocalizedText;
}

/**
 * TODAS las lecturas defendibles del tablero, de la más barata a la más cara.
 *
 * Un rasgo señala a una celda cuando las otras cuatro comparten su valor y ella
 * no. Dos condiciones más, y las dos importan:
 *
 *  · El rasgo tiene que estar DEFINIDO en las cinco. Si en una celda no aplica, no
 *    se puede afirmar que la incumple: no se sabe.
 *  · Tiene que haber exactamente una discrepante. Un reparto 3-2 no señala a nadie,
 *    y es justamente con repartos así como el generador mete variedad sin crear
 *    criterios rivales.
 *
 * Devuelve la lista entera y no la mejor porque quien decide la unicidad es el
 * margen MDL, igual que en las demás familias: dos lecturas que señalan a celdas
 * DISTINTAS y cuestan parecido son un ítem ambiguo, y aquí es el modo de fallo
 * dominante.
 */
/**
 * Coste de describir TODO LO DEMÁS: los rasgos que varían y no son el criterio.
 *
 * Sin esto, la lectura de un intruso costaba lo que costara su predicado —entre 1
 * y 3— y la familia entera se quedaba entre las dificultades 1 y 5, incluidos
 * ítems que a ojo son difíciles. No era un defecto de la fórmula del doc 08.4
 * sino una magnitud mal medida: en las familias seriales, `mdlActiveMin` es el
 * coste de describir el TABLERO, con todos sus canales; aquí se estaba cobrando
 * sólo la frase final.
 *
 * Y lo que falta cobrar es justo lo que cuesta el ejercicio. Ante cinco figuras
 * que difieren en tres cosas, quien resuelve tiene que mirar cada dimensión,
 * comprobar cómo se reparte y descartarla. El ruido no es decorado: es el trabajo.
 * Cobrar cada dimensión que varía pone la escala en su sitio y además ordena bien
 * los ítems entre sí — más dimensiones en juego, más difícil.
 */
function residualCost(cells: readonly Scene[], criterial: string): number {
  let total = 0;
  for (const f of CELL_FEATURES) {
    if (f.id === criterial) continue;
    const vals = cells.map((c) => f.of(c));
    if (vals.some((v) => v === null)) continue;
    if (new Set(vals as number[]).size <= 1) continue;   // constante: no hay nada que descartar
    total += f.cost;
  }
  return total;
}

export function readIntruders(cells: readonly Scene[]): readonly IntruderReading[] {
  const out: IntruderReading[] = [];
  if (cells.length < 3) return out;

  for (const f of CELL_FEATURES) {
    const vals = cells.map((c) => f.of(c));
    if (vals.some((v) => v === null)) continue;

    const counts = new Map<number, number>();
    for (const v of vals as number[]) counts.set(v, (counts.get(v) ?? 0) + 1);
    if (counts.size !== 2) continue;

    // El valor de los muchos y el del que sobra.
    let comun: number | null = null;
    let raro: number | null = null;
    for (const [v, n] of counts) {
      if (n === cells.length - 1) comun = v;
      if (n === 1) raro = v;
    }
    if (comun === null || raro === null) continue;

    const index = (vals as number[]).indexOf(raro);
    out.push({
      index, feature: f.id,
      cost: f.cost + residualCost(cells, f.id),
      text: f.text(comun),
    });
  }

  return out.sort((a, b) => a.cost - b.cost || a.feature.localeCompare(b.feature));
}
