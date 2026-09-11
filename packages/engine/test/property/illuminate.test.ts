/**
 * Búsqueda por iluminación (doc 05.5, I50-I54).
 *
 * El test que de verdad importa es I52: **la iluminación cubre más tipos distintos
 * que el muestreo con rechazo al mismo presupuesto**. Es la única razón para haber
 * sustituido un algoritmo que funcionaba, así que si deja de ser cierta, la fase
 * entera deja de estar justificada y este test debe decirlo.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate, generateFrom } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { mutate } from '../../src/generate/mutate.js';
import { archiveExercises, describe as descriptorOf, illuminate } from '../../src/generate/illuminate.js';
import { getFamily } from '../../src/families/registry.js';
import { makeRng } from '../../src/core/rng.js';
import type { FamilyId } from '../../src/families/types.js';

function firstExercise(family: FamilyId): Exercise {
  for (let i = 0; i < 300; i++) {
    const r = generate(`ill:${family}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: 6 });
    if (r.ok) return r.value;
  }
  throw new Error(`sin ejercicios de ${family}`);
}

const cellOf = (e: Exercise): string => {
  const d = descriptorOf(e);
  return `${d.difficulty}|${d.rules}|${d.signature}`;
};

describe('iluminación', () => {
  it('I50 · mutar conserva el parentesco: cambia una cosa, no el ejercicio entero', () => {
    // Es la propiedad que justifica mutar el PROGRAMA y no la seed. Sin localidad,
    // partir de un buen ejemplar no sirve de nada y esto sería sorteo con otro
    // nombre, más caro que el muestreo directo.
    const family = getFamily('grid3x3');
    const parent = firstExercise('grid3x3');
    const rng = makeRng('mut').derive('x');

    let comparadas = 0;
    for (let i = 0; i < 200 && comparadas < 30; i++) {
      const m = mutate(parent.program, rng, family);
      if (m === null) continue;
      comparadas += 1;

      const antes = parent.program.bindings;
      const ahora = m.program.bindings;
      // Una mutación toca una regla, o añade o quita una. Nunca reescribe el
      // programa: la diferencia de tamaño no pasa de uno.
      expect(Math.abs(ahora.length - antes.length)).toBeLessThanOrEqual(1);

      if (ahora.length === antes.length) {
        const distintas = ahora.filter((b, k) => JSON.stringify(b) !== JSON.stringify(antes[k])).length;
        expect(distintas).toBeLessThanOrEqual(1);
      }
    }
    expect(comparadas).toBeGreaterThan(0);
  });

  it('I51 · el mismo programa y la misma seed dan el mismo ejercicio', () => {
    // El ADN reproducible pasa a ser el PROGRAMA más la seed, no la seed sola: un
    // ejercicio del archivo viene de mutaciones que la seed no reconstruye. Ambos
    // se guardan en la base, así que la propiedad se conserva — pero es otra.
    const e = firstExercise('series');
    const a = generateFrom(e.program, e.config, e.seed);
    const b = generateFrom(e.program, e.config, e.seed);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.value.contentHash).toBe(b.value.contentHash);
      expect(a.value.contentHash).toBe(e.contentHash);
      expect(a.value.keyIndex).toBe(e.keyIndex);
    }
  });

  it('I52 · ilumina más tipos distintos que el muestreo con rechazo, a igual presupuesto', () => {
    const BUDGET = 260;

    for (const family of ['series', 'grid3x3'] as FamilyId[]) {
      // Muestreo con rechazo, barriendo la dificultad igual que hace la siembra.
      const rechazo = new Set<string>();
      for (let i = 0; i < BUDGET; i++) {
        const r = generate(`vs:${family}:${i}`, {
          ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1,
        });
        if (r.ok) rechazo.add(cellOf(r.value));
      }

      const ill = illuminate(`vs:${family}`, BUDGET, { ...DEFAULT_CONFIG, family });
      expect(ill.stats.evaluated).toBeLessThanOrEqual(BUDGET);

      expect(
        ill.stats.cells,
        `${family}: la iluminación cubrió ${ill.stats.cells} celdas y el rechazo ${rechazo.size}; ` +
        'si esto deja de cumplirse, la fase 10 ya no está justificada',
      ).toBeGreaterThan(rechazo.size);
    }
  });

  it('I53 · el archivo no guarda dos veces el mismo ejercicio', () => {
    const r = illuminate('dup', 200, { ...DEFAULT_CONFIG, family: 'grid3x3' });
    const hashes = archiveExercises(r).map((e) => e.contentHash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('I54 · vaciar el archivo en abanico conserva la cobertura', () => {
    // El orden importa tanto como el contenido: quien consume el archivo se queda
    // con los primeros N. Ordenarlo por calidad concentraba esos N en unas pocas
    // celdas y tiraba por tierra la cobertura recién conseguida.
    const r = illuminate('fan', 300, { ...DEFAULT_CONFIG, family: 'grid3x3' });
    const ex = archiveExercises(r);
    expect(ex.length).toBeGreaterThan(10);

    // Los primeros tantos como celdas deben tocar tantas celdas como sea posible.
    const primeros = ex.slice(0, Math.min(r.stats.cells, 15));
    const tocadas = new Set(primeros.map(cellOf));
    expect(tocadas.size).toBe(primeros.length);
  });

  it('I55 · vaciar el archivo reparte las dificultades, no las entrega por bloques', () => {
    // I54 comprueba que el vaciado conserva la cobertura de CELDAS; esto comprueba
    // lo mismo en el eje de la DIFICULTAD, que es por donde se coló el fallo. El
    // orden anterior ordenaba por lo extremo del nivel, así que entregaba todos los
    // de nivel 1, luego todos los de 10, luego los de 2… y un banco de quince se
    // quedaba sin nada en el medio: `grid3x3` guardaba 1 de nivel 3, 6 de 9 y 8 de
    // 10, con veintitrés ejemplares de nivel 5 sin usar en el archivo.
    const r = illuminate('spread', 300, { ...DEFAULT_CONFIG, family: 'grid3x3' });
    const ex = archiveExercises(r);
    const niveles = new Set(ex.map((e) => e.quality.difficulty));
    expect(niveles.size).toBeGreaterThan(2);

    // La garantía del reparto: los primeros k tocan tantos niveles como sea posible.
    for (const k of [5, 10, 15]) {
      const primeros = ex.slice(0, k);
      const tocados = new Set(primeros.map((e) => e.quality.difficulty));
      expect(
        tocados.size,
        `los primeros ${k} ejercicios sólo cubren ${tocados.size} niveles de dificultad ` +
        `de los ${niveles.size} que hay en el archivo`,
      ).toBe(Math.min(k, niveles.size));
    }
  });

  it('cada ejercicio del archivo sigue pasando todas las puertas', () => {
    // Los ejemplares llegan por mutación, no por muestreo, pero se validan igual.
    const r = illuminate('gate', 200, { ...DEFAULT_CONFIG, family: 'series' });
    for (const e of archiveExercises(r)) {
      expect(e.solve.verdict).toBe('UNIQUE');
      expect(e.options.filter((o) => o.isKey)).toHaveLength(1);
    }
  });
});
