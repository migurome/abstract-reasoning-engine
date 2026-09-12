/**
 * Instrucciones: un símbolo que manda sobre el resto (O16, fase 13).
 *
 * Tres propiedades, y las tres son de las que sólo se pueden comprobar rompiendo
 * algo a propósito — el generador construye tableros que ya cumplen las puertas,
 * así que una puerta que nunca rechaza es indistinguible de una rota (doc 11).
 *
 * I57 · El solver RECUPERA la instrucción sin ver el ADN. Si no pudiera, el ítem
 *       sería `UNSOLVABLE` y la familia no existiría; pero además hay que
 *       comprobar que recupera LA MISMA, no otra que también encaje.
 * I58 · La orden no es decorado: cambiarla cambia la respuesta. Es la diferencia
 *       entre una indirección de verdad y una progresión con un adorno al lado.
 * I59 · El marcador es IDÉNTICO en las cinco opciones. Si no lo fuera, bastaría
 *       buscar el símbolo «que toca» para acertar sin entender nada: sería la
 *       pista superficial más grave posible, y además incoherente, porque el
 *       marcador es enunciado y no respuesta.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG, generate } from '../../src/generate/generator.js';
import type { Exercise } from '../../src/generate/generator.js';
import { getFamily } from '../../src/families/registry.js';
import { inferMarkers, isMarker, applyMarker, signalOf } from '../../src/rules/marker.js';
import { solveBoard } from '../../src/solve/solver.js';
import { canonicalKey } from '../../src/core/canonical.js';
import type { FamilyId } from '../../src/families/types.js';
import type { Scene } from '../../src/core/scene.js';

/** Ejercicios de instrucción, que sólo salen en la parte alta de la escala. */
function withMarkers(family: FamilyId, wanted: number): Exercise[] {
  const out: Exercise[] = [];
  for (let d = 7; d <= 10 && out.length < wanted; d++) {
    for (let i = 0; i < 400 && out.length < wanted; i++) {
      const r = generate(`mk:${family}:${d}:${i}`, {
        ...DEFAULT_CONFIG, family, targetDifficulty: d,
      });
      if (r.ok && r.value.program.marker !== undefined) out.push(r.value);
    }
  }
  return out;
}

describe('instrucciones (MARKER_OP)', () => {
  it('I57 · el solver recupera la instrucción sin ver el ADN', () => {
    const ejercicios = withMarkers('series', 25);
    expect(ejercicios.length).toBeGreaterThan(10);

    let recuperadas = 0;
    for (const e of ejercicios) {
      const family = getFamily(e.familyId);
      const m = e.program.marker;
      if (m === undefined) continue;

      // Tablero completo, con la clave puesta: lo que ve el solver al evaluarla.
      const board = e.cells.map((c, i) =>
        (i === e.unknownIndex ? (e.options[e.keyIndex]?.scene as Scene) : c));

      const halladas = inferMarkers(board, family.lanes('seq'), board[0]?.layout ?? m.states as never);
      const igual = halladas.some((h) =>
        h.signal === m.signal && h.target === m.target
        && h.states.join(',') === m.states.join(',')
        && h.steps.join(',') === m.steps.join(','));

      expect(halladas.length, `${e.seed}: el solver no halla ninguna instrucción`).toBeGreaterThan(0);
      if (igual) recuperadas += 1;
    }

    // Se exige recuperar la instrucción EXACTA, no una cualquiera que encaje: si
    // el solver leyera otra orden distinta que también explicara el tablero, el
    // ítem tendría dos lecturas y la derivación que ve el usuario no sería la que
    // el motor comprobó.
    expect(recuperadas).toBe(ejercicios.length);
  });

  it('I58 · cambiar la orden cambia la respuesta: la indirección no es decorado', () => {
    const ejercicios = withMarkers('series', 15);
    expect(ejercicios.length).toBeGreaterThan(5);

    for (const e of ejercicios) {
      const m = e.program.marker;
      if (m === undefined) continue;
      const family = getFamily(e.familyId);
      const lane = family.lanes('seq')[0] as readonly number[];
      const at = lane.indexOf(family.unknownIndex);
      const previa = e.cells[lane[at - 1] as number] as Scene;

      const conLaOrden = applyMarker(previa, m, at, previa.layout);
      expect(conLaOrden).not.toBeNull();

      // La misma casilla previa, con OTRA orden en el símbolo.
      const actual = signalOf(previa, m);
      const otra = m.states.find((s) => s !== actual);
      expect(otra).toBeDefined();
      const trucada: Scene = {
        ...previa,
        items: previa.items.map((it) => (isMarker(it, m)
          ? { ...it, attrs: { ...it.attrs, [m.signal]: otra as number } }
          : it)),
      };
      const conLaOtra = applyMarker(trucada, m, at, previa.layout);

      // Puede no ser representable (desbordar el retículo); lo que no puede es
      // dar lo mismo, porque entonces la orden no gobierna nada.
      if (conLaOtra !== null) {
        expect(
          canonicalKey(conLaOtra),
          `${e.seed}: las dos órdenes producen la misma casilla`,
        ).not.toBe(canonicalKey(conLaOrden as Scene));
      }
    }
  });

  it('I59 · las cinco opciones llevan el mismo símbolo', () => {
    for (const family of ['series', 'missing_middle'] as FamilyId[]) {
      const ejercicios = withMarkers(family, 15);
      expect(ejercicios.length).toBeGreaterThan(5);

      for (const e of ejercicios) {
        const m = e.program.marker;
        if (m === undefined) continue;

        const símbolos = e.options.map((o) => {
          const it = o.scene.items.find((x) => isMarker(x, m));
          return it === undefined ? 'AUSENTE' : `${it.glyph.kind}@${it.slot}:${signalOf(o.scene, m) ?? 'x'}`;
        });

        expect(
          new Set(símbolos).size,
          `${e.seed}: el marcador cambia entre opciones (${[...new Set(símbolos)].join(' / ')})`,
        ).toBe(1);
        expect(símbolos[0]).not.toBe('AUSENTE');
      }
    }
  });

  it('I60 · romper la clave le quita el veredicto UNIQUE', () => {
    const ejercicios = withMarkers('series', 10);
    expect(ejercicios.length).toBeGreaterThan(3);

    for (const e of ejercicios) {
      const family = getFamily(e.familyId);
      const scenes = e.options.map((o) => o.scene);
      expect(solveBoard(e.cells, family, scenes, e.keyIndex).verdict).toBe('UNIQUE');

      // Se pone un distractor en el lugar de la clave: la orden deja de cumplirse.
      const otro = (e.keyIndex + 1) % scenes.length;
      const trucado = scenes.map((s, i) => (i === e.keyIndex ? (scenes[otro] as Scene) : s));
      expect(
        solveBoard(e.cells, family, trucado, e.keyIndex).verdict,
        `${e.seed}: la puerta sigue diciendo UNIQUE con la clave cambiada`,
      ).not.toBe('UNIQUE');
    }
  });
});
