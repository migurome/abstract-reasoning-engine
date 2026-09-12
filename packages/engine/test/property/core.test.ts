/**
 * Invariantes del núcleo (doc 11.2, I1-I10 e I19-I21).
 * Tests de propiedades: las afirmaciones del motor son universalmente cuantificadas,
 * así que se verifican sobre entradas generadas, no sobre ejemplos escogidos.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { hashString, makeRng } from '../../src/core/rng.js';
import { hash64 } from '../../src/core/hash.js';
import { applyBoundary, cyclicDistance, GLYPH_ALPHABET, ROT_STEPS } from '../../src/core/lattices.js';
import { canonicalKey, canonicalRotation, rotationOrder, canonicalJson } from '../../src/core/canonical.js';
import { makeItem, type Attrs, type Glyph, type Item, type Scene } from '../../src/core/scene.js';
import { matchScenes, sceneDistance } from '../../src/core/matching.js';
import { channelSize, ITEM_CHANNELS } from '../../src/core/channels.js';

// ─── Generadores arbitrarios ────────────────────────────────────────────────

const arbGlyph: fc.Arbitrary<Glyph> = fc.oneof(
  fc.record({ kind: fc.constantFrom(...GLYPH_ALPHABET.filter((g) => g !== 'polygon' && g !== 'star')) }),
  fc.record({ kind: fc.constantFrom('polygon' as const), n: fc.integer({ min: 3, max: 8 }) }),
  fc.record({ kind: fc.constantFrom('star' as const), n: fc.integer({ min: 5, max: 8 }) }),
);

const arbAttrs = fc.record({
  size: fc.integer({ min: 0, max: 5 }),
  rot: fc.integer({ min: 0, max: 23 }),
  fill: fc.integer({ min: 0, max: 4 }),
  tone: fc.integer({ min: 0, max: 2 }),
  stroke: fc.integer({ min: 1, max: 3 }),
  hatch: fc.integer({ min: 0, max: 5 }),
  flip: fc.constantFrom(0 as const, 1 as const),
});

const arbItem = (idx: number): fc.Arbitrary<Item> =>
  fc.record({ glyph: arbGlyph, slot: fc.integer({ min: 0, max: 7 }), attrs: arbAttrs })
    .map(({ glyph, slot, attrs }) => makeItem(`i${idx}`, glyph, slot, attrs));

const arbScene: fc.Arbitrary<Scene> = fc
  .array(fc.integer({ min: 0, max: 20 }), { minLength: 1, maxLength: 5 })
  .chain((ids) =>
    fc.tuple(...ids.map((_, k) => arbItem(k))).map((items) => ({
      layout: { kind: 'ring' as const, n: 8 },
      items,
    })),
  );

// ─── I1-I2 · Retículos ──────────────────────────────────────────────────────

describe('retículos', () => {
  it('I1 · clamp y wrap nunca salen del retículo', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 100 }),
        fc.integer({ min: 1, max: 24 }),
        fc.constantFrom('clamp' as const, 'wrap' as const),
        (v, size, b) => {
          const r = applyBoundary(v, size, b);
          expect(r).not.toBeNull();
          expect(r as number).toBeGreaterThanOrEqual(0);
          expect(r as number).toBeLessThan(size);
        },
      ),
    );
  });

  it('I1b · fail devuelve null exactamente cuando se sale del rango', () => {
    fc.assert(
      fc.property(fc.integer({ min: -20, max: 40 }), fc.integer({ min: 1, max: 12 }), (v, size) => {
        const inRange = v >= 0 && v < size;
        expect(applyBoundary(v, size, 'fail') === null).toBe(!inRange);
      }),
    );
  });

  it('I2 · wrap es cíclico: wrap(v + n*k) == wrap(v)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: 1, max: 24 }),
        fc.integer({ min: -4, max: 4 }),
        (v, size, k) => {
          expect(applyBoundary(v + size * k, size, 'wrap')).toBe(applyBoundary(v, size, 'wrap'));
        },
      ),
    );
  });

  it('la distancia cíclica es simétrica y acotada por size/2', () => {
    fc.assert(
      fc.property(fc.nat(23), fc.nat(23), (a, b) => {
        expect(cyclicDistance(a, b, 24)).toBe(cyclicDistance(b, a, 24));
        expect(cyclicDistance(a, b, 24)).toBeLessThanOrEqual(12);
      }),
    );
  });
});

// ─── I3-I5 · PRNG ───────────────────────────────────────────────────────────

describe('PRNG determinista', () => {
  it('I3 · misma semilla, misma secuencia', () => {
    fc.assert(
      fc.property(fc.string(), (seed) => {
        const a = makeRng(seed), b = makeRng(seed);
        for (let i = 0; i < 50; i++) expect(a.nextU32()).toBe(b.nextU32());
      }),
    );
  });

  it('I3b · int() se mantiene siempre en rango', () => {
    const rng = makeRng('rango');
    for (let i = 0; i < 5000; i++) {
      const n = 1 + (i % 37);
      const v = rng.int(n);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(n);
    }
  });

  it('I4 · subflujos con etiquetas distintas son independientes', () => {
    const root = makeRng('raiz');
    const a = root.derive('alpha'), b = root.derive('beta');
    const sa = Array.from({ length: 20 }, () => a.nextU32());
    const sb = Array.from({ length: 20 }, () => b.nextU32());
    expect(sa).not.toEqual(sb);
  });

  it('I5 · consumir del flujo padre NO altera los subflujos (clave para evolucionar el motor)', () => {
    const r1 = makeRng('x');
    const before = r1.derive('etapa').nextU32();

    const r2 = makeRng('x');
    for (let i = 0; i < 137; i++) r2.nextU32();      // etapa previa que consume más
    const after = r2.derive('etapa').nextU32();

    expect(after).toBe(before);
  });

  it('shuffle es una permutación y es reproducible', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8];
    const a = makeRng('s').shuffle(xs);
    const b = makeRng('s').shuffle(xs);
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual(xs);
  });
});

// ─── I6-I9 · Canonicalización ───────────────────────────────────────────────

describe('canonicalización', () => {
  it('I6 · la clave es estable bajo permutación de los ítems', () => {
    fc.assert(
      fc.property(arbScene, (scene) => {
        const reversed: Scene = { ...scene, items: [...scene.items].reverse() };
        expect(canonicalKey(reversed)).toBe(canonicalKey(scene));
      }),
    );
  });

  it('I7 · la clave es estable bajo renombrado de identificadores (principio P3)', () => {
    fc.assert(
      fc.property(arbScene, (scene) => {
        const renamed: Scene = {
          ...scene,
          items: scene.items.map((it, k) => ({ ...it, id: `renombrado-${k}-xyz` })),
        };
        expect(canonicalKey(renamed)).toBe(canonicalKey(scene));
      }),
    );
  });

  it('I8 · rotar un glifo 360/orden grados NO cambia la clave (el bug del círculo)', () => {
    fc.assert(
      fc.property(arbGlyph, fc.nat(23), fc.integer({ min: 1, max: 3 }), (glyph, rot, k) => {
        const order = rotationOrder(glyph);
        const period = Number.isFinite(order) ? ROT_STEPS / order : ROT_STEPS;
        fc.pre(Number.isInteger(period));

        const base: Scene = { layout: { kind: 'ring', n: 8 }, items: [makeItem('a', glyph, 0, { rot })] };
        const spun: Scene = {
          layout: { kind: 'ring', n: 8 },
          items: [makeItem('a', glyph, 0, { rot: (rot + period * k) % ROT_STEPS })],
        };
        expect(canonicalKey(spun)).toBe(canonicalKey(base));
      }),
    );
  });

  it('I8b · un círculo es invariante a CUALQUIER rotación', () => {
    const key = (rot: number) =>
      canonicalKey({ layout: { kind: 'ring', n: 8 }, items: [makeItem('a', { kind: 'circle' }, 0, { rot })] });
    for (let r = 0; r < ROT_STEPS; r++) expect(key(r)).toBe(key(0));
  });

  it('I9 · rotar MENOS del periodo SÍ cambia la clave', () => {
    // Flecha: orden 1, cualquier rotación es observable.
    const key = (rot: number) =>
      canonicalKey({ layout: { kind: 'ring', n: 8 }, items: [makeItem('a', { kind: 'arrow' }, 0, { rot })] });
    for (let r = 1; r < ROT_STEPS; r++) expect(key(r)).not.toBe(key(0));
  });

  it('los atributos no observables no afectan a la clave', () => {
    const withTone = (tone: number) =>
      canonicalKey({
        layout: { kind: 'ring', n: 8 },
        items: [makeItem('a', { kind: 'square' }, 0, { fill: 0, tone, stroke: 2 })],
      });
    // fill = none -> el tono del relleno no se ve
    expect(withTone(0)).toBe(withTone(2));
  });

  it('canonicalJson ordena las claves de forma estable', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('canonicalRotation lleva a un representante único dentro del grupo', () => {
    fc.assert(
      fc.property(arbGlyph, fc.nat(23), fc.constantFrom(0 as const, 1 as const), (glyph, rot, flip) => {
        const a = canonicalRotation(glyph, rot, flip);
        const b = canonicalRotation(glyph, a.rot, a.flip);
        expect(b).toEqual(a);          // idempotente
      }),
    );
  });
});

// ─── I19-I21 · Correspondencia entre escenas ────────────────────────────────

describe('correspondencia entre escenas', () => {
  it('I19 · match(s, s) es la identidad con coste 0', () => {
    fc.assert(
      fc.property(arbScene, (scene) => {
        const m = matchScenes(scene, scene);
        expect(m.cost).toBe(0);
        m.pairs.forEach((j, i) => {
          // Puede emparejar con un gemelo idéntico; lo exigible es coste 0.
          expect(j).toBeGreaterThanOrEqual(0);
          expect(sceneDistance(scene, scene)).toBe(0);
          void i;
        });
      }),
      { numRuns: 60 },
    );
  });

  it('I20 · el coste del emparejamiento es simétrico', () => {
    fc.assert(
      fc.property(arbScene, arbScene, (a, b) => {
        expect(matchScenes(a, b).cost).toBe(matchScenes(b, a).cost);
      }),
      { numRuns: 60 },
    );
  });

  it('I21 · dos elementos idénticos producen un emparejamiento ambiguo', () => {
    const twin: Scene = {
      layout: { kind: 'ring', n: 8 },
      items: [makeItem('a', { kind: 'circle' }, 0), makeItem('b', { kind: 'circle' }, 4)],
    };
    const moved: Scene = {
      layout: { kind: 'ring', n: 8 },
      items: [makeItem('x', { kind: 'circle' }, 2), makeItem('y', { kind: 'circle' }, 6)],
    };
    // "cada uno avanzó 2" y "cada uno avanzó 6" cuestan lo mismo: lectura ambigua.
    expect(matchScenes(twin, moved).ambiguous).toBe(true);
  });

  it('la distancia crece al alejarse los elementos', () => {
    const at = (slot: number): Scene => ({
      layout: { kind: 'ring', n: 8 },
      items: [makeItem('a', { kind: 'triangle' }, slot)],
    });
    expect(sceneDistance(at(0), at(0))).toBe(0);
    expect(sceneDistance(at(0), at(1))).toBeGreaterThan(0);
    expect(sceneDistance(at(0), at(2))).toBeGreaterThan(sceneDistance(at(0), at(1)));
  });
});

// ─── Regresión: espejo != identidad ─────────────────────────────────────────

describe('retículos de canal', () => {
  it('I70 · todo canal tiene retículo finito en todo layout', () => {
    // `channelSize` resuelve `LATTICE_SIZE[ch]` sin comprobar que la entrada exista.
    // Un canal nuevo en `ITEM_CHANNELS` sin su entrada en `LATTICE_SIZE` no falla:
    // devuelve `undefined`, la aritmética del solver da `NaN`, y `NaN < x` es
    // siempre falso — así que el canal deja de restringir nada y ninguna puerta se
    // queja. Es el modo de fallo más silencioso que tiene esta capa.
    const layouts: Scene['layout'][] = [
      { kind: 'ring', n: 8 }, { kind: 'row', n: 5 },
      { kind: 'grid', rows: 3, cols: 3 }, { kind: 'stack', n: 3 }, { kind: 'free', n: 12 },
    ];
    for (const L of layouts) {
      for (const ch of ITEM_CHANNELS) {
        const s = channelSize(ch, L);
        expect(Number.isFinite(s), `${ch} en ${L.kind} da ${s}`).toBe(true);
        expect(s, `${ch} en ${L.kind}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('canonicalización · regresión de simetría especular', () => {
  const key = (glyph: Glyph, rot: number, flip: 0 | 1 = 0): string =>
    canonicalKey({ layout: { kind: 'ring', n: 8 }, items: [makeItem('a', glyph, 0, { rot, flip })] });

  it('una figura y su imagen especular NO son la misma figura', () => {
    // Estrella de 3 puntas: orden 3, periodo 8 pasos (120°).
    // rot=2 (30°) y rot=6 (90°) son reflejo una de otra, pero se ven distintas.
    const star3: Glyph = { kind: 'star', n: 3 };
    expect(key(star3, 2)).not.toBe(key(star3, 6));

    // Un triángulo apuntando arriba y otro apuntando abajo tampoco.
    const tri: Glyph = { kind: 'triangle' };
    expect(key(tri, 0)).not.toBe(key(tri, 4));
  });

  /**
   * Esta prueba afirmaba lo contrario y era ella la que sostenía el error.
   *
   * Decía: «(rot=r, flip=1) debe ser la misma figura que (rot=−r, flip=0)», que es
   * la identidad correcta del grupo diédrico para `flip∘rot`. Pero el renderer
   * emite `rotate(...) scale(-1 1)`, y en SVG eso significa reflejar PRIMERO y
   * girar después: la figura dibujada es `rot∘flip`. Con esa composición, y para un
   * glifo cuyo eje de simetría es el del propio `flip`, reflejar no hace nada y
   * `(r,1)` es la misma figura que `(r,0)` — sin negar nada.
   *
   * Lo que permitió que el error viviera aquí tres fases es que la prueba comparaba
   * el módulo CONSIGO MISMO: dos claves canónicas entre sí. Así se puede fijar
   * cualquier creencia, incluida una falsa. La versión de píxeles (I68, en
   * `render.test.ts`) recorre los diez glifos, los 24 giros y los dos reflejos, y
   * ahí el error salía en las dos direcciones a la vez.
   */
  it('flip es redundante en una figura con eje de simetría vertical', () => {
    for (const g of [{ kind: 'triangle' }, { kind: 'square' }, { kind: 'line' }] as Glyph[]) {
      for (let r = 0; r < 24; r++) {
        expect(key(g, r, 1), `${g.kind} rot=${r}`).toBe(key(g, r, 0));
      }
    }
  });

  it('en la flecha, reflejar equivale a media vuelta', () => {
    // No tiene eje vertical, así que `flip` no es redundante; pero sí tiene eje
    // HORIZONTAL, y reflejar sobre el vertical es entonces girar 180°. Lo dictaron
    // los píxeles: (0,0) y (12,1) se dibujan idénticos.
    const arrow: Glyph = { kind: 'arrow' };
    for (let r = 0; r < 24; r++) {
      expect(key(arrow, r, 1), `rot=${r}`).toBe(key(arrow, (r + 12) % 24, 0));
    }
    expect(key(arrow, 3, 1)).not.toBe(key(arrow, 3, 0));
  });

  it('I69 · misma clave canónica implica distancia CERO', () => {
    // La unión que faltaba entre los dos módulos que deciden «misma figura». La
    // canonicalización anula los atributos que no se ven; el emparejamiento los
    // comparaba en crudo, así que dos figuras idénticas en pantalla —relleno sólido
    // con tono blanco frente a sin relleno— tenían la misma clave y distancia 8.
    //
    // Importa porque `matchScenes` es quien decide qué objeto es cuál entre dos
    // casillas: una distancia inflada puede hacer que el emparejamiento correcto
    // pierda contra uno equivocado, y entonces el solver lee la serie de otro
    // elemento.
    const ring = { kind: 'ring' as const, n: 8 };
    const uno = (attrs: Partial<Attrs>, glyph: Glyph = { kind: 'circle' }): Scene => ({
      layout: ring, items: [makeItem('a', glyph, 2, attrs)],
    });

    const casos: Scene[] = [];
    for (const glyph of [{ kind: 'circle' }, { kind: 'square' }, { kind: 'arc' }] as Glyph[]) {
      for (const fill of [0, 2, 4]) {
        for (const tone of [0, 1, 2]) {
          for (const hatch of [0, 3]) {
            for (const stroke of [0, 2]) {
              casos.push(uno({ fill, tone, hatch, stroke, size: 3 }, glyph));
            }
          }
        }
      }
    }

    const fallos: string[] = [];
    for (let i = 0; i < casos.length; i++) {
      for (let j = i + 1; j < casos.length; j++) {
        const a = casos[i] as Scene;
        const b = casos[j] as Scene;
        if (canonicalKey(a) !== canonicalKey(b)) continue;
        const d = sceneDistance(a, b);
        if (d !== 0) {
          const ia = a.items[0] as Item;
          const ib = b.items[0] as Item;
          fallos.push(`${ia.glyph.kind} f${ia.attrs.fill}/t${ia.attrs.tone}/h${ia.attrs.hatch}/s${ia.attrs.stroke}`
            + ` vs f${ib.attrs.fill}/t${ib.attrs.tone}/h${ib.attrs.hatch}/s${ib.attrs.stroke}: distancia ${d}`);
        }
      }
    }
    expect(fallos.slice(0, 5)).toEqual([]);
  });

  it('en el arco, que no tiene ningún eje, flip se conserva', () => {
    // El único glifo cuyo reflejo no se obtiene girándolo: aquí `flip` es un grado
    // de libertad real y la clave tiene que guardarlo.
    const arc: Glyph = { kind: 'arc' };
    for (let r = 0; r < 24; r++) {
      expect(key(arc, r, 1), `rot=${r}`).not.toBe(key(arc, r, 0));
      // Y no coincide con NINGUNA rotación sin reflejar.
      for (let q = 0; q < 24; q++) expect(key(arc, r, 1)).not.toBe(key(arc, q, 0));
    }
  });
});

/**
 * El hash de contenido sostiene el principio P4: el banco es una caché verificable.
 * Con 32 bits la paradoja del cumpleaños situaba las colisiones hacia los 77.000
 * ítems, y el sistema promete generación prácticamente ilimitada.
 */
describe('hash de contenido', () => {
  it('I44 · devuelve 64 bits en 16 dígitos hexadecimales', () => {
    fc.assert(fc.property(fc.string(), (s) => {
      const h = hash64(s);
      expect(h).toMatch(/^[0-9a-f]{16}$/);
    }), { numRuns: 200 });
  });

  it('I45 · es determinista y sensible a cualquier cambio', () => {
    fc.assert(fc.property(fc.string({ minLength: 1 }), (s) => {
      expect(hash64(s)).toBe(hash64(s));
      expect(hash64(s)).not.toBe(hash64(`${s}.`));
    }), { numRuns: 300 });
  });

  it('I46 · no colisiona sobre el volumen que el banco va a manejar', () => {
    // 200.000 claves: por encima del punto donde un hash de 32 bits ya habría
    // colisionado con probabilidad alta (se esperaban colisiones hacia 77.000).
    const seen = new Set<string>();
    for (let i = 0; i < 200_000; i++) seen.add(hash64(`ejercicio:${i}:0.3.0`));
    expect(seen.size).toBe(200_000);
  });

  it('no se confunde con el hash que siembra el PRNG', () => {
    // Son funciones distintas a propósito: `hashString` no puede cambiar sin
    // alterar todos los ejercicios existentes, y por eso no puede crecer a 64 bits.
    expect(hash64('x')).not.toBe(hashString('x').toString(16));
    expect(hash64('x').length).toBe(16);
  });
});
