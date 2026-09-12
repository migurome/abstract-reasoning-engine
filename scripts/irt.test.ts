/**
 * Calibración IRT del banco real (doc 08.4, fase C).
 *
 * Ejecutar con:  npm run irt          (informe, no escribe)
 *                npm run irt -- apply (escribe parámetros y retira ítems)
 *
 * Si no hay datos suficientes lo dice y no hace nada. Eso no es un fallo del
 * trabajo: es su comportamiento correcto. Un ajuste sobre veinte respuestas
 * devuelve números con la forma exacta de un resultado y sin nada dentro, y la
 * selección los usaría como si fueran conocimiento.
 */

import { it } from 'vitest';

import { runCalibration } from '../packages/persistence/src/calibration.js';
import { countByStatus, getDb } from '../packages/persistence/src/db.js';

const APPLY = process.argv.includes('apply');

it('calibra el banco', () => {
  const d = getDb();
  const r = runCalibration(d, { apply: APPLY });

  console.log(`\n  ${'='.repeat(72)}`);
  if (!r.ran) {
    console.log(`  NO SE CALIBRA: ${r.reason}`);
    console.log(`  Respuestas registradas: ${r.nResponses} · personas: ${r.nPersons} · ítems tocados: ${r.nItems}`);
    console.log('  Los ítems siguen sirviéndose como Rasch con su Elo, que es el');
    console.log('  comportamiento correcto mientras no haya datos que lo mejoren.');
    return;
  }

  console.log(`  Calibración ${APPLY ? 'APLICADA' : '(sólo informe, no se ha escrito nada)'}`);
  console.log(`  ${r.nResponses} respuestas · ${r.nPersons} personas · ${r.nItems} ítems`);
  console.log(`  ${r.nCalibrated} con parámetros propios · ${r.iterations} iteraciones`
    + ` · converge=${r.converged} · logLik=${r.logLik.toFixed(1)} · ${r.durationMs} ms`);

  const conAlarma = r.surveillance.filter((s) => s.flags.length > 0);
  console.log(`\n  Vigilancia: ${conAlarma.length} ítems con alarma de ${r.surveillance.length}`);
  for (const s of conAlarma.slice(0, 20)) {
    console.log(`    ${s.item}  p=${s.p.toFixed(2)} r_pbis=${s.rPbis.toFixed(2)}`
      + `${s.quarantine ? '  [CUARENTENA]' : ''}`);
    for (const f of s.flags) console.log(`        ${f.code}: ${f.text}`);
  }

  if (r.quarantined.length > 0) {
    console.log(`\n  Retirados: ${r.quarantined.length}`);
    for (const q of r.quarantined) console.log(`    ${q.id} — ${q.reason}`);
  }

  console.log(`\n  Estado del banco: ${JSON.stringify(countByStatus(d))}`);
});
