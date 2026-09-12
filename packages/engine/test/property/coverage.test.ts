/**
 * El diagnóstico del catálogo (doc 10.3, fase 14).
 *
 * Lo que estas pruebas vigilan no es que el informe salga bonito: es que **no
 * afirme lo que no puede afirmar**. Un diagnóstico que dice «falta un operador»
 * cuando lo que falta es presupuesto hace perder el tiempo en la dirección
 * equivocada, y lo hace con la autoridad de una medición.
 *
 * I65 · Una celda declarada inalcanzable está vacía en TODAS las pasadas. Es la
 *       propiedad que sostiene la afirmación; sin ella el informe sería una
 *       anécdota de una semilla.
 * I66 · Con UNA sola pasada no se declara nada inalcanzable. El valor por defecto
 *       tiene que ser el prudente, porque es el que alguien usará sin leer.
 * I67 · Las bandas de complejidad cortan donde el comentario dice que cortan. Un
 *       eje del mapa que se mueve sin avisar cambia el significado de todos los
 *       informes anteriores.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG } from '../../src/generate/generator.js';
import { archiveExercises, illuminate } from '../../src/generate/illuminate.js';
import { coverageOf, itemsForBand, visualBand } from '../../src/generate/coverage.js';
import { visualComplexity } from '../../src/quality/metrics.js';
import { makeItem } from '../../src/core/scene.js';
import type { Scene } from '../../src/core/scene.js';

/** Pasadas de una familia rápida y con espacio pequeño: satura enseguida. */
function pasadas(n: number, budget = 200) {
  return Array.from({ length: n }, (_, i) =>
    illuminate(`cov-test-${i}`, budget, { ...DEFAULT_CONFIG, family: 'odd_one_out' }));
}

describe('diagnóstico del catálogo', () => {
  it('I65 · una celda inalcanzable está vacía en todas las pasadas', () => {
    const runs = pasadas(3);
    const rep = coverageOf(runs, 'odd_one_out', { maxItems: DEFAULT_CONFIG.maxItems });

    const inalcanzables = rep.gaps.filter((g) => g.verdict === 'inalcanzable');
    // Si no sale ninguna, la prueba no demuestra nada y hay que decirlo en vez de
    // pasar en verde: esta familia debe dejar huecos por encima de su techo.
    expect(inalcanzables.length, 'ninguna celda inalcanzable: la prueba no prueba nada')
      .toBeGreaterThan(0);

    for (const g of inalcanzables) {
      for (const r of runs) {
        const ocupada = archiveExercises(r).some((e) =>
          e.quality.difficulty === g.difficulty
          && visualBand(e.quality.visualComplexity) === g.visual);
        expect(
          ocupada,
          `se declaró inalcanzable ${g.difficulty}/${g.visual} y una pasada la había llenado`,
        ).toBe(false);
      }
      // Y la cuenta que acompaña la afirmación tiene que ser una cuenta: pedir
      // MENOS de lo que el catálogo ya ofrece sería un diagnóstico absurdo.
      expect(g.activeNeeded).toBeGreaterThan(g.activeObserved);
    }
  });

  it('I66 · con una sola pasada no se declara nada inalcanzable', () => {
    const [una] = pasadas(1);
    const rep = coverageOf(una as ReturnType<typeof illuminate>, 'odd_one_out', {
      maxItems: DEFAULT_CONFIG.maxItems,
    });

    expect(rep.confirmed).toBe(false);
    expect(
      rep.gaps.filter((g) => g.verdict === 'inalcanzable'),
      'con una pasada no hay evidencia para afirmar que el catálogo no llega',
    ).toEqual([]);

    // Y los huecos que haya por encima del techo deben decir que falta búsqueda.
    for (const g of rep.gaps) {
      if (g.difficulty > g.reachedMax) expect(g.verdict).toBe('sin explorar');
    }
  });

  it('I67 · las bandas cortan donde el comentario dice', () => {
    // El corte está en figuras por casilla, no en un número abstracto: se
    // comprueba construyendo escenas con 1..6 figuras iguales y midiéndolas con la
    // misma función que usa el motor.
    const ring = { kind: 'ring' as const, n: 8 };
    for (let n = 1; n <= 6; n++) {
      const escena: Scene = {
        layout: ring,
        items: Array.from({ length: n }, (_, i) => makeItem(`e${i}`, { kind: 'circle' }, i)),
      };
      const banda = visualBand(visualComplexity(escena));
      const esperada = n <= 2 ? 'baja' : n <= 4 ? 'media' : 'alta';
      expect(banda, `${n} figuras deberían caer en la banda ${esperada}`).toBe(esperada);
      expect(itemsForBand(banda)).toBeLessThanOrEqual(n);
    }
  });
});
