/**
 * Gauntlet (doc 11.3): miles de ejercicios aleatorios, cero violaciones de las
 * invariantes I22-I30.
 *
 * Se afirman DOS cosas, no una: cero violaciones Y una tasa de aceptación
 * razonable. Un generador que lo rechace todo pasaría trivialmente la primera.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate, generateBatch } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { canonicalKey } from '../../src/core/canonical.js';
import { buildElimination } from '../../src/quality/elimination.js';
import { checkAnticues } from '../../src/quality/anticue.js';
import { solveBoard } from '../../src/solve/solver.js';
import { programExplainsAll } from '../../src/rules/apply.js';

interface Violation { seed: string; invariant: string; detail: string }

function checkInvariants(e: Exercise): Violation[] {
  const v: Violation[] = [];
  const add = (invariant: string, detail: string): void => {
    v.push({ seed: e.seed, invariant, detail });
  };

  const scenes = e.options.map((o) => o.scene);

  // I22 · exactamente una opción es la clave
  const keys = e.options.filter((o) => o.isKey).length;
  if (keys !== 1) add('I22', `${keys} claves`);
  if (e.options[e.keyIndex]?.isKey !== true) add('I22', 'keyIndex no apunta a la clave');

  // I23/I24 · la clave satisface todas las lógicas; ningún distractor lo hace
  const elim = buildElimination(e.cells, scenes, e.program);
  if (elim.fullySatisfying.length !== 1) {
    add('I24', `${elim.fullySatisfying.length} opciones satisfacen todas las lógicas`);
  } else if (elim.fullySatisfying[0] !== e.keyIndex) {
    add('I23', 'la que satisface todo no es la clave');
  }

  // I25 · las claves canónicas son distintas dos a dos
  if (new Set(scenes.map(canonicalKey)).size !== scenes.length) {
    add('I25', 'opciones estructuralmente idénticas');
  }

  // I27 · cada lógica elimina al menos una opción
  if (elim.decorativeBindings.length > 0) {
    add('I27', `lógicas decorativas: ${elim.decorativeBindings.join(',')}`);
  }

  // I28 · la clave no destaca por ningún rasgo superficial
  const anticue = checkAnticues(scenes, e.keyIndex);
  if (anticue.keySingletons.length > 0) {
    add('I28', `la clave es única en: ${anticue.keySingletons.join(', ')}`);
  }

  // I30 · el programa explica TODAS las transiciones, no sólo la última
  const full = [...e.cells, scenes[e.keyIndex]!];
  if (!programExplainsAll(e.program, full)) add('I30', 'el programa no explica todas las transiciones');

  // G5 revalidado de forma independiente
  const solved = solveBoard(e.cells, scenes, e.keyIndex, 3);
  if (solved.verdict !== 'UNIQUE') add('G5', `veredicto ${solved.verdict}`);

  // I29 · reproducibilidad por seed
  const again = generate(e.seed, e.config);
  if (!again.ok) add('I29', 'no reproduce');
  else if (again.value.contentHash !== e.contentHash) add('I29', 'hash de contenido distinto');

  return v;
}

describe('gauntlet de generación', () => {
  const LEVELS = [2, 4, 6, 8, 10];

  for (const difficulty of LEVELS) {
    it(`dificultad ${difficulty}: sin violaciones y con tasa de aceptación viable`, () => {
      const { exercises, stats } = generateBatch(
        `gauntlet-d${difficulty}`, 40, { ...DEFAULT_CONFIG, targetDifficulty: difficulty },
      );

      const violations = exercises.flatMap(checkInvariants);

      // Informe legible en consola: la telemetría de rechazos es un activo,
      // no ruido (doc 05.3).
      const rate = ((stats.accepted / stats.attempted) * 100).toFixed(1);
      const top = Object.entries(stats.rejections).sort((a, b) => b[1] - a[1]).slice(0, 5);
      console.log(
        `  d=${difficulty}  aceptados ${stats.accepted}/${stats.attempted} (${rate}%)  ` +
        `rechazos: ${top.map(([k, n]) => `${k}=${n}`).join(' ')}`,
      );

      expect(violations).toEqual([]);
      expect(stats.accepted).toBeGreaterThan(0);
    });
  }

  it('la tasa de aceptación global está en un rango sano (ni laxa ni estéril)', () => {
    const { stats } = generateBatch('gauntlet-rate', 100, DEFAULT_CONFIG);
    const rate = stats.accepted / stats.attempted;
    console.log(`  tasa global: ${(rate * 100).toFixed(1)}%`);

    // Demasiado alta implica que alguna puerta no está haciendo su trabajo;
    // demasiado baja, que el muestreo es malo (doc 12.5).
    expect(rate).toBeGreaterThan(0.02);
    expect(rate).toBeLessThan(0.95);
  });

  it('I29 · la misma seed reproduce el ejercicio exactamente', () => {
    for (let i = 0; i < 50; i++) {
      const a = generate(`repro:${i}`, DEFAULT_CONFIG);
      const b = generate(`repro:${i}`, DEFAULT_CONFIG);
      expect(a.ok).toBe(b.ok);
      if (a.ok && b.ok) {
        expect(b.value.contentHash).toBe(a.value.contentHash);
        expect(b.value.keyIndex).toBe(a.value.keyIndex);
        expect(b.value.cells.map(canonicalKey)).toEqual(a.value.cells.map(canonicalKey));
      }
    }
  });

  it('seeds distintas producen ejercicios distintos', () => {
    const { exercises } = generateBatch('variety', 25, DEFAULT_CONFIG);
    const hashes = new Set(exercises.map((e) => e.contentHash));
    expect(hashes.size).toBeGreaterThan(exercises.length * 0.8);
  });
});
