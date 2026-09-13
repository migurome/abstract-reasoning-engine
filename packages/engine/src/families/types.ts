/**
 * Familias de ejercicios (doc 04).
 *
 * LA ABSTRACCIÓN: una familia no define reglas ni figuras. Define un tablero y,
 * sobre él, unos **carriles** (`lanes`): listas ordenadas de índices de celda que
 * toda regla de ese eje debe explicar por completo.
 *
 *   series   1 carril de 6 celdas          [0,1,2,3,4,5]
 *   grid 3x3 3 carriles de fila            [0,1,2] [3,4,5] [6,7,8]
 *            3 carriles de columna         [0,3,6] [1,4,7] [2,5,8]
 *   analogy  2 carriles de 2 celdas        [0,1] [2,3]
 *
 * La analogía A:B::C:? resulta ser, en esta descomposición, simplemente una familia
 * con dos carriles de longitud dos. No necesita ni una línea de código especial en
 * el solver, en los distractores ni en el evaluador de calidad: es la señal de que
 * la abstracción está en el sitio correcto.
 *
 * Que una regla deba explicar TODOS los carriles de su eje es la formalización de
 * la advertencia del manual EPSO: una lógica que no explica todas las casillas no
 * vale.
 */

import type { Result } from '../core/result.js';
import type { Scene } from '../core/scene.js';
import type { LocalizedText } from '../core/i18n.js';
import type { Axis, RuleProgram } from '../rules/types.js';
import type { TernaryOperatorId } from '../rules/ternary.js';
import type { Rng } from '../core/rng.js';

export type FamilyId =
  | 'series' | 'missing_middle' | 'grid2x2' | 'grid3x3' | 'analogy' | 'setgrid' | 'countgrid'
  | 'odd_one_out';

/** Plan de muestreo de una familia ternaria: qué relaciones y con qué celdas. */
export interface TernaryPlan {
  /** Repertorio admisible, ya filtrado por dificultad. */
  readonly ops: readonly TernaryOperatorId[];
  /** Una celda LIBRE: los datos de entrada de la relación, no su consecuencia. */
  freeCell(rng: Rng): Scene | null;
}

export interface Family {
  readonly id: FamilyId;
  readonly label: LocalizedText;
  /** Celdas totales, incluida la incógnita. */
  readonly cellCount: number;
  /** Índice de la celda incógnita (siempre la última en las familias actuales). */
  readonly unknownIndex: number;
  readonly axes: readonly Axis[];
  /** Cuántas opciones se ofrecen (5 en el formato EPSO). */
  readonly optionCount: number;
  /**
   * Margen MDL de la puerta de unicidad. A menos evidencia observable, margen mayor
   * y por tanto criterio más estricto (doc 06.3): con dos transiciones hay muchas más
   * lecturas rivales que con cinco.
   */
  readonly epsilon: number;

  /**
   * ¿Son los carriles INSTANCIAS INDEPENDIENTES de una misma relación, en lugar de
   * partes de una sola estructura que evoluciona?
   *
   * Cambia qué significa que dos celdas del tablero sean idénticas. En una serie o
   * en una matriz, dos celdas iguales son información perdida: la estructura no
   * avanza. En una matriz conjuntista, cada fila es una demostración aparte de la
   * misma relación, y que una celda de la fila 1 coincida con otra de la fila 3 no
   * resta nada — ocurre continuamente en el material real. Lo que sí importa, y se
   * sigue comprobando siempre, es que no se repitan celdas DENTRO de un carril ni
   * que la clave coincida con una celda visible.
   */
  readonly independentLanes?: boolean;

  /**
   * Qué CLASE de programa necesita esta familia.
   *
   * `serial`: las reglas se aplican a lo largo del carril, `celda[i+1] = f(celda[i])`.
   * `ternary`: la tercera celda del carril se deriva de las dos primeras, que son
   * datos libres (doc 03.4).
   *
   * Lo declara la familia y no lo decide el generador. Antes el generador hacía
   * `family.id === 'setgrid'`, lo que rompía el criterio de éxito del doc 04.4:
   * añadir una familia no debe obligar a tocar el núcleo. Con esto, una segunda
   * familia conjuntista funciona sin editar una sola línea fuera de `families/`.
   */
  readonly programKind?: 'serial' | 'ternary' | 'invariant';

  /**
   * ¿Qué se PREGUNTA? Completar una casilla tapada, o señalar cuál sobra.
   *
   * Es una distinción más profunda que la de `programKind`, y por eso va aparte:
   * `programKind` dice cómo se MUESTREA el ejercicio, esto dice qué forma tiene la
   * pregunta. Cambia quiénes son las opciones —en un intruso son las propias
   * celdas—, cambia qué significa que la clave aparezca en el tablero (en las
   * demás familias es descalificatorio; aquí es la definición) y cambia la
   * construcción que el solver evalúa: en vez de SUSTITUIR la incógnita por la
   * opción, QUITA la opción del conjunto.
   *
   * Ausente equivale a `'complete'`, que es lo que eran las siete familias
   * anteriores.
   */
  readonly questionKind?: 'complete' | 'intruder';

  /**
   * Cómo se muestrea un ejercicio de relación ternaria en esta familia.
   *
   * Lo declara la familia porque es ella quien sabe qué operadores admite y cómo
   * son sus celdas libres: los conjuntistas necesitan una rejilla de posiciones,
   * los aritméticos una fila rellenada por orden. Sin esto, el muestreador
   * necesitaría una rama por familia, que es justo el acoplamiento que la capa de
   * familias existe para evitar — y que ya se coló una vez en el generador.
   *
   * La disposición se fija aquí, una vez por ejercicio, y todas las celdas la
   * comparten: si cada celda eligiera la suya, el tablero no sería comparable.
   */
  ternaryPlan?(rng: Rng, difficulty: number): TernaryPlan | null;

  /** Carriles del eje: cada uno, una lista ordenada de índices de celda. */
  lanes(axis: Axis): readonly (readonly number[])[];

  /** Construye el tablero completo (incluida la incógnita) a partir del programa. */
  build(program: RuleProgram): Result<readonly Scene[]>;

  /** Disposición visual: filas de índices de celda. */
  visualRows(): readonly (readonly number[])[];

  prompt(): LocalizedText;
}

/**
 * El carril del eje que CONTIENE la incógnita, y en qué posición la tiene.
 *
 * Antes devolvía el carril que TERMINABA en la incógnita, que era lo mismo
 * mientras la incógnita fue siempre la última casilla. `missing_middle` la pone en
 * el interior, y la diferencia deja de ser cosmética: quien pregunta por este
 * carril lo hace para saber desde qué celda predecir, y con un hueco interior esa
 * celda ya no es «la penúltima del carril» sino «la anterior a la incógnita».
 *
 * Devolver la posición junto al carril obliga a cada llamante a decir cuál de las
 * dos cosas quería. Con la firma anterior, el llamante que quisiera el predecesor
 * escribía `lane[lane.length - 2]` y acertaba por accidente.
 */
export function laneToUnknown(
  family: Family, axis: Axis,
): { lane: readonly number[]; at: number } | null {
  for (const lane of family.lanes(axis)) {
    const at = lane.indexOf(family.unknownIndex);
    if (at >= 0) return { lane, at };
  }
  return null;
}

/**
 * ¿Queda la incógnita en el INTERIOR de su carril, con celdas a los dos lados?
 *
 * Se pregunta por la GEOMETRÍA del tablero, no por el nombre de la familia. Un
 * hueco interior cambia lo que hay que hacer para resolver —verificar hacia atrás
 * y hacia adelante a la vez, en vez de extrapolar— y eso vale para cualquier
 * familia que lo tenga, presente o futura. La fórmula de dificultad (doc 08.4) lo
 * cobra con +0,60 por este motivo, y no por ser `missing_middle`.
 */
export function unknownIsInterior(family: Family): boolean {
  return family.axes.some((axis) => {
    const found = laneToUnknown(family, axis);
    return found !== null && found.at > 0 && found.at < found.lane.length - 1;
  });
}

/** Todos los carriles de todos los ejes que declara la familia. */
export function allLanes(family: Family): { axis: Axis; lane: readonly number[] }[] {
  return family.axes.flatMap((axis) => family.lanes(axis).map((lane) => ({ axis, lane })));
}
