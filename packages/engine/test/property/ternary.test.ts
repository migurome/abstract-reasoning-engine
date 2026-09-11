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
import { canonicalKey } from '../../src/core/canonical.js';
import { getFamily } from '../../src/families/registry.js';
import { makeRng } from '../../src/core/rng.js';
import { sampleTernaryProgram } from '../../src/generate/sampler.js';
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
  /**
   * Posiciones que un operador deja en la tercera celda, o `null` si la relación no
   * es REPRESENTABLE sobre esta rejilla. `null` no significa «resultado vacío»:
   * significa que no hay figura que enseñar, ni vacía ni llena.
   */
  function resultOf(
    id: Parameters<typeof getTernary>[0], a: readonly number[], b: readonly number[],
  ): Set<number> | null {
    const r = getTernary(id).derive(cell(a), cell(b));
    return r === null ? null : slotsOf(r);
  }

  it('I36 · la semántica de conjuntos es la de la teoría de conjuntos', () => {
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const B = new Set(b);
      const u = resultOf('SET_UNION', a, b);
      const n = resultOf('SET_INTERSECT', a, b);
      const x = resultOf('SET_XOR', a, b);
      const d = resultOf('SET_DIFF', a, b);
      // Se comprueban las identidades donde las cuatro relaciones son
      // representables, que es el dominio en el que el generador las usa.
      fc.pre(u !== null && n !== null && x !== null && d !== null);

      // Identidades que definen las operaciones. Si alguna falla, el operador no es
      // lo que su nombre dice, y toda la explicación del ejercicio sería mentira.
      expect(u.size).toBe(A.size + B.size - n.size);
      expect([...n].every((v) => A.has(v) && B.has(v))).toBe(true);
      expect([...x].every((v) => A.has(v) !== B.has(v))).toBe(true);
      expect([...d].every((v) => A.has(v) && !B.has(v))).toBe(true);
      // XOR = (A∖B) ∪ (B∖A)
      const dr = resultOf('SET_DIFF', b, a);
      fc.pre(dr !== null);
      expect(setsEqual(x, new Set([...d, ...dr]))).toBe(true);
    }), { numRuns: 800 });
  });

  it('la relación se abstiene cuando no hay figura que enseñar', () => {
    // Ni vacía ni completa: en la primera no hay nada que mirar, y en la segunda no
    // hay nada que FALTE, así que dos celdas llenas son indistinguibles por más que
    // sus operandos difieran. `null` es la respuesta honesta, no una celda inventada.
    expect(getTernary('SET_INTERSECT').derive(cell([0, 1]), cell([2, 3]))).toBeNull();
    const todos = Array.from({ length: 9 }, (_, i) => i);
    expect(getTernary('SET_UNION').derive(cell(todos.slice(0, 5)), cell(todos.slice(4)))).toBeNull();
  });

  it('I37 · con solape propio, las cuatro relaciones dan resultados distintos', () => {
    // Es la condición que el muestreador impone a cada fila, y de la que depende
    // que la evidencia identifique CUÁL de las cuatro relaciones es la del ítem.
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const B = new Set(b);
      const inter = [...A].filter((v) => B.has(v)).length;
      fc.pre(inter > 0 && inter < A.size && inter < B.size);

      // Sólo los conjuntistas: los aritméticos hablan del NÚMERO de elementos, no
      // de qué huecos ocupan, así que no compiten en esta comparación.
      const sets = ternaryOperators().filter((op) => op.id.startsWith('SET_'));
      const results = sets.map((op) => resultOf(op.id, a, b));
      fc.pre(results.every((r) => r !== null));
      const keys = results.map((r) => [...(r as Set<number>)].sort((x, y) => x - y).join(','));
      expect(new Set(keys).size).toBe(keys.length);
    }), { numRuns: 500 });
  });

  it('I38 · sin solape propio, unión y XOR son indistinguibles', () => {
    // El caso que la condición anterior existe para evitar: si los operandos son
    // disjuntos, el ítem no puede decidir entre dos lecturas y es defectuoso.
    fc.assert(fc.property(arbSet, arbSet, (a, b) => {
      const A = new Set(a);
      const bb = b.filter((v) => !A.has(v));
      const u = resultOf('SET_UNION', a, bb);
      const x = resultOf('SET_XOR', a, bb);
      fc.pre(u !== null && x !== null);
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
      const sp = sampleTernaryProgram(makeRng(`t-${i}`).derive('program'), {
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
    const sp = sampleTernaryProgram(makeRng('break').derive('program'), {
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

  // ── Aritméticos ───────────────────────────────────────────────────────────

  const ROW = { kind: 'row', n: 7 } as const;
  const row = (k: number): Scene => ({
    layout: ROW,
    items: Array.from({ length: k }, (_, i) => makeItem(`r${i}`, { kind: 'dot' }, i)),
  });

  it('I47 · la suma y la resta lo son del NÚMERO de elementos', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 6 }), (a, b) => {
      const add = getTernary('COMBINE_ADD').derive(row(a), row(b));
      expect(add === null ? null : add.items.length).toBe(a + b <= 7 ? a + b : null);

      const sub = getTernary('COMBINE_SUB').derive(row(a), row(b));
      expect(sub === null ? null : sub.items.length).toBe(a - b >= 1 ? a - b : null);
    }), { numRuns: 200 });
  });

  it('I48 · el resultado se rellena por orden, o la regla no determinaría la figura', () => {
    // «Tantos elementos como las dos primeras juntas» fija el CUÁNTOS, no el DÓNDE.
    // Sin una disposición convenida, cualquier colocación con ese número cumpliría
    // el enunciado y habría varias opciones igual de defendibles.
    const r = getTernary('COMBINE_ADD').derive(row(2), row(3));
    expect(r).not.toBeNull();
    expect((r as Scene).items.map((i) => i.slot)).toEqual([0, 1, 2, 3, 4]);
  });

  it('I49 · una relación de conteo no distingue dos colocaciones del mismo número', () => {
    // Es la razón por la que los distractores de una familia aritmética NO pueden
    // conservar el cardinal: serían opciones que el enunciado no descarta.
    const cinco = row(5);
    const cincoConHueco: Scene = {
      layout: ROW,
      items: [0, 1, 2, 3, 5].map((slot, i) => makeItem(`x${i}`, { kind: 'dot' }, slot)),
    };
    expect(cinco.items.length).toBe(cincoConHueco.items.length);
    // El motor SÍ las distingue por clave canónica; la lógica enunciada, no.
    expect(canonicalKey(cinco)).not.toBe(canonicalKey(cincoConHueco));
  });

  it('los aritméticos y los conjuntistas no compiten entre sí', () => {
    // Cada clase tiene sus propias rivales: quien resuelve un ítem de conteo prueba
    // a sumar y a restar, no a intersecar posiciones.
    const kinds = new Set(ternaryOperators().map((o) => o.kind));
    expect(kinds).toEqual(new Set(['set', 'count']));
    expect(ternaryOperators().filter((o) => o.kind === 'count').map((o) => o.id))
      .toEqual(['COMBINE_ADD', 'COMBINE_SUB']);
  });
});
