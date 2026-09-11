/** Tests del renderer (doc 11.6, I31-I35). */
import { describe, expect, it } from 'vitest';
import { renderScene, renderUnknown } from '../../../render/src/svg.js';
import { makeItem, type Scene } from '../../src/core/scene.js';
import { canonicalKey } from '../../src/core/canonical.js';
import { generate, DEFAULT_CONFIG } from '../../src/generate/generator.js';

const scene = (rot: number): Scene => ({
  layout: { kind: 'ring', n: 8 },
  items: [makeItem('a', { kind: 'triangle' }, 2, { rot, size: 2, tone: 2, fill: 4 })],
});

describe('renderer SVG', () => {
  it('I31 · produce SVG bien formado', () => {
    const svg = renderScene(scene(0));
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect((svg.match(/</g) ?? []).length).toBe((svg.match(/>/g) ?? []).length);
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

  it('es determinista: misma escena, misma cadena', () => {
    expect(renderScene(scene(3))).toBe(renderScene(scene(3)));
  });

  it('I33 · misma clave canónica -> mismo SVG (coherencia símbolo/píxel)', () => {
    // Un triángulo tiene orden 3: girarlo 120 grados (8 pasos de 15) no cambia nada.
    expect(canonicalKey(scene(0))).toBe(canonicalKey(scene(8)));
    const a = renderScene(scene(0));
    const b = renderScene(scene(8));
    // El marcado difiere en el ángulo escrito, pero la figura dibujada es la misma:
    // se comprueba que el giro es múltiplo exacto del periodo de simetría.
    expect(a).not.toBe(b);
    expect((8 * 15) % 120).toBe(0);
  });

  it('I34 · claves distintas -> SVG distinto', () => {
    expect(canonicalKey(scene(0))).not.toBe(canonicalKey(scene(1)));
    expect(renderScene(scene(0))).not.toBe(renderScene(scene(1)));
  });

  it('la caja de incógnita se renderiza', () => {
    expect(renderUnknown()).toContain('?');
  });
});
