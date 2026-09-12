/**
 * Los trabajos EN LOTE sobre el banco real: calibración IRT, vigilancia,
 * arranque en frío y logit de elección de distractor (fases 11 y 12).
 *
 * Ejecutar con:  npm run irt          (informe, no escribe)
 *                npm run irt -- apply (escribe parámetros y retira ítems)
 *
 * Si no hay datos suficientes lo dice y no hace nada. Eso no es un fallo del
 * trabajo: es su comportamiento correcto. Un ajuste sobre veinte respuestas
 * devuelve números con la forma exacta de un resultado y nada dentro, y la
 * selección los usaría como si fueran conocimiento.
 *
 * Los tres modelos viven aquí juntos porque comparten esa condición y esa fuente:
 * ninguno puede correr sin intentos reales, y los tres leen la misma tabla. Que
 * la fase 12 no tuviera entrada sobre datos reales —sólo existía dentro de la
 * cohorte simulada— era un despiste, no una decisión.
 */

import { it } from 'vitest';

import { FEATURE_NAMES } from '../packages/engine/src/index.js';
import { runCalibration } from '../packages/persistence/src/calibration.js';
import { countByStatus, explainSelection, getDb } from '../packages/persistence/src/db.js';
import { runChoiceModel, runColdStart } from '../packages/persistence/src/learning.js';

const APPLY = process.argv.includes('apply');

/** Taxonomía de errores del motor (doc 07.2), en orden fijo. */
const VOCAB = [
  'LOCAL_PERTURBATION', 'RULE_INVERTED', 'RULE_OMITTED', 'RULE_MAGNITUDE',
  'PHASE_OFF_BY_ONE', 'LAST_CELL_REPEATED', 'CHANNEL_SWAPPED', 'WRONG_SELECTOR',
  'WRONG_AXIS', 'ACCEL_AS_LINEAR', 'CELL_COPIED', 'SET_WRONG_OP', 'SET_OPERANDS_SWAPPED',
];

it('ejecuta los trabajos en lote', () => {
  const d = getDb();

  console.log(`\n  ${'='.repeat(72)}`);
  console.log(`  ${APPLY ? 'APLICANDO' : 'INFORME — no se escribe nada'}`);

  // ── Calibración y vigilancia (fase 11) ────────────────────────────────────
  console.log('\n  ── Calibración IRT ──');
  const cal = runCalibration(d, { apply: APPLY });

  if (!cal.ran) {
    console.log(`    no se calibra: ${cal.reason}`);
    console.log(`    ${cal.nResponses} respuestas · ${cal.nPersons} personas · ${cal.nItems} ítems`);
    console.log('    Los ítems se sirven como Rasch con su Elo, que es el comportamiento');
    console.log('    correcto mientras no haya datos que lo mejoren.');
  } else {
    console.log(`    ${cal.nResponses} respuestas · ${cal.nPersons} personas · ${cal.nItems} ítems`);
    console.log(`    ${cal.nCalibrated} con parámetros propios · ${cal.iterations} iteraciones`
      + ` · converge=${cal.converged} · logLik=${cal.logLik.toFixed(1)} · ${cal.durationMs} ms`);

    const conAlarma = cal.surveillance.filter((s) => s.flags.length > 0);
    console.log(`\n    Vigilancia: ${conAlarma.length} ítems con alarma de ${cal.surveillance.length}`);
    for (const s of conAlarma.slice(0, 20)) {
      console.log(`      ${s.item}  p=${s.p.toFixed(2)} r_pbis=${s.rPbis.toFixed(2)}`
        + `${s.quarantine ? '  [CUARENTENA]' : ''}`);
      for (const f of s.flags) console.log(`          ${f.code}: ${f.text}`);
    }
    if (cal.quarantined.length > 0) {
      console.log(`\n    Retirados: ${cal.quarantined.length} — encabezan la cola de revisión.`);
      for (const q of cal.quarantined) console.log(`      ${q.id} — ${q.reason}`);
    }
  }

  // ── Arranque en frío (fase 12) ────────────────────────────────────────────
  console.log('\n  ── Arranque en frío ──');
  const prior = FEATURE_NAMES.indexOf('dificultad_estructural');
  const cold = runColdStart(d, { featureNames: FEATURE_NAMES, priorColumn: prior, apply: APPLY });

  if (!cold.ran) {
    console.log(`    no se entrena: ${cold.reason}`);
  } else if (cold.report !== null) {
    console.log(`    ${cold.nTrain} ítems de entrenamiento · modelo ${cold.report.model?.kind}`);
    console.log(`    fórmula estructural sola   ${cold.report.baselineRmse.toFixed(3)}`);
    console.log(`    modelo con ${FEATURE_NAMES.length} columnas    ${cold.report.cvRmse.toFixed(3)}`);
    console.log(`    ¿merece la pena? ${cold.report.worthIt}`);
    if (cold.reason !== undefined) console.log(`    ${cold.reason}`);
    console.log(`    predicciones escritas: ${cold.nPredicted}`);
    console.log(`    columnas más influyentes: ${cold.topFeatures.slice(0, 6).map((f) => f.name).join(', ')}`);
  }

  // ── Elección de distractor (fase 12) ──────────────────────────────────────
  console.log('\n  ── Logit de elección de distractor ──');
  const eleccion = runChoiceModel(d, VOCAB, { apply: APPLY });

  if (!eleccion.ran) {
    console.log(`    no se ajusta: ${eleccion.reason}`);
  } else {
    console.log(`    ${eleccion.nChoices} elecciones erróneas · converge=${eleccion.converged}`
      + ` · logLik=${eleccion.logLik.toFixed(1)}`);
    console.log('    atractivo medido de cada error, para contrastar con la tabla');
    console.log('    PLAUSIBILITY escrita a mano en distract/distractors.ts:');
    const etiquetas = eleccion.coefficients
      .filter((c) => c.name.startsWith('etq:') && !c.name.endsWith('×θ') && Number.isFinite(c.se))
      .sort((a, b) => b.beta - a.beta);
    for (const c of etiquetas) {
      console.log(`      ${c.name.slice(4).padEnd(22)} ×${c.odds.toFixed(2)}   (± ${c.se.toFixed(2)})`);
    }
  }

  // ── Por qué se sirve lo que se sirve ──────────────────────────────────────
  //
  // La selección adaptativa es la única parte del sistema que decide algo sin
  // dar razones, y el proyecto no admite eso en ninguna otra: cada ejercicio
  // trae su derivación y cada distractor su etiqueta. Aquí está la de la entrega.
  console.log('\n  ── Qué serviría ahora mismo, y por qué ──');
  for (const theta of [1000, 1200, 1500]) {
    const top = explainSelection(d, theta, [], 3);
    console.log(`    habilidad ${theta}:`);
    for (const t of top) {
      console.log(`      ${t.id}`);
      console.log(`        información ${t.information.toFixed(3)}`
        + ` · a=${t.a.toFixed(2)} b=${t.b.toFixed(2)}`
        + ` · ${t.calibrated ? 'calibrado' : 'sin calibrar (Rasch con su Elo)'}`);
    }
  }

  console.log(`\n  Estado del banco: ${JSON.stringify(countByStatus(d))}`);
});
