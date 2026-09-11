/**
 * Las puertas siguen vivas (doc 12.5).
 *
 * El criterio de éxito del proyecto dice que una tasa de aceptación demasiado alta
 * es tan mala señal como una demasiado baja: si casi todo pasa, lo más probable es
 * que alguna puerta haya dejado de mirar. Las familias de relación ternaria llegaron
 * al 89 % de aceptación, y medido por motivo de rechazo resultó que **sólo rechazan
 * el anti-pistas y la selección de distractores**: G1 a G5 no descartan nada.
 *
 * Eso admite dos explicaciones y son muy distintas:
 *
 *  (a) el muestreador construye tableros que ya cumplen las puertas, y éstas se
 *      limitan a verificarlo — que es la ingeniería correcta, porque comprobar al
 *      construir es más barato que construir para tirar;
 *  (b) alguna puerta se ha roto y acepta cualquier cosa.
 *
 * La diferencia no se resuelve razonando, se resuelve ROMPIENDO UN TABLERO A
 * PROPÓSITO y comprobando que la puerta lo caza. Eso es lo que hace este fichero:
 * son tests de que el validador sabe decir que NO, y son los únicos del proyecto
 * cuyo valor crece cuanto mejor funciona el generador.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { getFamily } from '../../src/families/registry.js';
import { buildElimination } from '../../src/quality/elimination.js';
import { solveBoard } from '../../src/solve/solver.js';
import { checkAnticues, governedFeatures } from '../../src/quality/anticue.js';
import type { FamilyId } from '../../src/families/types.js';
import type { Scene } from '../../src/core/scene.js';

/** Primer ejercicio válido de la familia, para tener un tablero sano que romper. */
function anyExercise(family: FamilyId, difficulty = 6): Exercise {
  for (let i = 0; i < 400; i++) {
    const r = generate(`gate:${family}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: difficulty });
    if (r.ok) return r.value;
  }
  throw new Error(`sin ejercicios de ${family}`);
}

const TERNARY: FamilyId[] = ['setgrid', 'countgrid'];

describe('las puertas rechazan cuando deben', () => {
  for (const family of TERNARY) {
    it(`${family} · G3 caza una clave que no cumple la relación`, () => {
      const e = anyExercise(family);
      const fam = getFamily(family);
      const scenes = e.options.map((o) => o.scene);

      // Sano: exactamente una opción satisface la relación, y es la clave.
      const sano = buildElimination(e.cells, fam, scenes, e.program);
      expect(sano.fullySatisfying).toEqual([e.keyIndex]);

      // Roto: se pone un distractor donde iba la clave.
      const otro = (e.keyIndex + 1) % scenes.length;
      const trucado = scenes.map((s, i) => (i === e.keyIndex ? (scenes[otro] as Scene) : s));
      const roto = buildElimination(e.cells, fam, trucado, e.program);
      expect(roto.fullySatisfying).not.toContain(e.keyIndex);
    });

    it(`${family} · G5 deja de dar UNIQUE si la clave se manipula`, () => {
      const e = anyExercise(family);
      const fam = getFamily(family);
      const scenes = e.options.map((o) => o.scene);

      expect(solveBoard(e.cells, fam, scenes, e.keyIndex).verdict).toBe('UNIQUE');

      // Se le quita un elemento a la clave: la relación deja de cumplirse.
      const key = scenes[e.keyIndex] as Scene;
      if (key.items.length > 1) {
        const mutilada: Scene = { ...key, items: key.items.slice(1) };
        const trucado = scenes.map((s, i) => (i === e.keyIndex ? mutilada : s));
        expect(solveBoard(e.cells, fam, trucado, e.keyIndex).verdict).not.toBe('UNIQUE');
      }
    });

    it(`${family} · el anti-pistas caza una clave que destaca`, () => {
      const e = anyExercise(family);
      const scenes = e.options.map((o) => o.scene);
      const governed = governedFeatures(e.program);

      expect(checkAnticues(scenes, e.keyIndex, governed).keySingletons).toEqual([]);

      // Se le cambia la forma sólo a la clave: ahora es la única con ese glifo.
      const key = scenes[e.keyIndex] as Scene;
      const rara: Scene = {
        ...key,
        items: key.items.map((it) => ({ ...it, glyph: { kind: 'star' as const, n: 5 } })),
      };
      const trucado = scenes.map((s, i) => (i === e.keyIndex ? rara : s));
      expect(checkAnticues(trucado, e.keyIndex, governed).keySingletons.length).toBeGreaterThan(0);
    });
  }

  it('la relación ternaria no se cumple sobre un tablero de otra familia', () => {
    // Control cruzado: si `ternaryHolds` diera true sobre cualquier cosa, todas las
    // comprobaciones de arriba pasarían sin significar nada.
    const set = anyExercise('setgrid');
    const count = anyExercise('countgrid');
    const famSet = getFamily('setgrid');

    const scenes = count.options.map((o) => o.scene);
    const cruzado = buildElimination(count.cells, famSet, scenes, set.program);
    expect(cruzado.fullySatisfying.length).toBeLessThanOrEqual(1);
  });
});
