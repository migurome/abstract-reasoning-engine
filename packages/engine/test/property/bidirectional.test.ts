/**
 * El hueco interior sujeta por los dos lados (doc 04, F2 — fase 13).
 *
 * `missing_middle` existe por una razón concreta: con la incógnita al final,
 * resolver es EXTRAPOLAR —leer de izquierda a derecha y dar un paso más—, y con la
 * incógnita dentro hay que cuadrar lo de antes y lo de después a la vez. Si eso no
 * fuera cierto, la familia sería `series` con el hueco movido de sitio y no habría
 * motivo para tenerla.
 *
 * Aquí se comprueba que es cierto, y en la dirección que no comprueba ninguna otra
 * puerta. El generador valida SIEMPRE hacia adelante: la matriz de eliminación
 * pregunta «¿es esta opción lo que la lógica predice desde la casilla anterior?».
 * Con eso basta para que la clave sea única, pero no dice nada del lado derecho. La
 * pregunta que falta es:
 *
 *     ¿elimina también el lado DERECHO a todos los distractores?
 *
 * Si la respuesta fuera que no, existirían ejercicios donde quien mira desde la
 * derecha ve dos respuestas defendibles y quien mira desde la izquierda ve una —el
 * ítem sería correcto y aun así injusto, porque el orden de lectura decidiría.
 *
 * La comprobación se hace HACIA ADELANTE aunque hable del lado derecho, y ése es el
 * detalle que hace que valga: en vez de invertir la regla (lo que exigiría que
 * todos los operadores fueran invertibles, que no lo son), se pone la opción en el
 * hueco y se avanza un paso. Si la opción es correcta, aparece la casilla que ya
 * está a la vista; si no lo es, no aparece. El doc 04 daba por hecho que esta
 * familia obligaría a invertir los operadores; no hace falta, y esta prueba es la
 * razón.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate } from '../../src/generate/generator.js';
import { getFamily } from '../../src/families/registry.js';
import { laneToUnknown, unknownIsInterior } from '../../src/families/types.js';
import { canonicalKey } from '../../src/core/canonical.js';
import { applyAxis } from '../../src/rules/apply.js';
import type { Scene } from '../../src/core/scene.js';

describe('hueco interior', () => {
  it('I56 · el lado derecho también descarta a todos los distractores', () => {
    const family = getFamily('missing_middle');
    expect(unknownIsInterior(family)).toBe(true);

    const found = laneToUnknown(family, 'seq');
    expect(found).not.toBeNull();
    const { lane, at } = found as { lane: readonly number[]; at: number };
    // La casilla que hay DESPUÉS del hueco: la que el lado derecho debe reproducir.
    const siguiente = lane[at + 1] as number;

    let comprobados = 0;
    let clavesQueReproducen = 0;
    const distractoresQueSobreviven: string[] = [];

    for (const d of [2, 4, 6, 8, 10]) {
      for (let i = 0; i < 80; i++) {
        const r = generate(`bidi:${d}:${i}`, {
          ...DEFAULT_CONFIG, family: 'missing_middle', targetDifficulty: d,
        });
        if (!r.ok) continue;
        const e = r.value;
        comprobados += 1;

        const esperado = canonicalKey(e.cells[siguiente] as Scene);

        /** Pone la opción en el hueco y avanza un paso. ¿Sale la casilla visible? */
        const reproduceLaSiguiente = (opcion: Scene): boolean => {
          const historia = lane.slice(0, at + 1).map((j) => (j === family.unknownIndex ? opcion : e.cells[j] as Scene));
          const paso = applyAxis(
            { layout: (e.cells[0] as Scene).layout, history: historia }, e.program, 'seq',
          );
          return paso.ok && canonicalKey(paso.value) === esperado;
        };

        for (let k = 0; k < e.options.length; k++) {
          const opcion = e.options[k]?.scene as Scene;
          if (k === e.keyIndex) {
            if (reproduceLaSiguiente(opcion)) clavesQueReproducen += 1;
          } else if (reproduceLaSiguiente(opcion)) {
            distractoresQueSobreviven.push(`${e.seed} opción ${k} (${e.options[k]?.errorLabel})`);
          }
        }
      }
    }

    console.log(`  ${comprobados} ejercicios · ${clavesQueReproducen} claves reproducen la casilla siguiente`);

    expect(comprobados).toBeGreaterThan(20);
    // La clave tiene que reproducir SIEMPRE la casilla de la derecha: es la
    // consistencia del tablero, y si fallara una sola vez el motor estaría
    // construyendo tableros que él mismo no puede releer.
    expect(clavesQueReproducen).toBe(comprobados);
    // Y ningún distractor puede hacerlo, o el ítem tendría dos respuestas para
    // quien lo lea desde la derecha.
    expect(distractoresQueSobreviven).toEqual([]);
  });
});
