import { it } from 'vitest';

import { DEFAULT_CONFIG, generate } from '../src/generate/generator.js';
import { allFamilies } from '../src/families/registry.js';

it('distribucion de complejidad visual', () => {
  const todos: number[] = [];
  for (const f of allFamilies()) {
    const vs: number[] = [];
    for (let d = 1; d <= 10; d++) {
      for (let i = 0; i < 40; i++) {
        const r = generate(`vc:${f.id}:${d}:${i}`, { ...DEFAULT_CONFIG, family: f.id, targetDifficulty: d });
        if (r.ok) { vs.push(r.value.quality.visualComplexity); todos.push(r.value.quality.visualComplexity); }
      }
    }
    vs.sort((a, b) => a - b);
    const q = (p: number): string => (vs[Math.floor(vs.length * p)] ?? 0).toFixed(1);
    console.log(`  ${f.id.padEnd(15)} n=${String(vs.length).padStart(4)} min=${q(0)} p25=${q(0.25)} mediana=${q(0.5)} p75=${q(0.75)} p95=${q(0.95)} max=${(vs[vs.length - 1] ?? 0).toFixed(1)}`);
  }
  todos.sort((a, b) => a - b);
  const q = (p: number): string => (todos[Math.floor(todos.length * p)] ?? 0).toFixed(1);
  console.log(`\n  GLOBAL n=${todos.length} p10=${q(0.1)} p33=${q(0.33)} mediana=${q(0.5)} p66=${q(0.66)} p90=${q(0.9)} max=${(todos[todos.length - 1] ?? 0).toFixed(1)}`);
});
