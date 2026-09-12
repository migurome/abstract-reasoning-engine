/**
 * Cohorte SIMULADA sobre el banco real: el ciclo completo de la fase 11, de punta
 * a punta, sin usuarios.
 *
 * Ejecutar con:  npm run cohorte
 *
 * ── QUÉ DEMUESTRA Y QUÉ NO ──────────────────────────────────────────────────
 *
 * Demuestra que la cañería funciona: que la selección adaptativa sirve ítems, que
 * los intentos se registran, que el Elo se mueve, que el calibrador lee esos
 * intentos y devuelve parámetros, que la vigilancia los examina y que un ítem
 * corrupto acaba retirado. Todo eso pasa por el código real y el esquema real.
 *
 * NO demuestra que los ítems del banco se comporten así. Las respuestas se
 * simulan A PARTIR DEL MODELO, de modo que recuperar el modelo prueba la
 * implementación y no la realidad. Confundir las dos cosas sería el error clásico
 * de la simulación: creerse los números porque salen bonitos.
 *
 * Lo que sí es una medida legítima: comparar, sobre los mismos datos simulados,
 * cuánto se acerca a la dificultad verdadera el Elo online frente a la
 * calibración en lote. Ahí las dos vías compiten en igualdad.
 *
 * Nada de esto toca `data/are.db`: se trabaja sobre una copia en memoria.
 */

import { it } from 'vitest';

import { FEATURE_NAMES } from '../packages/engine/src/index.js';
import { eloToLogits, logitsToElo, probCorrect, type ItemParams } from '../packages/psych/src/index.js';
import { runCalibration } from '../packages/persistence/src/calibration.js';
import { diagnoseUser, runChoiceModel, runColdStart } from '../packages/persistence/src/learning.js';
import {
  getAbility, getDb, openMemoryDb, pickForAbility, recordAttempt,
} from '../packages/persistence/src/db.js';

const USERS = 2000;
const ITEMS_PER_USER = 26;

/**
 * Atractivo «verdadero» de cada tipo de error, para la simulación.
 *
 * Son los números que la tabla `PLAUSIBILITY` del generador intenta adivinar a
 * mano. Aquí se plantan a propósito para ver si el logit los recupera; si las
 * elecciones erróneas se repartieran al azar —como hacía la primera versión de
 * esta simulación— el modelo diría correctamente que no hay nada que medir, y no
 * se vería si sabe medir.
 *
 * Vale la pena repetir la advertencia de la cabecera: recuperar esto demuestra
 * que el estimador funciona, no que la gente se equivoque así.
 */
const ATRACTIVO: Record<string, number> = {
  RULE_INVERTED: 3.0, SET_WRONG_OP: 2.6, PHASE_OFF_BY_ONE: 2.2, RULE_OMITTED: 2.0,
  ACCEL_AS_LINEAR: 1.8, RULE_MAGNITUDE: 1.5, WRONG_AXIS: 1.3, LAST_CELL_REPEATED: 1.2,
  WRONG_SELECTOR: 1.1, SET_OPERANDS_SWAPPED: 1.0, CHANNEL_SWAPPED: 0.9,
  CELL_COPIED: 0.7, LOCAL_PERTURBATION: 0.4,
};

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(r: () => number): number {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

it('simula una cohorte y calibra el banco', () => {
  const r = rng(20260912);
  const source = getDb();
  const mem = openMemoryDb();

  // ── Copia del banco ───────────────────────────────────────────────────────
  const cols = (source.prepare('PRAGMA table_info(exercises)').all() as Record<string, unknown>[])
    .map((c) => c['name'] as string);
  const rows = source.prepare("SELECT * FROM exercises WHERE status = 'published'")
    .all() as Record<string, unknown>[];
  const ins = mem.prepare(
    `INSERT INTO exercises (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
  );
  for (const row of rows) ins.run(...cols.map((c) => row[c] as never));
  console.log(`\n  ${rows.length} ejercicios copiados a una base en memoria`);

  // ── Parámetros «verdaderos» ───────────────────────────────────────────────
  // La dificultad verdadera se toma del a priori estructural, que es la mejor
  // conjetura que el motor tiene; la discriminación se sortea, porque el motor no
  // tiene ninguna forma de conjeturarla — y esa es justamente la magnitud que
  // esta fase añade.
  const truth = new Map<string, ItemParams>();
  const keyOf = new Map<string, number>();
  for (const row of rows) {
    const id = row['id'] as string;
    keyOf.set(id, Number(row['key_index']));
    truth.set(id, {
      a: 0.6 + r() * 1.3,
      b: eloToLogits(800 + Number(row['difficulty_prior']) * 120) + normal(r) * 0.3,
      c: 0.2,
    });
  }

  // Un ítem con DOBLE SOLUCIÓN, inyectado a propósito. Para el motor es perfecto:
  // pasó las cinco puertas. El único juez capaz de verlo son los datos.
  const corrupto = rows[Math.floor(rows.length / 2)]?.['id'] as string;
  const claveCorrupta = keyOf.get(corrupto) as number;
  const rivalCorrupta = (claveCorrupta + 2) % 5;
  console.log(`  ítem corrupto inyectado: ${corrupto} (su opción ${rivalCorrupta} también es válida)`);

  // ── La cohorte responde ───────────────────────────────────────────────────
  let servidos = 0;
  const expuestos = new Map<string, number>();
  for (let u = 0; u < USERS; u++) {
    const userKey = `sim-${u}`;
    const theta = normal(r);
    const vistos: string[] = [];

    for (let t = 0; t < ITEMS_PER_USER; t++) {
      const ab = getAbility(mem, userKey);
      // La misma semilla gobierna la entrega y las respuestas: sin esto la
      // simulación daba cifras distintas en cada pasada.
      const picked = pickForAbility(mem, ab.theta, vistos, 1, { random: r });
      const ex = picked[0];
      if (ex === undefined) break;
      vistos.push(ex.id);
      servidos += 1;
      expuestos.set(ex.id, (expuestos.get(ex.id) ?? 0) + 1);

      const params = truth.get(ex.id) as ItemParams;
      const key = keyOf.get(ex.id) as number;
      let chosen: number;

      if (ex.id === corrupto && r() < 1 / (1 + Math.exp(-1.6 * theta))) {
        // Quien razona bien ve la segunda lectura y marca la otra opción, que el
        // ítem cuenta como fallo.
        chosen = rivalCorrupta;
      } else if (r() < probCorrect(theta, params)) {
        chosen = key;
      } else {
        // El fallo no cae al azar: cae donde el tipo de error atrae más.
        const opts = ex.options as { errorLabel: string | null }[];
        const fallos = opts
          .map((o, i) => ({ i, w: i === key ? 0 : (ATRACTIVO[o.errorLabel ?? ''] ?? 1) }))
          .filter((x) => x.w > 0);
        const total = fallos.reduce((acc, x) => acc + x.w, 0);
        let u = r() * total;
        chosen = fallos[fallos.length - 1]?.i ?? 0;
        for (const f of fallos) {
          u -= f.w;
          if (u <= 0) { chosen = f.i; break; }
        }
      }

      recordAttempt(mem, {
        userKey, sessionId: `s-${u}`, exerciseId: ex.id,
        chosenIdx: chosen, isCorrect: chosen === key,
        latencyMs: 8000 + Math.floor(r() * 30000), nChanges: 0,
        abandoned: false, errorLabel: null, positionInSet: t,
        engineVersion: ex.engineVersion,
      });
    }
  }
  const veces = [...expuestos.values()].sort((a, b) => a - b);
  console.log(`  ${USERS} usuarios · ${servidos} respuestas`);
  console.log(`  Exposición: ${expuestos.size} de ${rows.length} ítems servidos alguna vez`
    + ` · el menos servido ${veces[0] ?? 0} veces · el más servido ${veces[veces.length - 1] ?? 0}`);

  // ── Calibración y vigilancia ──────────────────────────────────────────────
  const res = runCalibration(mem, { minResponses: 120, minTotal: 500, apply: true });
  if (!res.ran) {
    console.log(`  NO SE CALIBRA: ${res.reason}`);
    return;
  }

  console.log(`\n  Calibración: ${res.nCalibrated} de ${res.nItems} ítems con parámetros propios`
    + ` · ${res.iterations} iteraciones · converge=${res.converged} · ${res.durationMs} ms`);

  // ── ¿Mejora la calibración al Elo? ────────────────────────────────────────
  // Las dos estiman lo mismo —la dificultad— sobre los mismos datos. Es la
  // comparación que decide si la fase paga lo que cuesta.
  const irt = mem.prepare('SELECT exercise_id, a, b, n_responses FROM item_irt')
    .all() as Record<string, unknown>[];
  const eloNow = new Map(
    (mem.prepare('SELECT id, elo FROM exercises').all() as Record<string, unknown>[])
      .map((x) => [x['id'] as string, Number(x['elo'])]),
  );

  let errElo = 0;
  let errIrt = 0;
  let n = 0;
  const aHat: number[] = [];
  const aTrue: number[] = [];
  for (const row of irt) {
    const id = row['exercise_id'] as string;
    const real = truth.get(id) as ItemParams;
    errIrt += Math.abs(Number(row['b']) - real.b);
    errElo += Math.abs(eloToLogits(eloNow.get(id) as number) - real.b);
    aHat.push(Number(row['a']));
    aTrue.push(real.a);
    n += 1;
  }

  const mean = (v: number[]): number => v.reduce((x, y) => x + y, 0) / v.length;
  const pear = (): number => {
    const mx = mean(aTrue);
    const my = mean(aHat);
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < aTrue.length; i++) {
      const p = (aTrue[i] as number) - mx;
      const q = (aHat[i] as number) - my;
      num += p * q; dx += p * p; dy += q * q;
    }
    return num / Math.sqrt(dx * dy);
  };

  console.log(`\n  Error medio de la dificultad, en logits, sobre ${n} ítems calibrados:`);
  console.log(`    Elo online   ${(errElo / n).toFixed(3)}`);
  console.log(`    IRT en lote  ${(errIrt / n).toFixed(3)}`
    + `   (${(((errElo - errIrt) / errElo) * 100).toFixed(0)} % menos)`);
  console.log(`  Discriminación recuperada: r=${pear().toFixed(3)}`
    + ` — es la magnitud que el Elo no puede ni representar`);

  // ── El ítem corrupto ──────────────────────────────────────────────────────
  const s = res.surveillance.find((x) => x.item === corrupto);
  console.log('\n  El ítem con doble solución:');
  if (s === undefined) {
    console.log('    no llegó a servirse lo suficiente para juzgarlo');
  } else {
    console.log(`    r_pbis=${s.rPbis.toFixed(2)} · p=${s.p.toFixed(2)}`
      + ` · ${s.nResponses} respuestas · retirado=${s.quarantine}`);
    for (const f of s.flags) console.log(`      ${f.code}: ${f.text}`);
  }

  const falsosPositivos = res.quarantined.filter((q) => q.id !== corrupto);
  console.log(`\n  Retirados en total: ${res.quarantined.length}`
    + ` (${falsosPositivos.length} que no eran el corrupto)`);
  for (const q of falsosPositivos.slice(0, 5)) console.log(`    ${q.id} — ${q.reason}`);

  // ── Fase 12 · arranque en frío ────────────────────────────────────────────
  // Se entrena con los ítems que SÍ tienen calibración y se predice para los que
  // no. La cifra que decide no es el error del modelo sino si baja del error de
  // la fórmula estructural sola, que es lo que ya había.
  const prior = FEATURE_NAMES.indexOf('dificultad_estructural');
  const cold = runColdStart(mem, { featureNames: FEATURE_NAMES, priorColumn: prior, minTrain: 25 });

  console.log('\n  Arranque en frío:');
  if (!cold.ran) {
    console.log(`    no se entrena: ${cold.reason}`);
  } else if (cold.report !== null) {
    console.log(`    ${cold.nTrain} ítems de entrenamiento · modelo ${cold.report.model?.kind}`);
    console.log(`    fórmula estructural sola  ${cold.report.baselineRmse.toFixed(3)}`);
    console.log(`    modelo con ${FEATURE_NAMES.length} columnas   ${cold.report.cvRmse.toFixed(3)}`
      + `   → ¿merece la pena? ${cold.report.worthIt}`);
    if (cold.reason !== undefined) console.log(`    ${cold.reason}`);
    console.log(`    predicciones escritas: ${cold.nPredicted}`);
    console.log('    columnas más influyentes: '
      + cold.topFeatures.slice(0, 5).map((f) => f.name).join(', '));
  }

  // ── Fase 12 · elección de distractor ──────────────────────────────────────
  const VOCAB = [
    'LOCAL_PERTURBATION', 'RULE_INVERTED', 'RULE_OMITTED', 'RULE_MAGNITUDE',
    'PHASE_OFF_BY_ONE', 'LAST_CELL_REPEATED', 'CHANNEL_SWAPPED', 'WRONG_SELECTOR',
    'WRONG_AXIS', 'ACCEL_AS_LINEAR', 'CELL_COPIED', 'SET_WRONG_OP', 'SET_OPERANDS_SWAPPED',
  ];
  const eleccion = runChoiceModel(mem, VOCAB, { minChoices: 500 });
  console.log('\n  Logit de elección de distractor:');
  if (!eleccion.ran) {
    console.log(`    no se ajusta: ${eleccion.reason}`);
  } else {
    console.log(`    ${eleccion.nChoices} elecciones · converge=${eleccion.converged}`
      + ` · logLik=${eleccion.logLik.toFixed(1)}`);
    const etiquetas = eleccion.coefficients
      .filter((c) => c.name.startsWith('etq:') && !c.name.endsWith('×θ') && Number.isFinite(c.se))
      .sort((a, b) => b.beta - a.beta);

    console.log('    atractivo de cada error — plantado frente a medido:');
    const plantados: number[] = [];
    const medidos: number[] = [];
    const refer = ATRACTIVO['LOCAL_PERTURBATION'] as number;
    for (const c of etiquetas) {
      const etq = c.name.slice(4);
      const real = ATRACTIVO[etq];
      if (real === undefined) continue;
      plantados.push(Math.log(real / refer));
      medidos.push(c.beta);
      console.log(`      ${etq.padEnd(22)} plantado ×${(real / refer).toFixed(2)}`
        + `   medido ×${c.odds.toFixed(2)}   (± ${c.se.toFixed(2)})`);
    }
    if (plantados.length > 2) {
      const m = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
      const mx = m(plantados);
      const my = m(medidos);
      let num = 0;
      let dx = 0;
      let dy = 0;
      for (let i = 0; i < plantados.length; i++) {
        const a = (plantados[i] as number) - mx;
        const b = (medidos[i] as number) - my;
        num += a * b; dx += a * a; dy += b * b;
      }
      console.log(`    correlación entre lo plantado y lo medido: r=${(num / Math.sqrt(dx * dy)).toFixed(3)}`);
    }
  }

  // ── Fase 12 · diagnóstico de un usuario ───────────────────────────────────
  const diag = diagnoseUser(mem, 'sim-0', VOCAB);
  console.log('\n  Diagnóstico de un usuario (sim-0):');
  if (diag === null) {
    console.log('    sin datos');
  } else {
    console.log(`    ${diag.nChoices} respuestas · acierto ${(diag.accuracy * 100).toFixed(0)} %`);
    console.log(`    sesgos con evidencia: ${diag.biases.map((b) => b.label).join(', ') || 'ninguno'}`);
    for (const l of diag.labels.slice(0, 3)) {
      console.log(`      ${l.label.padEnd(22)} ${l.observed} de ${l.opportunities} ocasiones,`
        + ` se esperaban ${l.expected.toFixed(1)} (z=${l.z.toFixed(1)})`);
    }
  }

  // ── Efecto en la selección ────────────────────────────────────────────────
  const ejemplo = pickForAbility(mem, logitsToElo(1.2), [], 3, { random: r });
  console.log(`\n  Para un usuario de habilidad θ=+1,2 la selección sirve ahora:`);
  for (const ex of ejemplo) {
    const par = irt.find((x) => x['exercise_id'] === ex.id);
    console.log(`    ${ex.familyId.padEnd(10)} ${par === undefined ? 'sin calibrar'
      : `a=${Number(par['a']).toFixed(2)} b=${Number(par['b']).toFixed(2)}`}`);
  }
});
