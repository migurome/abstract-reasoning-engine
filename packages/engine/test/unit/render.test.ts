/** Tests del renderer (doc 11.6, I31-I35). */
import { describe, expect, it } from 'vitest';
import { renderScene, renderUnknown } from '../../../render/src/svg.js';
import { xmlProblems } from '../../../render/src/xml.js';
import { allFamilies } from '../../src/families/registry.js';
import { makeItem, slotCount, type Scene } from '../../src/core/scene.js';
import { GLYPH_ALPHABET, SIZE, STROKE } from '../../src/core/lattices.js';
import { coverage, inkOf, iou } from './raster.js';
import { canonicalKey } from '../../src/core/canonical.js';
import { generate, DEFAULT_CONFIG } from '../../src/generate/generator.js';

const scene = (rot: number): Scene => ({
  layout: { kind: 'ring', n: 8 },
  items: [makeItem('a', { kind: 'triangle' }, 2, { rot, size: 2, tone: 2, fill: 4 })],
});

/**
 * Extremos de TODAS las primitivas que el renderer emite. Se comprueba la
 * geometría emitida, no una aproximación: si una coordenada cae fuera del
 * viewBox, el navegador la recorta y el usuario ve una figura truncada.
 */
function outsideViewBox(svg: string): string[] {
  const bad: string[] = [];
  const see = (what: string, x: number, y: number): void => {
    if (x < -0.5 || y < -0.5 || x > 100.5 || y > 100.5) bad.push(`${what} ${x.toFixed(1)},${y.toFixed(1)}`);
  };
  // Se excluyen SÓLO el fondo (rect sin `x`) y el marco (el único con ese trazo).
  // Excluir todos los `rect` dejaba fuera al glifo `square`, que se emite así: el
  // test parecía verde y no miraba una de las diez formas del catálogo.
  const body = svg
    .replace(/<rect(?![^>]*\bx=)[^>]*\/>/g, '')
    .replace(/<rect[^>]*stroke="#2f3742"[^>]*\/>/g, '')
    .replace(/<g stroke="#c8ced6".*?<\/g>/g, '');

  for (const m of body.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)) {
    const [x, y, w, h] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    // Un cuadrado puede llevar `transform="rotate(...)"`: al girar, la esquina más
    // lejana queda a media diagonal del centro, no a medio lado.
    const cx = x + w / 2, cy = y + h / 2;
    const half = Math.hypot(w, h) / 2;
    see('rect', cx - half, cy - half);
    see('rect', cx + half, cy + half);
  }

  for (const m of body.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([-\d.]+)"/g)) {
    const [cx, cy, r] = [Number(m[1]), Number(m[2]), Number(m[3])];
    see('circle', cx - r, cy - r);
    see('circle', cx + r, cy + r);
  }
  for (const m of body.matchAll(/points="([-\d., ]+)"/g)) {
    for (const p of (m[1] as string).trim().split(/\s+/)) {
      const [x, y] = p.split(',').map(Number);
      see('punto', x as number, y as number);
    }
  }
  for (const m of body.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)) {
    see('line', Number(m[1]), Number(m[2]));
    see('line', Number(m[3]), Number(m[4]));
  }
  for (const m of body.matchAll(/<path d="([^"]*)"/g)) {
    const nums = ((m[1] as string).match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    // "A rx ry rot arc sweep x y": los cinco primeros no son coordenadas.
    const d = m[1] as string;
    if (d.includes('A')) continue;
    for (let i = 0; i + 1 < nums.length; i += 2) see('path', nums[i] as number, nums[i + 1] as number);
  }
  return bad;
}

describe('renderer SVG', () => {
  it('I31 · produce XML bien formado, en TODO el catálogo de glifos y atributos', () => {
    // La versión anterior contaba «<» y «>»: un atributo repetido no altera esa
    // cuenta. `arrow`, `cross` y `arc` salían con dos `fill` y 30 de las 790
    // figuras del primer banco EPSO no se pintaban. Por eso se recorre el
    // producto entero glifo × relleno × giro × reflexión, no una escena de ejemplo.
    const bad: string[] = [];
    for (const kind of GLYPH_ALPHABET) {
      for (let fill = 0; fill < 5; fill++) {
        for (const rot of [0, 3, 6]) {
          for (const flip of [0, 1] as const) {
            const s: Scene = {
              layout: { kind: 'ring', n: 8 },
              items: [makeItem('a', { kind } as Scene['items'][number]['glyph'], 2, { rot, flip, fill, tone: 2, size: 2, stroke: 1 })],
            };
            const svg = renderScene(s);
            const p = xmlProblems(svg);
            if (p.length > 0) bad.push(`${kind} relleno=${fill} giro=${rot} reflexión=${flip}: ${p[0]}`);
            expect(svg.startsWith('<svg') && svg.endsWith('</svg>')).toBe(true);
          }
        }
      }
    }
    expect(bad).toEqual([]);
    expect(xmlProblems(renderUnknown())).toEqual([]);
  });

  it('I31 · y en ejercicios reales de todas las familias', () => {
    const bad: string[] = [];
    for (const f of allFamilies()) {
      for (let i = 0; i < 6; i++) {
        const r = generate(`xml:${f.id}:${i}`, { ...DEFAULT_CONFIG, family: f.id, targetDifficulty: (i % 10) + 1 });
        if (!r.ok) continue;
        for (const cell of [...r.value.cells, ...r.value.options.map((o) => o.scene)]) {
          const p = xmlProblems(renderScene(cell));
          if (p.length > 0) bad.push(`${f.id} ${r.value.seed}: ${p[0]}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('un glifo sin relleno visible se pinta sin relleno, también como HTML', () => {
    // Como HTML gana el PRIMER atributo repetido: con el defecto, un arco con
    // relleno salía relleno en la web aunque el modelo canónico lo declare
    // invisible. Lo que se exige ahora es que el único `fill` del trazo sea none.
    for (const kind of ['line', 'arrow', 'cross', 'arc'] as const) {
      const s: Scene = {
        layout: { kind: 'ring', n: 8 },
        items: [makeItem('a', { kind }, 2, { fill: 4, tone: 2, size: 2 })],
      };
      const fills = [...renderScene(s, { showGuides: false, frame: false }).matchAll(/<(?:path|line)\b[^>]*>/g)]
        .map((m) => [...m[0].matchAll(/\sfill="([^"]*)"/g)].map((x) => x[1]));
      expect(fills, kind).toEqual([['none']]);
    }
  });

  it('el comprobador de XML rechaza lo que rechaza un parser estricto', () => {
    // Un comprobador escrito a mano que no puede fallar sería el mismo error otra
    // vez: cada regla se rompe aquí a propósito.
    expect(xmlProblems('<svg viewBox="0 0 1 1"><g fill="none"><path d="M 0 0"/></g><text>a &amp; b</text></svg>')).toEqual([]);
    const casos: [string, string][] = [
      ['<svg><path fill="a" fill="b"/></svg>', 'duplicado'],
      ['<svg><path d="x"fill="b"/></svg>', 'espacio'],
      ['<svg><path d=x/></svg>', 'comillas'],
      ['<svg><g></svg>', 'cierra'],
      ['<svg><g>', 'sin cerrar'],
      ['<svg/><svg/>', 'raíz'],
      ['<svg>a & b</svg>', 'entidad'],
      ['<svg><path d="<"/></svg>', '«<»'],
      ['<svg attr/>', 'valor'],
      ['texto<svg/>', 'fuera'],
      ['<!DOCTYPE svg><svg/>', 'no abre'],
      ['', 'raíz'],
    ];
    for (const [xml, esperado] of casos) expect(xmlProblems(xml).join(' | '), xml).toContain(esperado);
  });

  it('I35 · nunca emite NaN ni Infinity', () => {
    for (let i = 0; i < 200; i++) {
      const r = generate(`render:${i}`, DEFAULT_CONFIG);
      if (!r.ok) continue;
      for (const cell of [...r.value.cells, ...r.value.options.map((o) => o.scene)]) {
        const svg = renderScene(cell);
        expect(svg).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
  });

  it('I32 · nada se dibuja fuera del viewBox, en ningún layout ni tamaño', () => {
    const layouts: Scene['layout'][] = [
      { kind: 'ring', n: 6 }, { kind: 'ring', n: 8 }, { kind: 'ring', n: 12 },
      { kind: 'row', n: 3 }, { kind: 'row', n: 5 }, { kind: 'row', n: 8 },
      { kind: 'grid', rows: 2, cols: 3 }, { kind: 'grid', rows: 3, cols: 3 },
      { kind: 'stack', n: 3 }, { kind: 'free', n: 12 },
    ];
    const glyphs = ['dot', 'circle', 'square', 'triangle', 'polygon', 'star',
      'line', 'arrow', 'cross', 'arc'] as const;

    const offenders: string[] = [];
    for (const layout of layouts) {
      const n = slotCount(layout);
      for (const g of glyphs) {
        for (let size = 0; size < SIZE.length; size++) {
          for (let stroke = 0; stroke < STROKE.length; stroke++) {
            for (const slot of [0, Math.floor(n / 2), n - 1]) {
              for (const rot of [0, 3, 6, 11, 17]) {
                const sc: Scene = {
                  layout,
                  items: [makeItem('x', { kind: g, n: 5 }, slot, { size, stroke, rot, tone: 2, fill: 4 })],
                };
                const bad = outsideViewBox(renderScene(sc));
                if (bad.length > 0) offenders.push(`${layout.kind} ${g} size=${size} slot=${slot}: ${bad[0]}`);
              }
            }
          }
        }
      }
    }
    expect(offenders.slice(0, 5)).toEqual([]);
  });

  it('I32 · tampoco en ejercicios reales de ninguna familia', () => {
    const offenders: string[] = [];
    for (const family of ['series', 'grid2x2', 'grid3x3', 'analogy', 'setgrid'] as const) {
      for (let i = 0; i < 40; i++) {
        const r = generate(`vb:${family}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1 });
        if (!r.ok) continue;
        for (const sc of [...r.value.cells, ...r.value.options.map((o) => o.scene)]) {
          const bad = outsideViewBox(renderScene(sc, { size: 100 }));
          if (bad.length > 0) offenders.push(`${family} ${r.value.seed}: ${bad[0]}`);
        }
      }
    }
    expect(offenders.slice(0, 5)).toEqual([]);
  });

  it('el canal de tamaño sigue siendo estrictamente creciente y visible', () => {
    // Acotar el radio no puede costar la legibilidad del canal `size`: si dos
    // tamaños consecutivos no se distinguen, una progresión de tamaño deja de
    // ser resoluble.
    for (const layout of [{ kind: 'row', n: 5 }, { kind: 'ring', n: 8 }] as const) {
      const radii = Array.from({ length: SIZE.length }, (_, size) => {
        const sc: Scene = { layout, items: [makeItem('x', { kind: 'circle' }, 0, { size, tone: 2, fill: 4 })] };
        return Number(/r="([-\d.]+)"/.exec(renderScene(sc, { showGuides: false }).replace(/<rect[^>]*\/>/g, ''))?.[1] ?? 0);
      });
      for (let i = 1; i < radii.length; i++) {
        expect(radii[i]!, `${layout.kind}: tamaño ${i} no es mayor que ${i - 1}`).toBeGreaterThan(radii[i - 1]!);
      }
      expect(radii[0]!, `${layout.kind}: el tamaño mínimo es invisible`).toBeGreaterThan(2);
    }
  });

  it('es determinista: misma escena, misma cadena', () => {
    expect(renderScene(scene(3))).toBe(renderScene(scene(3)));
  });

  it('I33 · misma clave canónica -> misma IMAGEN (coherencia símbolo/píxel)', () => {
    // Un triángulo tiene orden 3: girarlo 120 grados (8 pasos de 15) no cambia nada.
    expect(canonicalKey(scene(0))).toBe(canonicalKey(scene(8)));

    const a = renderScene(scene(0));
    const b = renderScene(scene(8));
    // El MARCADO difiere (el ángulo escrito no es el mismo)...
    expect(a).not.toBe(b);
    // ...pero la IMAGEN no. Comprobarlo sobre píxeles y no sobre cadenas es lo que
    // convierte esta invariante en la unión real entre lo simbólico y lo visual.
    expect(iou(coverage(a), coverage(b))).toBeGreaterThan(0.98);
  });

  it('I34 · claves distintas -> imágenes DISTINGUIBLES', () => {
    // Ésta es la dirección peligrosa, y la que las cadenas no cubrían: dos SVG
    // distintos pueden pintar lo mismo, y entonces el usuario ve dos opciones
    // idénticas por más que el motor las crea diferentes.
    expect(canonicalKey(scene(0))).not.toBe(canonicalKey(scene(1)));
    expect(iou(coverage(renderScene(scene(0))), coverage(renderScene(scene(1))))).toBeLessThan(0.97);
  });

  it('I68 · clave y píxeles coinciden sobre TODO el grupo de rotación y reflexión', () => {
    // I33 e I34 comprueban la coherencia símbolo/píxel sobre casos elegidos a mano.
    // Ésta la comprueba EXHAUSTIVAMENTE sobre el espacio entero en el que la
    // canonicalización toma decisiones geométricas: los diez glifos, los 24 giros y
    // los dos reflejos. 480 escenas, 11.040 parejas por glifo.
    //
    // Existe porque ahí había un defecto en las DOS direcciones a la vez, en seis de
    // los diez glifos, y ninguna prueba lo veía. `flip` se dibuja como
    // `rotate(...) scale(-1 1)`, que en SVG significa reflejar primero y girar
    // después; la canonicalización aplicaba la identidad del grupo diédrico en el
    // orden contrario. Además, la flecha resultó tener eje de simetría horizontal
    // —su reflejo es media vuelta— y el modelo no lo contemplaba.
    //
    // La rama estaba muerta porque nada pone `flip` a 1. Muerta por accidente, no
    // por diseño: el día que una regla use el canal, esta prueba es lo que impide
    // que el usuario vea dos opciones idénticas.
    const fallos: string[] = [];

    for (const kind of GLYPH_ALPHABET) {
      const casos: { rot: number; flip: 0 | 1; key: string; grid: Uint8Array }[] = [];
      for (let rot = 0; rot < 24; rot++) {
        for (const flip of [0, 1] as const) {
          const s: Scene = {
            layout: { kind: 'ring', n: 8 },
            items: [makeItem('a', { kind, n: 5 }, 2, { rot, flip, size: 3, tone: 2, fill: 4, stroke: 2 })],
          };
          casos.push({ rot, flip, key: canonicalKey(s), grid: coverage(renderScene(s)) });
        }
      }

      for (let i = 0; i < casos.length; i++) {
        for (let j = i + 1; j < casos.length; j++) {
          const a = casos[i] as (typeof casos)[number];
          const b = casos[j] as (typeof casos)[number];
          const v = iou(a.grid, b.grid);
          const dónde = `${kind} (rot ${a.rot}, flip ${a.flip}) vs (rot ${b.rot}, flip ${b.flip})`;

          if (v > 0.98 && a.key !== b.key) {
            fallos.push(`${dónde}: se ven IGUALES (IoU ${v.toFixed(3)}) y tienen claves distintas`);
          }
          if (a.key === b.key && v <= 0.98) {
            fallos.push(`${dónde}: misma clave y se ven DISTINTOS (IoU ${v.toFixed(3)})`);
          }
        }
      }
    }

    expect(fallos.slice(0, 6)).toEqual([]);
  });

  it('I34 · ninguna pareja de opciones se ve igual, en ninguna familia', () => {
    // La comprobación que de verdad protege al usuario, sobre ejercicios reales.
    const offenders: string[] = [];
    for (const family of ['series', 'grid2x2', 'grid3x3', 'analogy', 'setgrid'] as const) {
      for (let i = 0; i < 25; i++) {
        const r = generate(`px:${family}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1 });
        if (!r.ok) continue;
        const grids = r.value.options.map((o) => coverage(renderScene(o.scene, { size: 100 })));
        for (let a = 0; a < grids.length; a++) {
          for (let b = a + 1; b < grids.length; b++) {
            const v = iou(grids[a] as Uint8Array, grids[b] as Uint8Array);
            if (v >= 0.97) offenders.push(`${family} ${r.value.seed}: opciones ${a} y ${b} IoU=${v.toFixed(3)}`);
          }
        }
      }
    }
    expect(offenders.slice(0, 5)).toEqual([]);
  });

  it('ninguna figura sale en blanco', () => {
    // Una opción vacía se descarta de un vistazo y no mide nada. El motor razona
    // sobre elementos; sólo el píxel sabe si se llegaron a ver.
    const empties: string[] = [];
    for (const family of ['series', 'grid2x2', 'grid3x3', 'analogy', 'setgrid'] as const) {
      for (let i = 0; i < 15; i++) {
        const r = generate(`ink:${family}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1 });
        if (!r.ok) continue;
        for (const [k, o] of r.value.options.entries()) {
          const ink = inkOf(coverage(renderScene(o.scene, { size: 100 })));
          if (ink < 4) empties.push(`${family} ${r.value.seed} opción ${k}: ${ink} px`);
        }
      }
    }
    expect(empties.slice(0, 5)).toEqual([]);
  });

  it('la caja de incógnita se renderiza', () => {
    expect(renderUnknown()).toContain('?');
  });
});
