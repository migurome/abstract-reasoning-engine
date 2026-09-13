/**
 * El intruso: la condición que el doc 04 pedía y las puertas que la sostienen.
 *
 * Esta familia acepta el 77 % de lo que intenta, y eso por sí solo es una señal de
 * alarma según el propio criterio del proyecto (doc 12.5): si casi todo pasa, lo
 * más probable es que alguna puerta haya dejado de mirar. Aquí la explicación es
 * la misma que en `setgrid` —el muestreador construye tableros que ya cumplen, en
 * vez de sortear y rezar— pero eso no se puede afirmar razonando. Se afirma
 * ROMPIENDO un tablero sano y comprobando que la puerta lo caza.
 *
 * I61 · G5 caza un segundo criterio. Es LA puerta de esta familia: el doc 04 dice
 *       que la validación debe comprobar que ningún otro predicado señala a otra
 *       celda, y es una condición más dura que la de las demás familias.
 * I62 · G1 caza un programa que afirma un criterio que el tablero no cumple. Sin
 *       ella, un ítem podría salir con una derivación que habla de otra cosa.
 * I63 · La derivación cita el criterio DECLARADO, no el más barato que se halle.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate, generateFrom } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { getFamily } from '../../src/families/registry.js';
import { readIntruders, CELL_FEATURES } from '../../src/rules/invariant.js';
import { solveIntruder } from '../../src/solve/solver.js';
import { LOCALES, type LocalizedText } from '../../src/core/i18n.js';
import { setChannel } from '../../src/core/channels.js';
import type { Scene } from '../../src/core/scene.js';

function intrusos(wanted: number): Exercise[] {
  const out: Exercise[] = [];
  for (let d = 1; d <= 10 && out.length < wanted; d++) {
    for (let i = 0; i < 120 && out.length < wanted; i++) {
      const r = generate(`int:${d}:${i}`, {
        ...DEFAULT_CONFIG, family: 'odd_one_out', targetDifficulty: d,
      });
      if (r.ok) out.push(r.value);
    }
  }
  return out;
}

describe('el intruso', () => {
  it('I61 · G5 caza un segundo criterio que señala a otra celda', () => {
    const ejercicios = intrusos(20);
    expect(ejercicios.length).toBeGreaterThan(10);

    const family = getFamily('odd_one_out');
    let rotos = 0;

    for (const e of ejercicios) {
      const scenes = e.options.map((o) => o.scene);
      expect(solveIntruder(e.cells, family, scenes, e.keyIndex).verdict).toBe('UNIQUE');

      // Se fabrica un SEGUNDO criterio a propósito: se iguala un canal ajeno al
      // criterial en las cinco celdas y luego se cambia en una que no es la clave.
      // Eso es exactamente un reparto 4-1, o sea otra lectura defendible que
      // señala a otra celda — el modo de fallo que esta familia tiene y las demás
      // no.
      //
      // Igualar antes de romper no es un adorno: si el tablero ya traía ruido en
      // ese canal, cambiar una celda deja tres valores distintos y eso no señala a
      // nadie. La primera versión de esta prueba se saltaba ese detalle y por eso
      // fallaba en los tableros con ruido, que son justo los difíciles.
      const canal = e.program.invariant?.feature === 'tono' ? 'size' : 'tone';
      const base = canal === 'tone' ? 1 : 2;
      const distinto = canal === 'tone' ? 2 : 4;
      const otro = (e.keyIndex + 1) % scenes.length;

      const trucadas = scenes.map((s, i) => ({
        ...s,
        items: s.items.map((it) => setChannel(it, canal, i === otro ? distinto : base)),
      }));

      const veredicto = solveIntruder(e.cells, family, trucadas, e.keyIndex).verdict;
      expect(
        veredicto,
        `${e.seed}: con dos celdas señalables el veredicto sigue siendo ${veredicto}`,
      ).not.toBe('UNIQUE');
      rotos += 1;
    }

    expect(rotos, 'no se pudo romper ningún tablero: la prueba no demuestra nada').toBeGreaterThan(5);
  });

  it('I62 · G1 caza un programa que declara un criterio que el tablero no cumple', () => {
    const ejercicios = intrusos(10);
    expect(ejercicios.length).toBeGreaterThan(3);

    let probados = 0;
    for (const e of ejercicios) {
      const inv = e.program.invariant;
      if (inv === undefined) continue;

      // Se cambia el rasgo DECLARADO por otro que el tablero no separa, sin tocar
      // las celdas. El ejercicio sigue siendo resoluble —G5 lo aprobaría— pero su
      // ADN miente, y la derivación saldría hablando de otra cosa.
      const miente = CELL_FEATURES.find((f) => {
        if (f.id === inv.feature) return false;
        return !readIntruders(inv.cells).some((l) => l.feature === f.id);
      });
      if (miente === undefined) continue;

      const r = generateFrom(
        { ...e.program, invariant: { ...inv, feature: miente.id } },
        e.config, e.seed,
      );
      expect(r.ok, `${e.seed}: se aceptó un programa que declara «${miente.id}»`).toBe(false);
      probados += 1;
    }

    expect(probados, 'ningún ejercicio permitió la prueba').toBeGreaterThan(2);
  });

  it('I63 · la derivación cita el criterio declarado y señala a la clave', () => {
    for (const e of intrusos(25)) {
      const inv = e.program.invariant;
      expect(inv).toBeDefined();

      const lecturas = readIntruders(e.options.map((o) => o.scene));
      const declarada = lecturas.find((l) => l.feature === inv?.feature);

      expect(declarada, `${e.seed}: el rasgo declarado no separa nada`).toBeDefined();
      expect(declarada?.index, `${e.seed}: el rasgo declarado señala a otra celda`).toBe(e.keyIndex);

      // Se comprueba en LOS DOS idiomas, no en uno. La derivación es la promesa
      // central del producto, y una traducción que hable de otro rasgo la rompe
      // igual de bien que un texto en español equivocado — sólo que en silencio,
      // porque nadie la mira. El bucle es lo que impide que un idioma quede sin
      // vigilar cuando se añada un tercero.
      for (const L of LOCALES) {
        expect(
          e.derivation.reasons[0]?.text[L],
          `${e.seed} [${L}]: la derivación no dice lo que el ADN afirma`,
        ).toContain(declarada?.text[L] ?? '<<nada>>');
      }
    }
  });

  it('I76 · ningún intruso sale con un idioma en blanco', () => {
    // El consumidor (la plataforma EPSO) rechaza la pregunta entera si falta un
    // idioma en cualquier campo. Aquí se comprueba sobre el ejercicio COMPLETO:
    // enunciado, razones, explicación de cada opción y el porqué de cada
    // descarte. Un `describe` nuevo que se olvide del inglés cae aquí.
    for (const e of intrusos(10)) {
      const campos: { at: string; text: LocalizedText }[] = [
        { at: 'enunciado', text: e.prompt },
        ...e.derivation.reasons.map((r, i) => ({ at: `razón ${i}`, text: r.text })),
        ...e.derivation.whyNot.map((w) => ({ at: `descarte ${w.option}`, text: w.text })),
        ...e.options.map((o, i) => ({ at: `explicación ${i}`, text: o.explanation })),
      ];
      const vacíos = campos
        .filter(({ text }) => text.es.trim().length === 0 || text.en.trim().length === 0)
        .map(({ at }) => at);
      expect(vacíos, `${e.seed}: campos sin uno de los dos idiomas`).toEqual([]);
    }
  });
});
