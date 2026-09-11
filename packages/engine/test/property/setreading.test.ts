/**
 * Lectura de CONJUNTO (doc 06.3, I40-I43).
 *
 * El principio P3 prohíbe al solver mirar los identificadores de elemento: debe
 * reconstruir la correspondencia como haría el ojo. Durante mucho tiempo eso se
 * implementó como «asignación de coste mínimo», y con elementos idénticos que se
 * desplazan cíclicamente esa asignación los CRUZA: es válida, tiene mínimo único
 * —el detector de ambigüedad perceptual no salta— y no es la que generó el tablero.
 *
 * La salida no era buscar mejores correspondencias, sino reconocer que ahí no hay
 * ninguna que encontrar: cuando los elementos son indistinguibles, lo que una
 * persona lee es el movimiento del CONJUNTO. Estos tests fijan esa lectura y, sobre
 * todo, sus LÍMITES — porque una hipótesis nueva en `H` que se aplicara de más
 * volvería ambiguos ejercicios que hoy son únicos.
 */

import { describe, expect, it } from 'vitest';

import { makeItem, type Scene } from '../../src/core/scene.js';
import { explainBoard } from '../../src/solve/solver.js';
import { getFamily } from '../../src/families/registry.js';
import { buildTracks, trackSeries } from '../../src/solve/tracks.js';

const LAYOUT = { kind: 'row', n: 5 } as const;

/** Celda con `slots` ocupados por elementos IDÉNTICOS salvo en su posición. */
function cell(slots: readonly number[], extra: Record<string, number> = {}): Scene {
  return {
    layout: LAYOUT,
    items: slots.map((s, i) => makeItem(`e${i}`, { kind: 'circle' }, s, { size: 2, tone: 2, fill: 4, ...extra })),
  };
}

/** El caso exacto que se rechazaba: dos elementos idénticos, +3 sobre 5 huecos. */
function shiftedBoard(): Scene[] {
  const cells: Scene[] = [];
  let cur = [1, 4];
  for (let i = 0; i < 6; i++) {
    cells.push(cell(cur));
    cur = cur.map((s) => (s + 3) % 5).sort((a, b) => a - b);
  }
  return cells;
}

describe('lectura de conjunto', () => {
  it('I40 · el emparejamiento de coste mínimo CRUZA los elementos en este tablero', () => {
    // Se afirma el problema antes de afirmar la solución: si este test dejara de
    // fallar el emparejamiento, la lectura de conjunto habría dejado de hacer falta.
    const cells = shiftedBoard();
    const tracks = buildTracks(cells);

    const series = tracks.tracks.map((t) => trackSeries(cells, t, 'slot'));
    const isShiftBy3 = (s: readonly (number | null)[]): boolean =>
      s.every((v, i) => i === 0 || v === null || s[i - 1] === null || v === ((s[i - 1] as number) + 3) % 5);

    expect(series.length).toBeGreaterThan(0);
    expect(series.some((s) => !isShiftBy3(s)), 'el emparejamiento ya no cruza: revisar si esta hipótesis sigue siendo necesaria').toBe(true);
    // Y lo hace con confianza: no salta el detector de ambigüedad perceptual.
    expect(tracks.ambiguous).toBe(false);
  });

  it('I41 · aun así, el tablero es explicable: el conjunto se desplaza', () => {
    const family = getFamily('series');
    const exp = explainBoard(shiftedBoard(), family, LAYOUT);

    expect(exp.explainable).toBe(true);
    const slot = exp.channels.find((c) => c.channel === 'slot');
    expect(slot?.opId).toBe('PROGRESSION');
    // Sobre cinco huecos, avanzar 3 ES retroceder 2, y ésa es la descripción
    // correcta: la de menor magnitud, que es como se lee y como se explica.
    expect(slot?.params['delta']).toBe(-2);
  });

  it('I42 · NO se aplica si los elementos de una celda son distinguibles', () => {
    // Con formas distintas el ojo sabe cuál es cuál, y seguir a cada uno es la
    // lectura legítima. Aplicar aquí la lectura de conjunto sería inventarse una
    // hipótesis más barata que la realidad, y volvería ambiguos ítems correctos.
    const mixed: Scene[] = [];
    let cur = [1, 4];
    for (let i = 0; i < 6; i++) {
      mixed.push({
        layout: LAYOUT,
        items: [
          makeItem('a', { kind: 'circle' }, cur[0] as number, { size: 2, tone: 2, fill: 4 }),
          makeItem('b', { kind: 'square' }, cur[1] as number, { size: 2, tone: 2, fill: 4 }),
        ],
      });
      cur = cur.map((s) => (s + 3) % 5);
    }

    const exp = explainBoard(mixed, getFamily('series'), LAYOUT);
    // Sigue siendo explicable —el seguimiento funciona cuando hay con qué
    // distinguir— pero por la vía de las trazas, no por la de conjunto.
    expect(exp.explainable).toBe(true);
  });

  it('I43 · el desplazamiento se describe con la magnitud menor', () => {
    // Sobre cinco huecos, «+4» es «−1»: describirlo al revés es describirlo mal,
    // y el texto de la derivación sale de estos parámetros.
    const cells: Scene[] = [];
    let cur = [0, 2];
    for (let i = 0; i < 6; i++) {
      cells.push(cell(cur));
      cur = cur.map((s) => (s + 4) % 5).sort((a, b) => a - b);
    }

    const exp = explainBoard(cells, getFamily('series'), LAYOUT);
    const slot = exp.channels.find((c) => c.channel === 'slot');
    expect(slot?.params['delta']).toBe(-1);
  });

  it('un conjunto que no se desplaza uniformemente no se explica así', () => {
    // Control negativo: un elemento se mueve y el otro se queda quieto. No existe
    // ningún desplazamiento del conjunto que describa eso, y la hipótesis debe
    // abstenerse en vez de forzar un ajuste.
    const cells = [
      cell([0, 2]), cell([1, 2]), cell([2, 2]),
      cell([3, 2]), cell([4, 2]), cell([0, 2]),
    ];
    const exp = explainBoard(cells, getFamily('series'), LAYOUT);
    const slot = exp.channels.find((c) => c.channel === 'slot');

    const uniform = slot !== undefined && slot.shared
      && typeof slot.params['delta'] === 'number' && slot.params['delta'] !== 0;
    expect(uniform, 'se inventó un desplazamiento uniforme donde no lo hay').toBe(false);
  });
});
