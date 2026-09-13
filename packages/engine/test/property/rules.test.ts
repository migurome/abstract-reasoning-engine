/**
 * Invariantes de los operadores de regla (doc 11.2, I11-I18).
 *
 * I14 e I15 son los tests más valiosos del proyecto:
 *   I14 impide que la aplicación y la verificación se desincronicen
 *       (produciría ejercicios con la clave equivocada);
 *   I15 garantiza que el validador encuentra siempre la regla que usó el generador
 *       (si falla, la unicidad no se está comprobando de verdad).
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { allOperators, getOperator, inferenceOperators } from '../../src/rules/registry.js';
import type { Params, RuleOperator, Selector } from '../../src/rules/types.js';
import { makeRng } from '../../src/core/rng.js';
import type { LocalizedText } from '../../src/core/i18n.js';
import { makeItem, type Scene } from '../../src/core/scene.js';
import { applyProgram, programExplainsAll } from '../../src/rules/apply.js';
import type { RuleProgram } from '../../src/rules/types.js';
import { ok, type Result } from '../../src/core/result.js';

/** Carriles de una serie lineal: un único carril con todas las casillas. */
const seqLanes = (n: number) => () => [Array.from({ length: n }, (_, i) => i)];

/** Construye una serie lineal aplicando el programa paso a paso. */
function buildSeries(program: RuleProgram, nCells: number): Result<readonly Scene[]> {
  const cells: Scene[] = [program.seedScene];
  for (let i = 1; i < nCells; i++) {
    const r = applyProgram({ layout: program.seedScene.layout, history: cells }, program);
    if (!r.ok) return r;
    cells.push(r.value);
  }
  return ok(cells);
}
import { canonicalKey } from '../../src/core/canonical.js';

/** Genera una serie aplicando `predict` repetidamente desde un valor inicial. */
function rollout(op: RuleOperator, start: number, params: Params, size: number, n: number): number[] | null {
  const out = [start];
  for (let i = 1; i < n; i++) {
    const v = op.predict(out, params, size);
    if (v === null) return null;
    out.push(v);
  }
  return out;
}

/** Parámetros válidos de ejemplo por operador. */
const PARAM_SAMPLES: Record<string, (size: number) => Params[]> = {
  CONST: () => [{}],
  PROGRESSION: (size) => [
    { delta: 1, boundary: 'wrap' }, { delta: -1, boundary: 'wrap' },
    { delta: 2, boundary: 'wrap' }, { delta: 1, boundary: 'clamp' },
    ...(size > 6 ? [{ delta: 3, boundary: 'wrap' as const }] : []),
  ],
  ACCEL_PROG: () => [{ delta0: 1, accel: 1, boundary: 'wrap' }, { delta0: 1, accel: -1, boundary: 'wrap' }],
  ALTERNATE: (size) => [{ values: [0, Math.min(1, size - 1)] }].filter((p) => (p.values as number[])[0] !== (p.values as number[])[1]),
  CYCLE: (size) => (size >= 3 ? [{ values: [0, 1, 2] }] : []),
  COUNT_DELTA: () => [{ delta: 1, boundary: 'clamp' }, { delta: -1, boundary: 'clamp' }],
};

const SIZES = [5, 6, 8, 24];

describe('operadores · invariantes universales', () => {
  it('I11 · predict es total: devuelve un número o null, nunca lanza ni undefined', () => {
    for (const op of allOperators()) {
      fc.assert(
        fc.property(
          fc.array(fc.integer({ min: -5, max: 30 }), { minLength: 0, maxLength: 6 }),
          fc.constantFrom(...SIZES),
          (values, size) => {
            for (const params of (PARAM_SAMPLES[op.id] ?? (() => [{}]))(size)) {
              const r = op.predict(values, params, size);
              expect(r === null || typeof r === 'number').toBe(true);
              if (r !== null) expect(Number.isInteger(r)).toBe(true);
            }
          },
        ),
        { numRuns: 40 },
      );
    }
  });

  it('I12 · predict es determinista', () => {
    for (const op of allOperators()) {
      for (const size of SIZES) {
        for (const params of (PARAM_SAMPLES[op.id] ?? (() => [{}]))(size)) {
          const series = [1, 2, 3];
          const a = op.predict(series, params, size);
          for (let k = 0; k < 20; k++) expect(op.predict(series, params, size)).toBe(a);
        }
      }
    }
  });

  it('I13 · predict es puro: no modifica la serie de entrada', () => {
    for (const op of allOperators()) {
      for (const size of SIZES) {
        for (const params of (PARAM_SAMPLES[op.id] ?? (() => [{}]))(size)) {
          const series = [1, 2, 3];
          const snapshot = [...series];
          op.predict(series, params, size);
          expect(series).toEqual(snapshot);
        }
      }
    }
  });

  it('I14 · COHERENCIA: holdsSeries acepta siempre lo que produce predict', () => {
    for (const op of allOperators()) {
      for (const size of SIZES) {
        for (const params of (PARAM_SAMPLES[op.id] ?? (() => [{}]))(size)) {
          for (let start = 0; start < size; start++) {
            const series = rollout(op, start, params, size, 5);
            if (series === null) continue;
            expect(
              op.holdsSeries(series, params, size),
              `${op.id} ${JSON.stringify(params)} size=${size} start=${start} -> ${series}`,
            ).toBe(true);
          }
        }
      }
    }
  });

  /**
   * I15 se formula sobre el CONJUNTO de operadores, no sobre cada uno por separado.
   *
   * Motivo real, descubierto por este mismo test: una progresión +1 que satura en
   * el tope del retículo produce 4,4,4,4,4, una serie que ya no es una progresión
   * sino una constante. El operador que la explica es CONST, y su predicción
   * coincide. Exigir que PROGRESSION se reconozca a sí mismo ahí sería exigir que
   * el solver leyera la intención del generador en vez de los datos -- justo lo que
   * el principio P3 prohíbe.
   *
   * Lo que el validador necesita es que ALGUNA hipótesis de H reproduzca la clave.
   */
  it('I15 · el solver recupera la predicción del generador (alguna hipótesis de H)', () => {
    for (const op of inferenceOperators()) {
      for (const size of SIZES) {
        for (const params of (PARAM_SAMPLES[op.id] ?? (() => [{}]))(size)) {
          for (let start = 0; start < size; start++) {
            const series = rollout(op, start, params, size, 5);
            if (series === null) continue;
            const expected = op.predict(series, params, size);
            if (expected === null) continue;

            const matches = inferenceOperators().some((cand) =>
              cand.inferSeries(series, size).some((p) => cand.predict(series, p, size) === expected),
            );

            expect(
              matches,
              `ningún operador recupera la predicción ${expected} de ${op.id} ${JSON.stringify(params)} sobre ${series} (size=${size})`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('I15b · una serie degenerada la explica CONST, y con la misma predicción', () => {
    const prog = getOperator('PROGRESSION');
    const konst = getOperator('CONST');
    // +1 con saturación partiendo del tope: la serie deja de evolucionar.
    const series = rollout(prog, 4, { delta: 1, boundary: 'clamp' }, 5, 5);
    expect(series).toEqual([4, 4, 4, 4, 4]);
    expect(konst.inferSeries(series as number[], 5)).toHaveLength(1);
    expect(konst.predict(series as number[], {}, 5))
      .toBe(prog.predict(series as number[], { delta: 1, boundary: 'clamp' }, 5));
  });

  it('I16 · el coste es monótono: parámetros más complejos no cuestan menos', () => {
    const prog = getOperator('PROGRESSION');
    expect(prog.cost({ delta: 1 })).toBeLessThanOrEqual(prog.cost({ delta: 3 }));
    expect(prog.cost({ delta: 3 })).toBeLessThanOrEqual(prog.cost({ delta: 7 }));
    const cyc = getOperator('CYCLE');
    expect(cyc.cost({ values: [0, 1, 2] })).toBeLessThanOrEqual(cyc.cost({ values: [0, 1, 2, 3] }));
  });

  it('I17 · PROGRESSION es invertible en canales cíclicos', () => {
    const op = getOperator('PROGRESSION');
    fc.assert(
      fc.property(fc.nat(23), fc.integer({ min: 1, max: 11 }), (start, delta) => {
        const fwd = op.predict([start], { delta, boundary: 'wrap' }, 24);
        expect(fwd).not.toBeNull();
        const back = op.predict([fwd as number], { delta: -delta, boundary: 'wrap' }, 24);
        expect(back).toBe(start);
      }),
    );
  });

  it('I18 · CONST es punto fijo', () => {
    const op = getOperator('CONST');
    fc.assert(
      fc.property(fc.nat(23), (v) => {
        expect(op.predict([v, v, v], {}, 24)).toBe(v);
        expect(op.holdsSeries([v, v, v, v], {}, 24)).toBe(true);
      }),
    );
  });

  it('inferSeries nunca devuelve una hipótesis que no se sostenga', () => {
    for (const op of inferenceOperators()) {
      fc.assert(
        fc.property(
          fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 3, maxLength: 6 }),
          (series) => {
            for (const p of op.inferSeries(series, 8)) {
              expect(op.holdsSeries(series, p, 8), `${op.id} ${JSON.stringify(p)} vs ${series}`).toBe(true);
            }
          },
        ),
        { numRuns: 200 },
      );
    }
  });
});

// ─── Aplicación de programas ────────────────────────────────────────────────

const ringSeed: Scene = {
  layout: { kind: 'ring', n: 8 },
  items: [
    makeItem('a', { kind: 'dot' }, 0, { tone: 2, size: 2 }),
    makeItem('b', { kind: 'circle' }, 3, { tone: 0, fill: 0, stroke: 2, size: 3 }),
  ],
};

describe('aplicación de programas', () => {
  const program = {
    seedScene: ringSeed,
    bindings: [
      { op: 'PROGRESSION' as const, channel: 'slot' as const, selector: { kind: 'all' as const }, axis: 'seq' as const, params: { delta: 1, boundary: 'wrap' } },
      { op: 'CYCLE' as const, channel: 'tone' as const, selector: { kind: 'glyph' as const, glyph: 'dot' }, axis: 'seq' as const, params: { values: [2, 1, 0] } },
    ],
  };

  it('construye una serie completa y el programa explica todas las transiciones (G1)', () => {
    const r = buildSeries(program, 6);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toHaveLength(6);
    expect(programExplainsAll(program, r.value, seqLanes(6))).toBe(true);
  });

  it('las posiciones avanzan un sector por paso, con reentrada cíclica', () => {
    const r = buildSeries(program, 9);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const slotsOfA = r.value.map((s: Scene) => s.items.find((i) => i.id === 'a')?.slot);
    expect(slotsOfA).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0]);
  });

  it('la generación es reproducible y no muta la escena semilla', () => {
    const before = canonicalKey(ringSeed);
    const a = buildSeries(program, 6);
    const b = buildSeries(program, 6);
    expect(canonicalKey(ringSeed)).toBe(before);
    if (a.ok && b.ok) {
      expect(a.value.map(canonicalKey)).toEqual(b.value.map(canonicalKey));
    }
  });

  it('un programa que desborda un canal con boundary=fail se rechaza explícitamente', () => {
    const bad = {
      seedScene: ringSeed,
      bindings: [{
        op: 'PROGRESSION' as const, channel: 'size' as const,
        selector: { kind: 'all' as const }, axis: 'seq' as const,
        params: { delta: 2, boundary: 'fail' },
      }],
    };
    const r = buildSeries(bad, 6);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('RULE_FAILED');
  });

  it('COUNT_DELTA añade elementos de forma determinista', () => {
    const p = {
      seedScene: ringSeed,
      bindings: [{
        op: 'COUNT_DELTA' as const, channel: 'count' as const,
        selector: { kind: 'all' as const }, axis: 'seq' as const,
        params: { delta: 1, boundary: 'clamp' },
      }],
    };
    const r = buildSeries(p, 4);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((s) => s.items.length)).toEqual([2, 3, 4, 5]);
    expect(programExplainsAll(p, r.value, seqLanes(4))).toBe(true);
  });

  it('applyProgram no lanza nunca, sea cual sea el binding', () => {
    const rng = makeRng('fuzz');
    for (let i = 0; i < 300; i++) {
      const ch = rng.pick(['size', 'rot', 'tone', 'fill', 'slot', 'stroke'] as const);
      const p = {
        seedScene: ringSeed,
        bindings: [{
          op: rng.pick(['PROGRESSION', 'CONST', 'ALTERNATE', 'CYCLE'] as const),
          channel: ch, selector: { kind: 'all' as const }, axis: 'seq' as const,
          params: { delta: rng.range(-3, 3), boundary: 'wrap', values: [0, 1, 2] },
        }],
      };
      expect(() => applyProgram({ layout: ringSeed.layout, history: [ringSeed] }, p)).not.toThrow();
    }
  });
});

/**
 * La derivación es la promesa central del producto: demostrar por qué una
 * respuesta es correcta. Un texto mal construido no es un detalle cosmético.
 */
describe('textos de derivación', () => {
  const SELECTORS: Selector[] = [
    { kind: 'all' },
    { kind: 'glyph', glyph: 'triangle' },
    { kind: 'slot', slot: 2 },
    { kind: 'index', i: 0 },
  ];

  const CASES: readonly [string, string, Params][] = [
    ['PROGRESSION', 'rot', { delta: 6, boundary: 'wrap' }],
    ['PROGRESSION', 'slot', { delta: 1, boundary: 'wrap' }],
    ['PROGRESSION', 'slot', { delta: 3, boundary: 'wrap' }],
    ['PROGRESSION', 'slot', { delta: -2, boundary: 'wrap' }],
    ['PROGRESSION', 'size', { delta: 1, boundary: 'fail' }],
    ['PROGRESSION', 'fill', { delta: -1, boundary: 'fail' }],
    ['ACCEL_PROG', 'rot', { delta0: 1, accel: 1, boundary: 'wrap' }],
    ['CONST', 'tone', {}],
    ['ALTERNATE', 'tone', { values: [2, 0] }],
    ['CYCLE', 'fill', { values: [0, 4, 2] }],
    ['DISTRIBUTE', 'tone', { values: [0, 1, 2] }],
    ['COUNT_DELTA', 'count', { delta: 1 }],
  ];

  function allTexts(): LocalizedText[] {
    return CASES.flatMap(([op, ch, params]) =>
      SELECTORS.map((sel) => getOperator(op as never).describe(params, ch as never, sel)),
    );
  }

  /** Cada frase etiquetada con su caso, para que un fallo diga cuál se ha roto. */
  function labelled(): { at: string; text: LocalizedText }[] {
    return CASES.flatMap(([op, ch, params]) =>
      SELECTORS.map((sel) => ({
        at: `${op}/${ch}/${sel.kind}`,
        text: getOperator(op as never).describe(params, ch as never, sel),
      })),
    );
  }

  // ── El invariante del consumidor ──────────────────────────────────────────
  //
  // La plataforma EPSO rechaza una pregunta con un idioma vacío, y con razón: un
  // hueco en blanco en la interfaz inglesa es una pregunta incontestable. Que el
  // tipo sea `LocalizedText` obliga a que el campo EXISTA, no a que tenga texto:
  // `{ es: '…', en: '' }` compila igual de bien. Esto es lo que cierra el hueco.
  it('ningún operador se queda sin uno de los dos idiomas', () => {
    const bad = labelled()
      .filter(({ text }) => text.es.trim().length === 0 || text.en.trim().length === 0)
      .map(({ at }) => at);
    expect(bad).toEqual([]);
  });

  it('las dos versiones dicen cosas distintas, no la misma copiada', () => {
    // Un `describe` nuevo que devuelva el español en los dos huecos pasaría la
    // comprobación de arriba sin haber traducido nada. Aquí no.
    const bad = labelled().filter(({ text }) => text.es === text.en).map(({ at }) => at);
    expect(bad).toEqual([]);
  });

  it('nunca dicen «de el»: la contracción es obligatoria', () => {
    const bad = allTexts().filter((t) => / de el /.test(t.es));
    expect(bad).toEqual([]);
  });

  it('el verbo concuerda en número con el sujeto', () => {
    // Con sujeto plural explícito («todos los elementos»), un verbo acabado en
    // vocal sin «n» es una falta de concordancia.
    const bad: string[] = [];
    for (const { at, text } of labelled()) {
      const m = /^(Todos los elementos|Los elementos de tipo «[^»]+») (\S+)/.exec(text.es);
      if (m !== null && !(m[2] as string).endsWith('n')) bad.push(`${at}: ${text.es}`);
    }
    expect(bad).toEqual([]);
  });

  it('el verbo inglés concuerda con el sujeto', () => {
    // La simetría del caso anterior: en inglés la marca va en el SINGULAR, así
    // que un sujeto plural con verbo en «-s» («all the elements rotates») es el
    // mismo fallo visto del revés.
    const bad: string[] = [];
    for (const { at, text } of labelled()) {
      const m = /^(All the elements|The «[^»]+» elements) (\S+)/.exec(text.en);
      if (m !== null && /s$/.test(m[2] as string)) bad.push(`${at}: ${text.en}`);
    }
    expect(bad).toEqual([]);
  });

  it('empiezan por mayúscula y terminan en punto, en los dos idiomas', () => {
    const bad = labelled()
      .filter(({ text }) =>
        !/^[A-ZÁÉÍÓÚÑ]/.test(text.es) || !text.es.endsWith('.')
        || !/^[A-Z]/.test(text.en) || !text.en.endsWith('.'))
      .map(({ at }) => at);
    expect(bad).toEqual([]);
  });

  it('los plurales con tilde se forman bien', () => {
    // «posición» pierde la tilde en plural. Añadir «es» a la forma acentuada daba
    // «2 posiciónes», que es justo el tipo de detalle que delata un texto generado.
    const bad = allTexts().filter((t) => /[áéíóú]\w*es\b/.test(t.es));
    expect(bad).toEqual([]);
  });

  it('no quedan huecos ni dobles espacios', () => {
    const bad = labelled()
      .filter(({ text }) => /\s{2,}|undefined|NaN/.test(text.es) || /\s{2,}|undefined|NaN/.test(text.en))
      .map(({ at }) => at);
    expect(bad).toEqual([]);
  });
});
