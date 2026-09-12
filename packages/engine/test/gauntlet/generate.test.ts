/**
 * Gauntlet (doc 11.3): miles de ejercicios aleatorios, cero violaciones de las
 * invariantes I22-I30, en TODAS las familias.
 *
 * Se afirman dos cosas, no una: cero violaciones Y una tasa de aceptación
 * razonable. Un generador que lo rechace todo pasaría trivialmente la primera.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate, generateBatch } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { canonicalKey } from '../../src/core/canonical.js';
import { buildElimination } from '../../src/quality/elimination.js';
import { checkAnticues, governedFeatures } from '../../src/quality/anticue.js';
import { solveBoard, solveIntruder } from '../../src/solve/solver.js';
import { programExplainsAll } from '../../src/rules/apply.js';
import { allFamilies, getFamily } from '../../src/families/registry.js';
import type { FamilyId } from '../../src/families/types.js';
import type { Scene } from '../../src/core/scene.js';
import { getTernary, ternaryHolds } from '../../src/rules/ternary.js';

interface Violation { seed: string; family: string; invariant: string; detail: string }

function checkInvariants(e: Exercise): Violation[] {
  const v: Violation[] = [];
  const family = getFamily(e.familyId);
  const add = (invariant: string, detail: string): void => {
    v.push({ seed: e.seed, family: e.familyId, invariant, detail });
  };

  const scenes = e.options.map((o) => o.scene);
  // Tablero con la clave puesta en su sitio.
  const board = e.cells.map((c, i) => (i === e.unknownIndex ? (scenes[e.keyIndex] as Scene) : c));

  // I22 · exactamente una opción es la clave
  const nKeys = e.options.filter((o) => o.isKey).length;
  if (nKeys !== 1) add('I22', `${nKeys} claves`);
  if (e.options[e.keyIndex]?.isKey !== true) add('I22', 'keyIndex no apunta a la clave');

  // I23/I24 · la clave satisface todas las lógicas; ningún distractor lo hace
  const elim = buildElimination(e.cells, family, scenes, e.program);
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

  // I28 · la clave no destaca por ningún rasgo SUPERFICIAL. Los que la propia
  // lógica gobierna no lo son: si la regla es «cada casilla gana un elemento»,
  // contar no es un atajo, es resolver el ejercicio (doc 07.5).
  //
  // En un INTRUSO no se aplica, y no por comodidad: la clave destaca por
  // definición —destacar es lo que la hace clave— así que el test de singleton
  // preguntaría algo sin sentido. Lo que allí vigila esta invariante lo vigila G5,
  // que es más estricto: no basta con que ningún rasgo destaque, es que ningún
  // OTRO rasgo puede señalar a otra celda.
  if (family.questionKind !== 'intruder') {
    const anticue = checkAnticues(scenes, e.keyIndex, governedFeatures(e.program));
    if (anticue.keySingletons.length > 0) {
      add('I28', `la clave es única en: ${anticue.keySingletons.join(', ')}`);
    }
  }

  // I30 · el programa explica TODOS los carriles, no sólo el que lleva a la incógnita.
  // Para un programa conjuntista, «explicar» es que la relación se cumpla en las
  // tres filas: sin eso, las dos primeras no son demostraciones sino decorado.
  if (e.program.ternary !== undefined) {
    const t = e.program.ternary;
    const op = getTernary(t.op);
    const bad = family.lanes(t.axis).flatMap((lane, r) => {
      if (lane.length !== 3) return [r];
      const [i0, i1, i2] = lane as [number, number, number];
      const a = board[i0], b2 = board[i1], c = board[i2];
      const holds = a !== undefined && b2 !== undefined && c !== undefined && ternaryHolds(op, a, b2, c);
      return holds ? [] : [r];
    });
    if (bad.length > 0) add('I30', `la relación ${t.op} no se cumple en los carriles ${bad.join(',')}`);

    // I39 · todos los elementos son idénticos salvo en posición: si un ítem
    // conjuntista tuviera figuras distintas, invitaría a buscar reglas de atributo
    // inexistentes.
    const shapes = new Set(board.flatMap((c) => c.items.map((i) => `${i.glyph.kind}/${i.attrs.size}/${i.attrs.tone}/${i.attrs.fill}`)));
    if (shapes.size > 1) add('I39', `el tablero mezcla ${shapes.size} apariencias distintas`);
  } else if (!programExplainsAll(e.program, board, (axis) => family.lanes(axis))) {
    add('I30', 'el programa no explica todos los carriles');
  }

  // G5 revalidado de forma independiente, con la pregunta que corresponda: en un
  // intruso se QUITA la opción del conjunto en vez de sustituir una incógnita.
  const solved = family.questionKind === 'intruder'
    ? solveIntruder(e.cells, family, scenes, e.keyIndex)
    : solveBoard(e.cells, family, scenes, e.keyIndex);
  if (solved.verdict !== 'UNIQUE') add('G5', `veredicto ${solved.verdict}`);

  // I29 · reproducibilidad por seed
  const again = generate(e.seed, e.config);
  if (!again.ok) add('I29', 'no reproduce');
  else if (again.value.contentHash !== e.contentHash) add('I29', 'hash de contenido distinto');

  return v;
}

describe('gauntlet de generación', () => {
  const FAMILIES: FamilyId[] = [
    'series', 'missing_middle', 'grid2x2', 'grid3x3', 'analogy', 'setgrid', 'countgrid',
    'odd_one_out',
  ];

  for (const familyId of FAMILIES) {
    it(`familia ${familyId}: sin violaciones en ningún nivel de dificultad`, () => {
      const violations: Violation[] = [];
      let accepted = 0;
      let attempted = 0;
      const reasons: Record<string, number> = {};

      for (const difficulty of [2, 4, 6, 8, 10]) {
        const { exercises, stats } = generateBatch(
          `gauntlet-${familyId}-d${difficulty}`, 12,
          { ...DEFAULT_CONFIG, family: familyId, targetDifficulty: difficulty },
        );
        violations.push(...exercises.flatMap(checkInvariants));
        accepted += stats.accepted;
        attempted += stats.attempted;
        for (const [k, n] of Object.entries(stats.rejections)) reasons[k] = (reasons[k] ?? 0) + n;
      }

      const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 4);
      console.log(
        `  ${familyId.padEnd(8)} aceptados ${accepted}/${attempted} ` +
        `(${((accepted / attempted) * 100).toFixed(1)}%)  ${top.map(([k, n]) => `${k}=${n}`).join(' ')}`,
      );

      expect(violations).toEqual([]);
      expect(accepted).toBeGreaterThan(0);
    });
  }

  it('todas las familias declaran carriles coherentes con su tablero', () => {
    for (const f of allFamilies()) {
      expect(f.axes.length).toBeGreaterThan(0);
      for (const axis of f.axes) {
        const lanes = f.lanes(axis);
        expect(lanes.length).toBeGreaterThan(0);
        // Todo índice de carril debe estar dentro del tablero.
        for (const lane of lanes) {
          for (const i of lane) {
            expect(i).toBeGreaterThanOrEqual(0);
            expect(i).toBeLessThan(f.cellCount);
          }
        }
        // Cada casilla aparece exactamente una vez entre los carriles de un eje.
        const flat = lanes.flat().sort((a, b) => a - b);
        expect(flat).toEqual(Array.from({ length: f.cellCount }, (_, i) => i));
      }
      // Algún carril tiene que CONTENER la incógnita con al menos una celda antes,
      // o no habría desde dónde predecir. Antes se exigía que el carril TERMINARA
      // en ella, que era lo mismo mientras la incógnita fue siempre la última
      // casilla; `missing_middle` la pone dentro y lo que importa es que tenga
      // predecesor, no que cierre el carril.
      //
      // Una familia de INTRUSO no tiene incógnita: la respuesta es una celda a la
      // vista. La condición no se le aplica, y decirlo así —mirando qué pregunta
      // la familia, no cómo se llama— es lo que permite que la excepción no sea
      // un caso especial escondido.
      if (f.questionKind === 'intruder') {
        expect(f.unknownIndex, `${f.id} declara incógnita sin tenerla`).toBeLessThan(0);
        continue;
      }
      const hasPredecessor = f.axes.some((axis) =>
        f.lanes(axis).some((lane) => lane.indexOf(f.unknownIndex) > 0),
      );
      expect(hasPredecessor, `${f.id} no tiene ningún carril donde predecir la incógnita`).toBe(true);
    }
  });

  it('la tasa de aceptación global está en un rango sano (ni laxa ni estéril)', () => {
    const { stats } = generateBatch('gauntlet-rate', 60, DEFAULT_CONFIG);
    const rate = stats.accepted / stats.attempted;
    console.log(`  tasa global (series): ${(rate * 100).toFixed(1)}%`);
    expect(rate).toBeGreaterThan(0.02);
    expect(rate).toBeLessThan(0.95);
  });

  it('I29 · la misma seed reproduce el ejercicio exactamente, en toda familia', () => {
    for (const familyId of FAMILIES) {
      for (let i = 0; i < 20; i++) {
        const cfg = { ...DEFAULT_CONFIG, family: familyId };
        const a = generate(`repro:${i}`, cfg);
        const b = generate(`repro:${i}`, cfg);
        expect(a.ok).toBe(b.ok);
        if (a.ok && b.ok) {
          expect(b.value.contentHash).toBe(a.value.contentHash);
          expect(b.value.keyIndex).toBe(a.value.keyIndex);
          expect(b.value.cells.map(canonicalKey)).toEqual(a.value.cells.map(canonicalKey));
        }
      }
    }
  });

  it('seeds distintas producen ejercicios distintos', () => {
    const { exercises } = generateBatch('variety', 25, DEFAULT_CONFIG);
    const hashes = new Set(exercises.map((e) => e.contentHash));
    expect(hashes.size).toBeGreaterThan(exercises.length * 0.8);
  });
});
