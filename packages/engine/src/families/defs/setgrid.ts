/**
 * Familia `setgrid` — matriz 3x3 conjuntista (doc 04, F6).
 *
 * Cada FILA es un trío independiente `(A, B, A ⊕ B)` sobre las POSICIONES ocupadas.
 * Tres filas: las dos primeras son ejemplos completos de la relación y la tercera
 * lleva la incógnita.
 *
 * Por qué es familia propia y no una variante de `grid`:
 *
 *  1. **La construcción es otra.** `grid` deriva toda la matriz de una semilla
 *     aplicando reglas; aquí las dos primeras celdas de cada fila son LIBRES y sólo
 *     la tercera se deriva. No es la misma función con otros parámetros.
 *  2. **No hay eje de columnas.** Las filas son independientes por diseño: si las
 *     columnas tuvieran además su propia lógica, el ítem tendría dos sistemas
 *     compitiendo. El material real tampoco lo hace.
 *  3. **La evidencia es mejor de lo que sugiere «una sola lógica».** Dos filas
 *     completas son dos demostraciones independientes de la relación.
 *
 * Todos los elementos son idénticos a propósito: lo único que la lógica manipula es
 * la PRESENCIA en cada posición. Un ejercicio conjuntista con figuras distintas
 * invitaría a buscar reglas de atributo que no existen (invariante I39).
 *
 * El tablero, los carriles y la validación los aporta `makeTernaryGrid`, que
 * comparte con `countgrid`: son la misma familia con distinto repertorio y distinta
 * disposición.
 */

import { makeItem, type Glyph, type Layout, type Scene } from '../../core/scene.js';
import type { Rng } from '../../core/rng.js';
import type { TernaryOperatorId } from '../../rules/ternary.js';
import { makeTernaryGrid } from './countgrid.js';
import type { Family, TernaryPlan } from '../types.js';

/**
 * Rejilla de posiciones: es la disposición en la que estos ítems son legibles.
 * Sobre un anillo, «qué posiciones están ocupadas» se lee mucho peor.
 *
 * El tamaño es palanca de dificultad REAL —comparar dos conjuntos sobre nueve
 * posiciones exige nueve comprobaciones donde sobre cuatro exige cuatro— y es
 * además la ÚNICA fuente de variedad de la familia: con cuatro operadores en total,
 * y sólo dos en el tramo alto, la firma de reglas daba 2 combinaciones distintas en
 * 75 ejercicios. La forma de la rejilla es lo que hace que dos XOR no se parezcan.
 */
function shapesFor(difficulty: number): readonly Layout[] {
  if (difficulty <= 3) {
    return [{ kind: 'grid', rows: 2, cols: 2 }, { kind: 'grid', rows: 2, cols: 3 }];
  }
  if (difficulty <= 6) {
    return [
      { kind: 'grid', rows: 2, cols: 3 }, { kind: 'grid', rows: 3, cols: 2 },
      { kind: 'grid', rows: 2, cols: 2 },
    ];
  }
  return [
    { kind: 'grid', rows: 3, cols: 3 }, { kind: 'grid', rows: 2, cols: 3 },
    { kind: 'grid', rows: 3, cols: 2 },
  ];
}

/** Cuántas posiciones ocupa una celda libre. */
function setSizeFor(difficulty: number, nSlots: number, rng: Rng): number {
  // Mínimo 2: con un solo elemento no puede haber a la vez algo compartido y algo
  // propio, y sin eso las cuatro relaciones no se distinguen entre sí. El techo lo
  // acota la rejilla: sobre cuatro huecos, dos conjuntos de cuatro no dejan nada
  // propio a ninguno.
  const hi = Math.min(
    difficulty <= 3 ? 3 : difficulty <= 6 ? 4 : 5,
    Math.max(2, nSlots - 1),
  );
  return rng.range(2, Math.max(2, hi));
}

function setPlan(rng: Rng, difficulty: number): TernaryPlan {
  const layout = rng.pick(shapesFor(difficulty));
  const nSlots = layout.kind === 'grid' ? layout.rows * layout.cols : 6;
  const glyph: Glyph = rng.pick([{ kind: 'dot' }, { kind: 'square' }, { kind: 'circle' }] as const);
  const all = Array.from({ length: nSlots }, (_, i) => i);

  // El orden no es arbitrario: la unión es la lectura que primero se intenta, y el
  // XOR obliga a mantener dos condiciones a la vez.
  const ops: TernaryOperatorId[] = difficulty <= 3
    ? ['SET_UNION']
    : difficulty <= 5 ? ['SET_UNION', 'SET_INTERSECT']
    : difficulty <= 7 ? ['SET_INTERSECT', 'SET_XOR']
    : ['SET_XOR', 'SET_XOR', 'SET_DIFF'];

  return {
    ops,
    freeCell(r) {
      const slots = r.shuffle(all).slice(0, setSizeFor(difficulty, nSlots, r));
      return {
        layout,
        // Tamaño 1 y no 2: sobre una rejilla de tres columnas, un elemento de
        // tamaño 2 deja menos de dos unidades de hueco con el de al lado, y en un
        // ítem cuya única pregunta es QUÉ POSICIONES están ocupadas, que se toquen
        // convierte la lectura en un ejercicio de agudeza visual.
        items: [...slots].sort((x, y) => x - y).map((slot, i) =>
          makeItem(`f${i}`, glyph, slot, { size: 1, fill: 4, tone: 2, stroke: 2 })),
      };
    },
  };
}

export function makeSetGrid(): Family {
  return makeTernaryGrid(
    'setgrid',
    { es: 'Matriz conjuntista 3×3', en: 'Set-relation 3×3 matrix' },
    { es: '¿Qué figura completa la tercera fila?', en: 'Which figure completes the third row?' },
    // Dos filas completas son dos demostraciones independientes de la relación:
    // se puede exigir un criterio comparable al de la serie.
    4,
    setPlan,
  );
}
