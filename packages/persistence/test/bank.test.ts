/**
 * Persistencia: los tres comportamientos que protegen al usuario.
 *
 * ── POR QUÉ ESTE FICHERO NO EXISTÍA, Y POR QUÉ ES UN HUECO ──────────────────
 *
 * `packages/persistence` son 1.546 líneas y hasta la auditoría del doc 13 tenía
 * **cero tests**. Se ejercitaba de refilón por `npm run irt` y `npm run cohorte`,
 * que no forman parte de `npm test`: es decir, nada de esto se comprobaba en la
 * suite, y aquí viven decisiones que no son de presentación —a quién se le sirve
 * qué, qué sale hacia el cliente y qué se retira de circulación—.
 *
 * Se cubre lo que un fallo haría visible al usuario, no la capa entera:
 *
 *   · Un ítem RETIRADO no se sirve nunca. Es la razón de existir de la cuarentena.
 *   · La retirada tiene VUELTA ATRÁS. La vigilancia retira por estadística y se
 *     equivoca; sin vuelta atrás, un falso positivo es material perdido.
 *   · La exclusión se respeta: nadie ve dos veces el mismo ejercicio en una sesión.
 */

import { describe, expect, it } from 'vitest';

import {
  allFamilies, DEFAULT_CONFIG, FEATURE_NAMES, generate, type Exercise,
} from '@are/engine';
import {
  countByStatus, getAbility, getExercise, openMemoryDb, pickForAbility, quarantineExercise,
  recordAttempt, restoreExercise, saveExercise, saveReview, toSaveInput,
} from '../src/db.js';

/**
 * Base en memoria, una por test: los tests no comparten estado.
 *
 * `openMemoryDb` llevaba escrito «sólo para tests» y no lo usaba ningún test, que
 * es la misma clase de cosa que este fichero viene a corregir. `getDb` no sirve
 * aquí: cachea la primera base que abre y descarta la ruta de las llamadas
 * siguientes, así que dos tests compartirían estado.
 */
function fresh(): ReturnType<typeof openMemoryDb> {
  return openMemoryDb();
}

let contador = 0;

/**
 * Guarda unos ejercicios reales y devuelve sus identificadores.
 *
 * Usa `toSaveInput`, el mapeo de PRODUCCIÓN. Escribirlo a mano aquí habría sido
 * duplicar exactamente la decisión que este fichero vigila.
 */
function seed(d: ReturnType<typeof openMemoryDb>, n: number, family = DEFAULT_CONFIG.family): string[] {
  const ids: string[] = [];
  const lote = `p${contador++}`;
  for (let i = 0; ids.length < n && i < n * 60; i++) {
    const r = generate(`${lote}:${i}`, { ...DEFAULT_CONFIG, family, targetDifficulty: (i % 10) + 1 });
    if (!r.ok) continue;
    const e: Exercise = r.value;
    saveExercise(d, toSaveInput(e));
    ids.push(`${e.engineVersion}:${e.seed}`);
  }
  return ids;
}

describe('banco', () => {
  it('I71 · un ítem retirado NO se sirve, por ninguna vía', () => {
    const d = fresh();
    const ids = seed(d, 12);
    expect(ids.length).toBeGreaterThan(6);

    // Se retira la mitad y se pide mucho: ninguno de los retirados puede salir.
    const retirados = new Set(ids.filter((_, i) => i % 2 === 0));
    for (const id of retirados) quarantineExercise(d, id, 'prueba');

    const servidos = new Set<string>();
    for (let i = 0; i < 200; i++) {
      // Sin exclusión y con habilidades distintas, para recorrer las dos vías de
      // selección: la ventana por Elo y la de ítems poco expuestos.
      const got = pickForAbility(d, 900 + (i % 9) * 80, [], 1, { random: () => (i % 7) / 7 });
      for (const x of got) servidos.add(x.id);
    }

    expect(servidos.size, 'no se sirvió nada: la prueba no prueba nada').toBeGreaterThan(0);
    for (const id of servidos) {
      expect(retirados.has(id), `se sirvió el ítem retirado ${id}`).toBe(false);
    }
    expect(countByStatus(d)['quarantined']).toBe(retirados.size);
  });

  it('I72 · la retirada tiene vuelta atrás, y un revisor puede ejercerla', () => {
    const d = fresh();
    const ids = seed(d, 4);
    const id = ids[0] as string;

    // Retirada automática, como la de la vigilancia.
    quarantineExercise(d, id, 'vigilancia: r_pbis negativa');
    expect(countByStatus(d)['quarantined']).toBe(1);
    expect(pickForAbility(d, 1200, [], 50).some((x) => x.id === id)).toBe(false);

    // Vuelta atrás directa.
    restoreExercise(d, id, 'falso positivo');
    expect(countByStatus(d)['quarantined'] ?? 0).toBe(0);

    // Y la vía que de verdad importa: un revisor humano que lo mira y dice que
    // está bien. Sin esto, `restoreExercise` sería una función sin puerta de
    // entrada, que es como no existir.
    quarantineExercise(d, id, 'vigilancia: otra vez');
    saveReview(d, id, 'revisor', 'valid', null);
    expect(countByStatus(d)['quarantined'] ?? 0).toBe(0);
    expect(pickForAbility(d, 1200, [], 50).some((x) => x.id === id)).toBe(true);
  });

  it('I72b · un veredicto descalificatorio retira, y `quarantine: false` no', () => {
    const d = fresh();
    const ids = seed(d, 4);
    const [a, b] = ids as [string, string];

    saveReview(d, a, 'revisor', 'ambiguous', 'dos lecturas');
    expect(countByStatus(d)['quarantined']).toBe(1);

    // La separación que necesita la ruta HTTP: guardar la opinión sin ejercer la
    // palanca. Sin ella, recoger reseñas de cualquiera es dejar que cualquiera
    // vacíe el banco.
    saveReview(d, b, 'anónimo', 'logic_error', 'no me gusta', { quarantine: false });
    expect(countByStatus(d)['quarantined']).toBe(1);
  });

  it('I73 · la exclusión se respeta: nadie repite ejercicio en una sesión', () => {
    const d = fresh();
    const ids = seed(d, 10);
    expect(ids.length).toBeGreaterThan(5);

    const vistos: string[] = [];
    for (let i = 0; i < 6; i++) {
      const got = pickForAbility(d, 1200, vistos, 1, { random: () => 0.5 });
      if (got.length === 0) break;
      const id = (got[0] as { id: string }).id;
      expect(vistos, `repitió ${id}`).not.toContain(id);
      vistos.push(id);
    }
    expect(vistos.length).toBeGreaterThan(3);
  });

  it('I74 · la habilidad se mueve con los intentos y es reproducible', () => {
    const d = fresh();
    const ids = seed(d, 6);
    const inicial = getAbility(d, 'u1');
    expect(inicial.n).toBe(0);

    let ultimo = inicial.theta;
    for (const id of ids.slice(0, 5)) {
      const r = recordAttempt(d, {
        userKey: 'u1', sessionId: 's1', exerciseId: id, chosenIdx: 0,
        isCorrect: true, latencyMs: 5000, nChanges: 0, abandoned: false,
        errorLabel: null, positionInSet: 0, engineVersion: '0.3.0',
      });
      // Acertar siempre sólo puede subir la habilidad.
      expect(r.theta).toBeGreaterThanOrEqual(ultimo);
      ultimo = r.theta;
    }
    const final = getAbility(d, 'u1');
    expect(final.n).toBe(5);
    expect(final.theta).toBeGreaterThan(inicial.theta);

    // Un abandono no cuenta como respuesta para la habilidad.
    const antes = getAbility(d, 'u2');
    recordAttempt(d, {
      userKey: 'u2', sessionId: 's2', exerciseId: ids[0] as string, chosenIdx: null,
      isCorrect: null, latencyMs: null, nChanges: 0, abandoned: true,
      errorLabel: null, positionInSet: 0, engineVersion: '0.3.0',
    });
    expect(getAbility(d, 'u2').theta).toBe(antes.theta);
  });

  it('las características guardadas tienen la longitud de hoy', () => {
    const d = fresh();
    seed(d, 3);
    const rows = d.prepare('SELECT features FROM exercises WHERE features IS NOT NULL')
      .all() as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const v = JSON.parse(r['features'] as string) as number[];
      expect(v).toHaveLength(FEATURE_NAMES.length);
      for (const x of v) expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('I75 · TODA familia guarda una firma no vacía y al menos una lógica', () => {
    // El defecto que esta prueba fija costó el 73 % de una familia. `rule_signature`
    // alimenta el tope de sobreexposición: si sale vacía, el tope agrupa todos esos
    // ítems como UN tipo y el banco guarda cuatro de los quince que le tocan.
    // `odd_one_out` y las instrucciones de `series` estaban así, porque el mapeo de
    // almacenamiento tenía un `switch` que no conocía sus clases de programa.
    //
    // Recorre TODAS las familias del registro, no una lista escrita aquí: la
    // siguiente clase de programa que se añada queda cubierta sin que nadie se
    // acuerde de este fichero.
    for (const f of allFamilies()) {
      const d = fresh();
      const ids = seed(d, 6, f.id);
      expect(ids.length, `${f.id} no produjo ejercicios`).toBeGreaterThan(0);

      const rows = d.prepare('SELECT id, rule_signature, n_rules FROM exercises')
        .all() as Record<string, unknown>[];
      for (const r of rows) {
        expect(String(r['rule_signature']), `${f.id}: firma vacía en ${String(r['id'])}`).not.toBe('');
        expect(Number(r['n_rules']), `${f.id}: cero lógicas en ${String(r['id'])}`).toBeGreaterThan(0);
      }

      // Y una fila de `exercise_rules` por lógica: es el ADN que ve el revisor.
      const reglas = d.prepare('SELECT COUNT(*) AS n FROM exercise_rules').get() as Record<string, unknown>;
      expect(Number(reglas['n']), `${f.id}: sin filas en exercise_rules`).toBeGreaterThan(0);
    }
  });
});

describe('filas anteriores al bilingüe', () => {
  type Texto = { es: string; en: string };
  type Der = { reasons: { text: Texto }[]; whyNot: { text: Texto }[] };

  it('I77 · una fila vieja se lee con su español y el inglés VACÍO, nunca copiado', () => {
    const d = fresh();
    const id = seed(d, 1)[0] as string;
    const nueva = getExercise(d, id)!;
    const der = nueva.derivation as Der;
    const opts = nueva.options as { explanation: Texto }[];

    // La fila se reescribe tal como la guardaba el motor antes: cadenas en español.
    d.prepare('UPDATE exercises SET prompt = ?, options = ?, derivation = ? WHERE id = ?').run(
      nueva.prompt.es,
      JSON.stringify(opts.map((o) => ({ ...o, explanation: o.explanation.es }))),
      JSON.stringify({
        reasons: der.reasons.map((r) => ({ ...r, text: r.text.es })),
        whyNot: der.whyNot.map((w) => ({ ...w, text: w.text.es })),
      }),
      id,
    );

    const vieja = getExercise(d, id)!;
    const vDer = vieja.derivation as Der;
    const soloEs = (t: Texto): Texto => ({ es: t.es, en: '' });
    expect(vieja.prompt).toEqual(soloEs(nueva.prompt));
    expect(vDer.reasons.map((r) => r.text)).toEqual(der.reasons.map((r) => soloEs(r.text)));
    expect(vDer.whyNot.map((w) => w.text)).toEqual(der.whyNot.map((w) => soloEs(w.text)));
    expect((vieja.options as { explanation: Texto }[]).map((o) => o.explanation))
      .toEqual(opts.map((o) => soloEs(o.explanation)));
  });

  it('I78 · una fila nueva conserva los dos idiomas', () => {
    const d = fresh();
    const x = getExercise(d, seed(d, 1)[0] as string)!;
    const completos = (t: Texto): boolean => t.es.trim().length > 0 && t.en.trim().length > 0;
    expect(completos(x.prompt)).toBe(true);
    expect((x.derivation as Der).reasons.every((r) => completos(r.text))).toBe(true);
  });
});
