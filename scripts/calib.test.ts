/**
 * Calibración de la dificultad, por familia.
 *
 * Mide dos cosas distintas que conviene no confundir:
 *
 *   - **Control**: la correlación entre la dificultad PEDIDA y la MEDIDA. Si es
 *     baja, el mando de dificultad es decorativo.
 *   - **Cobertura**: si el histograma llega a los extremos. Una r alta con todo
 *     concentrado entre 5 y 7 sigue siendo un generador de un solo nivel.
 *
 * La dificultad medida es un *a priori*: sale de la estructura del ítem, no de
 * datos de usuario. Lo que la valida de verdad es el Elo empírico, y para eso
 * hacen falta intentos. Esto es lo que se puede afirmar sin usuarios.
 *
 * Ejecutar con:  npm run calib
 */

import { it } from 'vitest';
import { DEFAULT_CONFIG, generateBatch } from '../packages/engine/src/generate/generator.js';
import type { FamilyId } from '../packages/engine/src/families/types.js';

const FAMILIES: FamilyId[] = ['series', 'grid2x2', 'grid3x3', 'analogy', 'setgrid', 'countgrid'];
const TARGETS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const PER_TARGET = 40;

function mean(v: readonly number[]): number {
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const mx = mean(xs), my = mean(ys);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i]! - mx, b = ys[i]! - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  return dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
}

it('mide el control de la dificultad por familia', () => {
  const summary: string[] = [];

  for (const family of FAMILIES) {
    console.log(`\n${'='.repeat(78)}\n  FAMILIA ${family}`);
    console.log('  objetivo | n  | medida (media ± sd) | reglas | L_min | L_act | histograma 1..10');

    const xs: number[] = [], ys: number[] = [];
    let attempted = 0, accepted = 0;

    for (const target of TARGETS) {
      const { exercises, stats } = generateBatch(
        `calib-${family}-${target}`, PER_TARGET,
        { ...DEFAULT_CONFIG, family, targetDifficulty: target },
      );
      attempted += stats.attempted;
      accepted += stats.accepted;

      if (exercises.length === 0) { console.log(`        ${String(target).padStart(2)} | 0  | —`); continue; }

      const d = exercises.map((e) => e.quality.difficulty);
      const m = mean(d);
      const sd = Math.sqrt(mean(d.map((v) => (v - m) ** 2)));
      // Un programa conjuntista tiene su única lógica en `ternary`, no en `bindings`.
      const rules = mean(exercises.map((e) =>
        e.program.ternary === undefined ? e.program.bindings.length : 1));
      const mdl = mean(exercises.map((e) => e.solve.mdlMin));
      const act = mean(exercises.map((e) => e.solve.mdlActiveMin));
      const hist = Array.from({ length: 10 }, (_, i) => d.filter((v) => v === i + 1).length)
        .map((n) => (n === 0 ? '·' : String(Math.min(9, n)))).join('');

      console.log(
        `        ${String(target).padStart(2)} | ${String(d.length).padStart(2)}`
        + ` | ${m.toFixed(2)} ± ${sd.toFixed(2)}         `
        + ` | ${rules.toFixed(2)}   | ${mdl.toFixed(1).padStart(5)} | ${act.toFixed(1).padStart(5)} | ${hist}`,
      );
      for (const v of d) { xs.push(target); ys.push(v); }
    }

    const r = pearson(xs, ys);
    const cover = new Set(ys).size;
    const rate = (accepted / attempted) * 100;
    console.log(`\n  r = ${r.toFixed(3)}  ·  niveles distintos alcanzados: ${cover}/10`
      + `  ·  rango [${Math.min(...ys)}, ${Math.max(...ys)}]  ·  aceptación ${rate.toFixed(1)}%  (n=${ys.length})`);
    summary.push(`  ${family.padEnd(8)} r=${r.toFixed(3)}  rango ${Math.min(...ys)}–${Math.max(...ys)}`
      + `  cobertura ${cover}/10  aceptación ${rate.toFixed(1)}%`);
  }

  console.log(`\n${'='.repeat(78)}\n  RESUMEN\n${summary.join('\n')}`);
});
