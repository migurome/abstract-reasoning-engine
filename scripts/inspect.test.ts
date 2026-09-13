import { it } from 'vitest';
import { generateBatch, DEFAULT_CONFIG } from '../packages/engine/src/generate/generator.js';
import { getOperator } from '../packages/engine/src/rules/registry.js';

const LET = ['A','B','C','D','E'];
it('vuelca ejercicios en texto', () => {
  const { exercises } = generateBatch('inspect', 3, { ...DEFAULT_CONFIG, targetDifficulty: 6 });
  for (const e of exercises) {
    console.log('\n' + '='.repeat(70));
    console.log(`seed=${e.seed}  dif=${e.quality.difficulty}  cal=${e.quality.quality}  L_min=${e.solve.mdlMin.toFixed(1)}  layout=${JSON.stringify(e.cells[0]!.layout)}`);
    console.log('ADN: ' + e.program.bindings.map(b => `${b.op}/${b.channel} ${JSON.stringify(b.params)}`).join('  |  '));
    e.cells.forEach((c, i) => {
      console.log(`  celda ${i+1}: ` + c.items.map(it =>
        `${it.glyph.kind}${it.glyph.n ?? ''}@s${it.slot} rot${it.attrs.rot} tono${it.attrs.tone} relleno${it.attrs.fill} tam${it.attrs.size}`).join('   '));
    });
    e.options.forEach((o, i) => {
      console.log(`  ${LET[i]}${o.isKey?' *CLAVE*':'        '}: ` + o.scene.items.map(it =>
        `${it.glyph.kind}${it.glyph.n ?? ''}@s${it.slot} rot${it.attrs.rot} tono${it.attrs.tone} relleno${it.attrs.fill} tam${it.attrs.size}`).join('   ') + `   [${o.errorLabel ?? ''}]`);
    });
    console.log('  razones: ' + e.derivation.reasons.map(r => r.text.es).join(' || '));
  }
});
