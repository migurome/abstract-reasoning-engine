/**
 * Búsqueda por iluminación (doc 05.5, I50-I54).
 *
 * El test que de verdad importa es I52: **el banco que sale de iluminar es más
 * variado que el que sale de muestrear con el mismo presupuesto**. Es la única
 * razón para haber sustituido un algoritmo que funcionaba, así que si deja de ser
 * cierta, la fase entera deja de estar justificada y este test debe decirlo.
 *
 * ── CÓMO ESTABA MAL MEDIDO ──────────────────────────────────────────────────
 *
 * I52 contaba, hasta la fase 13, las celdas TOCADAS a lo largo de la ejecución. No
 * es lo que afirma la fase 10. Un banco se lleva un número fijo de ejercicios, y lo
 * que importa es cuántos tipos distintos hay ENTRE ESOS: el muestreo con rechazo
 * toca muchas celdas porque hace muchos intentos, pero entrega repetidos, porque
 * nada le impide devolver ocho veces la misma combinación de reglas. El archivo, en
 * cambio, entrega uno por celda por construcción.
 *
 * La diferencia no era académica: con la medida vieja, en `series` el muestreo
 * tocaba 50 celdas y la iluminación 44 — el test habría dicho que la fase 10 no se
 * justifica. Con la medida correcta, de 40 ejercicios entregados el muestreo trae
 * 27 tipos y la iluminación 40, y el tipo más repetido baja del 13 % al 8 %. En
 * `grid3x3`, de 22 a 40 tipos y del 13 % al 5 %.
 *
 * Conviene decir cómo se descubrió, porque el orden importa: la medida vieja empezó
 * a fallar al corregir dos hipótesis demasiado laxas del solver (ver `admissible`).
 * Rechazar menos favorece al muestreo con rechazo más que a la iluminación —que
 * parte de un ejemplar ya válido y por eso sufre menos cuando las puertas son
 * duras—, así que parte del margen que I52 medía venía de un defecto. Lo que se
 * revisó entonces fue el ESTADÍSTICO, no el umbral, y la conclusión aguanta en las
 * dos familias y en los dos presupuestos probados.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate, generateFrom } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { mutate } from '../../src/generate/mutate.js';
import { archiveExercises, describe as descriptorOf, illuminate } from '../../src/generate/illuminate.js';
import { allFamilies, getFamily } from '../../src/families/registry.js';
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

  it('I52 · el banco que ENTREGA la iluminación es más variado que el del muestreo', () => {
    // Presupuesto real de siembra del banco (`bank.ts`), no uno de laboratorio: la
    // comparación tiene que hacerse donde el sistema opera.
    const BUDGET = 250;
    // Lo que un banco se lleva de una familia. La cifra importa: la propiedad es
    // sobre los ejercicios ENTREGADOS, no sobre los vistos por el camino.
    const ENTREGA = 40;

    /** Cuota del tipo de regla más repetido entre los entregados. */
    const concentracion = (items: readonly Exercise[]): number => {
      const counts = new Map<string, number>();
      for (const e of items) {
        const s = descriptorOf(e).signature;
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
      return Math.max(0, ...counts.values()) / Math.max(1, items.length);
    };

    for (const family of ['series', 'grid3x3'] as FamilyId[]) {
      let tiposMuestreo = 0;
      let tiposLuz = 0;

      // Dos semillas. Con una sola, el recuento de tipos entregados resultó tener
      // una varianza enorme —en `series`, 26, 40, 42 y 37 celdas según la semilla—
      // y el test decidía sobre el azar tanto como sobre el algoritmo.
      for (const s of ['vs', 'b2']) {
        const muestreo: Exercise[] = [];
        for (let i = 0; i < BUDGET; i++) {
          const r = generate(`${s}:${family}:${i}`, {
            ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1,
          });
          if (r.ok) muestreo.push(r.value);
        }

        const ill = illuminate(`${s}:${family}`, BUDGET, { ...DEFAULT_CONFIG, family });
        expect(ill.stats.evaluated).toBeLessThanOrEqual(BUDGET);

        const delMuestreo = muestreo.slice(0, ENTREGA);
        const deLaLuz = archiveExercises(ill).slice(0, ENTREGA);
        expect(deLaLuz.length).toBe(ENTREGA);

        tiposMuestreo += new Set(delMuestreo.map(cellOf)).size;
        tiposLuz += new Set(deLaLuz.map(cellOf)).size;

        // LA AFIRMACIÓN PRINCIPAL, y la que el doc 10 nombró desde el principio:
        // ninguna combinación de reglas debe acaparar el banco (riesgo R9). Es una
        // proporción, así que no depende del tamaño del archivo, y se cumple en
        // todas las semillas y familias medidas — incluida la que pierde en
        // recuento de tipos.
        const cLuz = concentracion(deLaLuz);
        const cMuestreo = concentracion(delMuestreo);
        expect(
          cLuz,
          `${family}/${s}: el tipo más repetido ocupa el ${(cLuz * 100).toFixed(0)} % del banco ` +
          `iluminado y el ${(cMuestreo * 100).toFixed(0)} % del muestreado; si esto deja de ` +
          'cumplirse, la fase 10 ya no está justificada',
        ).toBeLessThan(cMuestreo);
      }

      expect(
        tiposLuz,
        `${family}: sumando las dos semillas, de ${ENTREGA} entregados la iluminación trae ` +
        `${tiposLuz} tipos distintos y el muestreo ${tiposMuestreo}`,
      ).toBeGreaterThan(tiposMuestreo);
    }
  });

  it('I64 · iluminar TERMINA y da archivo en todas las familias', () => {
    // Parece trivial y no lo es: una mutación inaplicable no gasta presupuesto —a
    // propósito, para que la comparación con el muestreo sea justa— y eso convierte
    // «ninguna mutación es aplicable» en un bucle infinito. Pasó de verdad: la
    // familia del intruso no tenía mutaciones escritas, `mutate` devolvía `null`
    // siempre y `ensureBank` se colgaba al arrancar la aplicación, sin error y sin
    // salida. Es el peor modo de fallo posible y llevaba latente desde la fase 10.
    //
    // El test recorre TODAS las familias del registro, no una lista escrita aquí:
    // la siguiente familia que se añada queda cubierta sin que nadie se acuerde.
    for (const f of allFamilies()) {
      const t0 = Date.now();
      const r = illuminate(`term-${f.id}`, 60, { ...DEFAULT_CONFIG, family: f.id });
      const ms = Date.now() - t0;

      expect(r.stats.evaluated, `${f.id} no evaluó nada`).toBeGreaterThan(0);
      expect(r.stats.cells, `${f.id} no llenó ninguna celda del archivo`).toBeGreaterThan(0);
      expect(ms, `${f.id} tardó ${ms} ms con presupuesto 60`).toBeLessThan(30000);

      // Y la FIRMA tiene que decir algo. Una clase de programa sin rama en
      // `describe` cae en el caso serial, donde `bindings` está vacío, y todos sus
      // ejercicios comparten la firma vacía: acaban en la misma celda del mapa y
      // el archivo deja de distinguirlos. Pasó con las instrucciones y volvió a
      // pasar con el intruso, las dos veces en silencio, así que aquí queda fijado.
      for (const e of archiveExercises(r).slice(0, 3)) {
        expect(descriptorOf(e).signature, `${f.id} produce ejercicios con firma vacía`).not.toBe('');
      }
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
