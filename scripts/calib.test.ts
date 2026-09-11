import { it } from 'vitest';
import { generateBatch, DEFAULT_CONFIG } from '../packages/engine/src/generate/generator.js';

it('mide el control de la dificultad', () => {
  console.log('\n objetivo | n  | dificultad medida (media ± sd) | reglas | L_min | histograma 1..10');
  const xs: number[] = [], ys: number[] = [];
  for (const target of [1,2,3,4,5,6,7,8,9,10]) {
    const { exercises } = generateBatch(`calib-${target}`, 40, { ...DEFAULT_CONFIG, targetDifficulty: target });
    if (exercises.length === 0) { console.log(`   ${target} | 0`); continue; }
    const d = exercises.map(e => e.quality.difficulty);
    const mean = d.reduce((a,b)=>a+b,0)/d.length;
    const sd = Math.sqrt(d.reduce((a,b)=>a+(b-mean)**2,0)/d.length);
    const rules = exercises.map(e=>e.program.bindings.length).reduce((a,b)=>a+b,0)/exercises.length;
    const mdl = exercises.map(e=>e.solve.mdlMin).reduce((a,b)=>a+b,0)/exercises.length;
    const hist = Array.from({length:10},(_,i)=>d.filter(v=>v===i+1).length).map(n=>n===0?'·':String(Math.min(9,n))).join('');
    console.log(`      ${String(target).padStart(2)} | ${String(d.length).padStart(2)} | ${mean.toFixed(2)} ± ${sd.toFixed(2)}                  | ${rules.toFixed(2)}   | ${mdl.toFixed(1)}  | ${hist}`);
    for (const v of d) { xs.push(target); ys.push(v); }
  }
  const n = xs.length;
  const mx = xs.reduce((a,b)=>a+b,0)/n, my = ys.reduce((a,b)=>a+b,0)/n;
  let num=0,dx=0,dy=0;
  for (let i=0;i<n;i++){const a=xs[i]!-mx,b=ys[i]!-my;num+=a*b;dx+=a*a;dy+=b*b;}
  console.log(`\n  correlación objetivo/medida: r = ${(num/Math.sqrt(dx*dy)).toFixed(3)}  (n=${n})`);
});
