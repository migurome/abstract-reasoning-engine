/**
 * Familia `countgrid` — matriz 3x3 aritmética (doc 04, F7).
 *
 * Cada FILA es un trío `(A, B, A ⊕ B)` donde la relación es sobre el NÚMERO de
 * elementos: la tercera casilla tiene tantos como las dos primeras juntas, o los de
 * la primera menos los de la segunda. Es el ítem de conteo del material real, y la
 * lógica más antigua que existe.
 *
 * COMPARTE TODO con `setgrid` salvo la relación, y eso es exactamente lo que se
 * quería comprobar de la abstracción: la geometría del tablero, los carriles, la
 * construcción y la validación son las mismas. Lo único que cambia es qué operador
 * ternario se muestrea. Por eso las dos familias se construyen con la misma función.
 *
 * La diferencia que sí importa está en el LAYOUT. Los conjuntistas necesitan una
 * rejilla porque su lógica habla de qué huecos están ocupados; los aritméticos
 * necesitan una FILA rellenada por orden, porque su lógica habla de cuántos
 * elementos hay y no de dónde. Sin esa convención la regla no determinaría la
 * figura: cualquier disposición con el número correcto la cumpliría, y habría media
 * docena de opciones igual de defendibles (ver `countOp` en `rules/ternary.ts`).
 */

import { fail, ok, type Result } from '../../core/result.js';
import { makeItem, type Glyph, type Layout, type Scene } from '../../core/scene.js';
import type { LocalizedText } from '../../core/i18n.js';
import type { Rng } from '../../core/rng.js';
import { canonicalKey } from '../../core/canonical.js';
import { getTernary } from '../../rules/ternary.js';
import type { RuleProgram } from '../../rules/types.js';
import type { TernaryOperatorId } from '../../rules/ternary.js';
import type { Family, FamilyId, TernaryPlan } from '../types.js';

const ROWS = 3;
const ROW_LANES: readonly (readonly number[])[] = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];

/**
 * Constructor común de las familias de relación ternaria.
 *
 * `setgrid` y `countgrid` son la misma familia con distinto repertorio de
 * operadores y distinta disposición. Escribirlas dos veces habría sido duplicar la
 * construcción, la comprobación de degeneración y los carriles para que luego
 * divergieran.
 */
export function makeTernaryGrid(
  id: FamilyId, label: LocalizedText, prompt: LocalizedText, epsilon: number,
  plan: (rng: Rng, difficulty: number) => TernaryPlan | null,
): Family {
  return {
    ternaryPlan: plan,
    id,
    label,
    cellCount: ROWS * 3,
    unknownIndex: ROWS * 3 - 1,
    // Un solo eje: las filas. Las columnas no tienen lógica, y declararlas sería
    // invitar al solver a buscar una que no existe.
    axes: ['row'],
    optionCount: 5,
    epsilon,
    // Tres demostraciones independientes de la misma relación, no una estructura
    // que evoluciona: que una celda se repita entre filas no pierde información.
    independentLanes: true,
    programKind: 'ternary',

    lanes: (axis) => (axis === 'row' ? ROW_LANES : []),

    build(program: RuleProgram): Result<readonly Scene[]> {
      const t = program.ternary;
      if (t === undefined) return fail('SEED_SCENE_UNSAT', `${id} exige un programa ternario`);
      const op = getTernary(t.op);

      const free = t.freeCells;
      if (free.length !== ROWS * 2) {
        return fail('SEED_SCENE_UNSAT', `${id} exige seis celdas libres, llegaron ${free.length}`);
      }

      const cells: Scene[] = [];
      for (let r = 0; r < ROWS; r++) {
        const a = free[r * 2] as Scene;
        const b = free[r * 2 + 1] as Scene;
        const c = op.derive(a, b);
        if (c === null) return fail('DEGENERATE_BOARD', `la fila ${r} no produce una celda válida`);
        cells.push(a, b, c);
      }

      // Dos filas idénticas no aportan una segunda demostración: la aportan una
      // sola vez y ocupan el sitio de la que faltaba.
      const keys = cells.map(canonicalKey);
      for (let r = 0; r < ROWS; r++) {
        for (let q = r + 1; q < ROWS; q++) {
          if ([0, 1, 2].every((k) => keys[r * 3 + k] === keys[q * 3 + k])) {
            return fail('DEGENERATE_BOARD', `las filas ${r} y ${q} son idénticas`);
          }
        }
      }

      return ok(cells);
    },

    visualRows: () => ROW_LANES,
    prompt: () => prompt,
  };
}

export function makeCountGrid(): Family {
  return makeTernaryGrid(
    'countgrid',
    { es: 'Matriz aritmética 3×3', en: 'Arithmetic 3×3 matrix' },
    { es: '¿Qué figura completa la tercera fila?', en: 'Which figure completes the third row?' },
    // Dos filas completas son dos demostraciones independientes, igual que en
    // `setgrid`. Pero aquí el repertorio es menor —dos operadores frente a
    // cuatro— así que hay menos lecturas rivales y el margen puede ser algo más
    // holgado sin perder rigor.
    3,
    countPlan,
  );
}

// ─── Plan de muestreo ───────────────────────────────────────────────────────

/**
 * Disposición de un ítem aritmético: una FILA rellenada desde la izquierda.
 *
 * El número de huecos es la palanca de dificultad y de variedad: con cuatro, las
 * sumas posibles son pocas y se agotan de un vistazo; con siete hay que contar de
 * verdad. Es el mismo papel que juega el tamaño de la rejilla en `setgrid`.
 */
const ROW_WIDTHS = [4, 5, 6, 7] as const;

function widthFor(difficulty: number, rng: Rng): number {
  const lo = difficulty <= 3 ? 0 : difficulty <= 6 ? 1 : 2;
  return ROW_WIDTHS[rng.range(lo, ROW_WIDTHS.length - 1)] as number;
}

function countPlan(rng: Rng, difficulty: number): TernaryPlan {
  const n = widthFor(difficulty, rng);
  const layout: Layout = { kind: 'row', n };
  const glyph: Glyph = rng.pick([{ kind: 'dot' }, { kind: 'square' }, { kind: 'circle' }] as const);

  // La resta sólo aparece arriba: «cuántos hay en total» es la lectura que todo el
  // mundo intenta primero, y sólo cuando falla se busca otra.
  // Se repite el operador para PESAR el sorteo, no por descuido: con la lista a
  // pares, el tramo alto salía mitad sumas y mitad restas y la dificultad medida
  // apenas se movía con la pedida.
  const ops: TernaryOperatorId[] = difficulty <= 4
    ? ['COMBINE_ADD']
    : difficulty <= 7 ? ['COMBINE_ADD', 'COMBINE_ADD', 'COMBINE_SUB']
    : ['COMBINE_SUB', 'COMBINE_SUB', 'COMBINE_SUB', 'COMBINE_ADD'];

  return {
    ops,
    freeCell(r) {
      // Hasta n-1 elementos, y que sea `derive` quien rechace lo que no cabe.
      // Limitarlo a la mitad de la fila «para que la suma quepa» parecía prudente y
      // era contraproducente: sobre cuatro huecos dejaba sólo dos tamaños posibles,
      // y con dos tamaños no hay tres filas distintas que formar.
      const k = r.range(1, Math.max(1, n - 1));
      return {
        layout,
        items: Array.from({ length: k }, (_, i) =>
          makeItem(`f${i}`, glyph, i, { size: 1, fill: 4, tone: 2, stroke: 2 })),
      };
    },
  };
}
