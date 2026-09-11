/**
 * Invariantes de los operadores conjuntistas (doc 11.8, I36-I39).
 *
 * Lo que hay que demostrar aquí es distinto de lo que se demuestra de un operador
 * serial. Un operador serial promete «dada la serie, este es el siguiente valor».
 * Uno conjuntista promete «dadas dos casillas, ésta es la tercera», y las trampas
 * son otras: que dos relaciones distintas coincidan sobre unos operandos concretos,
 * o que el solver dé por buena una relación que sólo se cumple en una fila.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  getTernary, setsEqual, slotsOf, ternaryHolds, ternaryOperators,
} from '../../src/rules/ternary.js';
import { makeItem, type Scene } from '../../src/core/scene.js';
import { getFamily } from '../../src/families/registry.js';
import { makeRng } from '../../src/core/rng.js';
import { sampleSetProgram } from '../../src/generate/sampler.js';
import { explainBoard } from '../../src/solve/solver.js';

const LAYOUT = { kind: 'grid', rows: 3, cols: 3 } as const;

function cell(slots: readonly number[]): Scene {
  return {
    layout: LAYOUT,
    items: [...slots].sort((a, b) => a - b).map((s, i) => makeItem(`i${i}`, { kind: 'dot' }, s)),
  };
}

const arbSet = fc.uniqueArray(fc.integer({ min: 0, max: 8 }), { minLength: 0, maxLength: 9 });

describe('operadores conjuntistas', () => {
  it('I36 · la semántica de conjuntos es la de la teoría de conjuntos', () => {
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const B = new Set(b);
      const u = getTernary('SET_UNION').combine(A, B);
      const n = getTernary('SET_INTERSECT').combine(A, B);
      const x = getTernary('SET_XOR').combine(A, B);
      const d = getTernary('SET_DIFF').combine(A, B);

      // Identidades que definen las operaciones. Si alguna falla, el operador no es
      // lo que su nombre dice, y toda la explicación del ejercicio sería mentira.
      expect(u.size).toBe(A.size + B.size - n.size);
      expect([...n].every((v) => A.has(v) && B.has(v))).toBe(true);
      expect([...x].every((v) => A.has(v) !== B.has(v))).toBe(true);
      expect([...d].every((v) => A.has(v) && !B.has(v))).toBe(true);
      // XOR = (A∖B) ∪ (B∖A)
      const dr = getTernary('SET_DIFF').combine(B, A);
      expect(setsEqual(x, new Set([...d, ...dr]))).toBe(true);
    }), { numRuns: 400 });
  });

  it('I37 · con solape propio, las cuatro relaciones dan resultados distintos', () => {
    // Es la condición que el muestreador impone a cada fila, y de la que depende
    // que la evidencia identifique CUÁL de las cuatro relaciones es la del ítem.
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const B = new Set(b);
      const inter = [...A].filter((v) => B.has(v)).length;
      fc.pre(inter > 0 && inter < A.size && inter < B.size);

      const results = ternaryOperators().map((op) => [...op.combine(A, B)].sort((x, y) => x - y).join(','));
      expect(new Set(results).size).toBe(results.length);
    }), { numRuns: 500 });
  });

  it('I38 · sin solape propio, unión y XOR son indistinguibles', () => {
    // El caso que la condición anterior existe para evitar: si los operandos son
    // disjuntos, el ítem no puede decidir entre dos lecturas y es defectuoso.
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const B = new Set(b.filter((v) => !A.has(v)));
      const u = getTernary('SET_UNION').combine(A, B);
      const x = getTernary('SET_XOR').combine(A, B);
      expect(setsEqual(u, x)).toBe(true);
    }), { numRuns: 200 });
  });

  it('ternaryHolds verifica la relación sobre celdas, no sobre conjuntos sueltos', () => {
    const a = cell([0, 1, 4]);
    const b = cell([1, 4, 8]);
    const xor = cell([0, 8]);
    expect(ternaryHolds(getTernary('SET_XOR'), a, b, xor)).toBe(true);
    expect(ternaryHolds(getTernary('SET_UNION'), a, b, xor)).toBe(false);
    expect(slotsOf(xor)).toEqual(new Set([0, 8]));
  });

  it('el solver recupera la relación que construyó el tablero, sin ver el ADN', () => {
    const family = getFamily('setgrid');
    let checked = 0;

    for (let i = 0; i < 120 && checked < 25; i++) {
      const sp = sampleSetProgram(makeRng(`t-${i}`).derive('program'), {
        family, targetDifficulty: 6, maxItems: 3,
      });
      if (sp === null) continue;
      const built = family.build(sp.program);
      if (!built.ok) continue;

      const exp = explainBoard(built.value, family, built.value[0]!.layout);
      expect(exp.explainable).toBe(true);
      expect(exp.mode).toBe('ternary');
      // La lectura hallada es LA del generador: si el solver encontrara otra más
      // barata que también explicara el tablero, el ítem sería ambiguo y el
      // muestreador tendría un defecto.
      expect(exp.channels[0]?.opId).toBe(sp.program.ternary?.op);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('quitar una posición de la clave rompe la relación en su carril', () => {
    const family = getFamily('setgrid');
    const sp = sampleSetProgram(makeRng('break').derive('program'), {
      family, targetDifficulty: 6, maxItems: 3,
    });
    expect(sp).not.toBeNull();
    const built = family.build(sp!.program);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const board = built.value;
    const key = board[8] as Scene;
    expect(key.items.length).toBeGreaterThan(0);

    const broken: Scene = { ...key, items: key.items.slice(1) };
    const op = getTernary(sp!.program.ternary!.op);
    expect(ternaryHolds(op, board[6] as Scene, board[7] as Scene, broken)).toBe(false);
  });
});
