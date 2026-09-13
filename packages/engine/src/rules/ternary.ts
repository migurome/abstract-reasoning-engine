/**
 * Operadores TERNARIOS (doc 03.4).
 *
 * Por qué tienen interfaz propia y no son unos `RuleOperator` más:
 *
 * Todo `RuleOperator` es una función de la forma `celda[i+1] = f(celda[i])`: se
 * aplica A LO LARGO de un carril, paso a paso, y su inferencia mira una serie de
 * valores. Un ternario no es eso. Es una relación **posicional**: las dos primeras
 * casillas del carril son LIBRES y la tercera se DERIVA de ambas.
 *
 *   - No hay «valor siguiente»: `predict(serie)` no significa nada aquí.
 *   - No hay serie por elemento: la relación es sobre la CELDA entera.
 *   - La validación es distinta: hay que comprobar una relación entre tres celdas,
 *     no que una serie cumpla una recurrencia.
 *
 * LA INTERFAZ ES A NIVEL DE ESCENA, y eso es deliberado. La primera versión
 * operaba sobre `Set<number>` —las posiciones ocupadas— porque los únicos
 * ternarios eran conjuntistas, y el tipo se filtró a seis sitios del motor. En
 * cuanto apareció un ternario ARITMÉTICO, que relaciona el número de elementos y no
 * qué huecos ocupan, ese tipo dejó de valer. Ahora cada operador recibe dos escenas
 * y devuelve la tercera; cómo la calcula es asunto suyo.
 *
 * `derive` es la única primitiva: `ternaryHolds` se deduce de ella comparando
 * claves canónicas. Así es imposible que la vía que CONSTRUYE el tablero y la que
 * lo VALIDA se desincronicen, que es el fallo más difícil de detectar en un motor
 * de este tipo.
 */

import type { LocalizedText } from '../core/i18n.js';
import { canonicalKey } from '../core/canonical.js';
import { sceneFromSlots, slotCount, type Item, type Scene } from '../core/scene.js';

export type TernaryOperatorId =
  | 'SET_UNION' | 'SET_INTERSECT' | 'SET_XOR' | 'SET_DIFF'
  | 'COMBINE_ADD' | 'COMBINE_SUB';

export interface TernaryOperator {
  readonly id: TernaryOperatorId;
  /**
   * De qué habla la relación: de QUÉ POSICIONES se ocupan (`set`) o de CUÁNTAS
   * (`count`).
   *
   * Sirve para saber cuáles son sus RIVALES, que es lo que un distractor honesto
   * debe explorar. Quien resuelve un ítem de conteo prueba a sumar y a restar; no
   * se le ocurre intersecar posiciones, porque las posiciones no están en juego.
   * Ofrecerle esa opción no es un distractor plausible, y además resultaba
   * contraproducente: sobre una fila rellenada por orden, la unión y la
   * intersección devuelven exactamente los operandos, así que el candidato
   * colapsaba con el de «copia una casilla» y el ítem se quedaba sin variedad de
   * errores.
   */
  readonly kind: 'set' | 'count';
  /**
   * Coste MDL. No son todos iguales y la diferencia es psicológica, no formal: la
   * unión y la suma son las lecturas que primero se intentan; el XOR obliga a
   * mantener dos condiciones a la vez. Las relaciones NO CONMUTATIVAS —diferencia
   * de conjuntos y resta— obligan además a fijarse en cuál de las dos casillas va
   * primero, y por eso son las más caras de su clase.
   */
  readonly cost: number;
  readonly text: LocalizedText;
  /** Celda que la relación exige en tercer lugar. `null` si no es representable. */
  derive(a: Scene, b: Scene): Scene | null;
}

/** Posiciones ocupadas de una celda: el conjunto sobre el que operan los conjuntistas. */
export function slotsOf(scene: Scene): Set<number> {
  return new Set(scene.items.map((i) => i.slot));
}

export function setsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/** Constructor común de los conjuntistas: combinar posiciones y rehacer la celda. */
function setOp(
  id: TernaryOperatorId, cost: number, text: LocalizedText,
  combine: (a: Set<number>, b: Set<number>) => Set<number>,
): TernaryOperator {
  return {
    id, cost, text, kind: 'set',
    derive(a, b) {
      const r = combine(slotsOf(a), slotsOf(b));
      // Ni vacía ni completa: en la primera no hay nada que mirar, y en la segunda
      // no hay nada que FALTE, así que dos celdas llenas son indistinguibles por
      // mucho que sus operandos difieran.
      return r.size === 0 || r.size === slotCount(a.layout) ? null : sceneFromSlots(a, r, 'ter');
    },
  };
}

const UNION = setOp('SET_UNION', 4,
  { es: 'la tercera casilla reúne todas las posiciones de las dos primeras',
    en: 'the third cell gathers every position from the first two' },
  (a, b) => new Set([...a, ...b]));

const INTERSECT = setOp('SET_INTERSECT', 5,
  { es: 'la tercera casilla conserva sólo las posiciones que aparecen en las dos primeras',
    en: 'the third cell keeps only the positions that appear in both of the first two' },
  (a, b) => new Set([...a].filter((v) => b.has(v))));

const XOR = setOp('SET_XOR', 6,
  { es: 'la tercera casilla conserva las posiciones que aparecen en una sola de las dos primeras',
    en: 'the third cell keeps the positions that appear in only one of the first two' },
  (a, b) => new Set([...[...a].filter((v) => !b.has(v)), ...[...b].filter((v) => !a.has(v))]));

const DIFF = setOp('SET_DIFF', 7,
  { es: 'la tercera casilla conserva las posiciones de la primera que no están en la segunda',
    en: 'the third cell keeps the positions of the first that are not in the second' },
  (a, b) => new Set([...a].filter((v) => !b.has(v))));

/**
 * Constructor de los aritméticos: el NÚMERO de elementos de la tercera celda es
 * función del de las dos primeras.
 *
 * La celda resultante se rellena desde el principio del layout, y esa convención no
 * es cosmética: **sin ella la regla no determina la figura**. «La tercera tiene
 * tantos elementos como las dos primeras juntas» fija el cuántos pero no el dónde,
 * así que cualquier disposición con ese número la cumpliría y habría media docena de
 * opciones igual de defendibles. Rellenando por orden, el número determina la celda
 * entera y el ejercicio vuelve a tener una sola respuesta.
 */
function countOp(
  id: TernaryOperatorId, cost: number, text: LocalizedText,
  combine: (a: number, b: number) => number,
): TernaryOperator {
  return {
    id, cost, text, kind: 'count',
    derive(a, b) {
      const n = combine(a.items.length, b.items.length);
      if (n < 1 || n > slotCount(a.layout)) return null;

      const proto = a.items[0];
      if (proto === undefined) return null;
      const items: Item[] = Array.from({ length: n }, (_, i) =>
        ({ ...proto, id: `ter-${i}`, slot: i }));
      return { ...a, items };
    },
  };
}

const ADD = countOp('COMBINE_ADD', 4,
  { es: 'la tercera casilla tiene tantos elementos como las dos primeras juntas',
    en: 'the third cell has as many elements as the first two together' },
  (a, b) => a + b);

const SUB = countOp('COMBINE_SUB', 6,
  { es: 'la tercera casilla tiene los elementos de la primera menos los de la segunda',
    en: 'the third cell has the elements of the first minus those of the second' },
  (a, b) => a - b);

const ALL: readonly TernaryOperator[] = [UNION, INTERSECT, XOR, DIFF, ADD, SUB];

const BY_ID = new Map<TernaryOperatorId, TernaryOperator>(ALL.map((o) => [o.id, o]));

export function getTernary(id: TernaryOperatorId): TernaryOperator {
  const o = BY_ID.get(id);
  if (o === undefined) throw new Error(`Operador ternario desconocido: ${id}`);
  return o;
}

export function ternaryOperators(): readonly TernaryOperator[] {
  return ALL;
}

/**
 * ¿Satisface este trío la relación?
 *
 * Se deduce de `derive` y no se implementa aparte: si fueran dos funciones podrían
 * discrepar, y entonces el generador construiría tableros que el validador no
 * reconoce, o peor, al revés.
 */
export function ternaryHolds(op: TernaryOperator, a: Scene, b: Scene, c: Scene): boolean {
  const d = op.derive(a, b);
  return d !== null && canonicalKey(d) === canonicalKey(c);
}
