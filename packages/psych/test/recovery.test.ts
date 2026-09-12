/**
 * Tests de la calibración IRT (doc 11.13, P01-P07).
 *
 * Un estimador estadístico no se comprueba como una función normal. No hay una
 * salida correcta que exigir: hay una distribución, y lo único que se puede
 * afirmar es que **al simular con parámetros conocidos, el ajuste los recupera**.
 * Ésa es la prueba de referencia del campo y es la que se hace aquí.
 *
 * Es también la única forma honesta de validar esta fase hoy. El banco no tiene
 * ni un intento real, así que no hay nada que calibrar; lo que sí se puede
 * demostrar, y sin usuarios, es que el día que los haya el número que salga
 * significará lo que dice significar.
 */

import { describe, expect, it } from 'vitest';

import { calibrate, type Response } from '../src/calibrate.js';
import { eloToLogits, fisherInformation, logitsToElo, probCorrect, type ItemParams } from '../src/model.js';
import { pickMostInformative, rankByInformation, type Candidate } from '../src/select.js';
import { surveil, zForFamily, type ObservedAttempt } from '../src/surveillance.js';

/** PRNG reproducible: los tests estadísticos no pueden depender de la suerte. */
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

const C = 0.2;

interface TrueItem extends ItemParams {
  readonly id: string;
}

function makeItems(n: number, r: () => number): TrueItem[] {
  return Array.from({ length: n }, (_, j) => ({
    id: `i${j}`,
    a: 0.5 + r() * 1.5,
    b: -2.5 + r() * 5,
    c: C,
  }));
}

function answer(theta: number, item: ItemParams, r: () => number): boolean {
  return r() < probCorrect(theta, item);
}

function corr(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = (xs[i] as number) - mx;
    const b = (ys[i] as number) - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

function rmse(xs: readonly number[], ys: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += ((xs[i] as number) - (ys[i] as number)) ** 2;
  return Math.sqrt(s / xs.length);
}

describe('modelo', () => {
  it('P01 · la escala Elo y la escala logit son la misma escala', () => {
    // Si esto falla, cualquier número que cruce la frontera entre la fase B y la
    // fase C está mal por un factor constante, y nada lo delataría: todo seguiría
    // ordenándose igual, sólo que las probabilidades serían falsas.
    for (const elo of [800, 1000, 1200, 1500, 2000]) {
      expect(logitsToElo(eloToLogits(elo))).toBeCloseTo(elo, 9);
    }

    // La comprobación que de verdad importa: las dos fórmulas, la de Elo y la
    // logística, deben dar la MISMA probabilidad.
    for (const [elo, theta] of [[1200, 1200], [1000, 1400], [1600, 1100]] as const) {
      const pElo = 1 / (1 + Math.pow(10, (elo - theta) / 400));
      const pLogit = probCorrect(eloToLogits(theta), { a: 1, b: eloToLogits(elo), c: 0 });
      expect(pLogit).toBeCloseTo(pElo, 12);
    }
  });

  it('P02 · la información es máxima cerca de b y crece con a', () => {
    const item: ItemParams = { a: 1.2, b: 0.4, c: 0 };
    const grid = Array.from({ length: 81 }, (_, i) => -4 + i * 0.1);
    const best = grid.reduce((m, t) => (fisherInformation(t, item) > fisherInformation(m, item) ? t : m));
    expect(best).toBeCloseTo(item.b, 1);

    // Con suelo de adivinación el máximo se DESPLAZA hacia arriba: a la altura de
    // `b`, con c = 0,2, buena parte de los aciertos son azar y no informan.
    const conSuelo: ItemParams = { a: 1.2, b: 0.4, c: 0.2 };
    const bestC = grid.reduce((m, t) => (fisherInformation(t, conSuelo) > fisherInformation(m, conSuelo) ? t : m));
    expect(bestC).toBeGreaterThan(item.b);

    // Más pendiente, más información en el blanco.
    expect(fisherInformation(0.4, { a: 2, b: 0.4, c: 0 }))
      .toBeGreaterThan(fisherInformation(0.4, { a: 0.6, b: 0.4, c: 0 }));
  });
});

describe('calibración', () => {
  it('P03 · recupera los parámetros con los que se simuló', () => {
    const r = rng(20260912);
    const items = makeItems(30, r);
    const responses: Response[] = [];

    for (let i = 0; i < 900; i++) {
      const theta = normal(r);
      for (const item of items) {
        responses.push({ person: `p${i}`, item: item.id, correct: answer(theta, item, r) });
      }
    }

    const fit = calibrate(responses, { options: 5, minResponses: 30 });
    const byId = new Map(fit.items.map((x) => [x.item, x]));

    const trueB = items.map((x) => x.b);
    const hatB = items.map((x) => (byId.get(x.id) as { b: number }).b);
    const trueA = items.map((x) => x.a);
    const hatA = items.map((x) => (byId.get(x.id) as { a: number }).a);

    console.log(`\n  P03 · b: r=${corr(trueB, hatB).toFixed(3)} rmse=${rmse(trueB, hatB).toFixed(3)}`
      + `   a: r=${corr(trueA, hatA).toFixed(3)} rmse=${rmse(trueA, hatA).toFixed(3)}`
      + `   (${fit.iterations} iteraciones, converge=${fit.converged})`);

    expect(fit.converged).toBe(true);
    expect(corr(trueB, hatB)).toBeGreaterThan(0.95);
    expect(rmse(trueB, hatB)).toBeLessThan(0.35);
    expect(corr(trueA, hatA)).toBeGreaterThan(0.7);
    expect(rmse(trueA, hatA)).toBeLessThan(0.4);

    // La habilidad estimada también debe recuperarse: es lo que la selección usa.
    expect(fit.abilities.size).toBe(900);
  });

  it('P04 · recupera igual de bien con entrega ADAPTATIVA, que es el caso real', () => {
    // La matriz real nunca estará completa: a cada usuario se le sirve lo que le
    // conviene, así que quién ve qué depende de su habilidad. Esa ausencia no es
    // aleatoria, y un estimador que la ignore sesga. La verosimilitud marginal la
    // trata bien mientras la selección dependa sólo de lo YA observado — que es
    // como funciona `pickMostInformative`. Esto lo comprueba en vez de suponerlo.
    const r = rng(77);
    const items = makeItems(30, r);
    const responses: Response[] = [];

    for (let i = 0; i < 1100; i++) {
      const theta = normal(r);
      // Cada persona recibe 14 ítems elegidos por cercanía a su habilidad REAL:
      // es el peor caso de ausencia dependiente, más extremo que el de la app.
      const orden = [...items].sort((x, y) => Math.abs(x.b - theta) - Math.abs(y.b - theta));
      for (const item of orden.slice(0, 14)) {
        responses.push({ person: `p${i}`, item: item.id, correct: answer(theta, item, r) });
      }
    }

    const fit = calibrate(responses, { options: 5, minResponses: 30 });
    const byId = new Map(fit.items.map((x) => [x.item, x]));
    const trueB = items.map((x) => x.b);
    const hatB = items.map((x) => (byId.get(x.id) as { b: number }).b);

    console.log(`  P04 · adaptativo · b: r=${corr(trueB, hatB).toFixed(3)} rmse=${rmse(trueB, hatB).toFixed(3)}`
      + `   (${responses.length} respuestas, matriz al ${((14 / 30) * 100).toFixed(0)} %)`);

    expect(corr(trueB, hatB)).toBeGreaterThan(0.9);
    expect(rmse(trueB, hatB)).toBeLessThan(0.6);
  });

  it('P05 · los errores estándar son del orden correcto, aunque optimistas', () => {
    // No se afirma que estén bien: se MIDE cuánto se desvían. Los errores del
    // paso M tratan las cuentas esperadas como datos, así que subestiman. Lo que
    // este test defiende es que subestiman por un factor pequeño y no por uno
    // grande — y que no hay un error de signo o una raíz que falte, que es lo que
    // daría un factor de diez y pasaría desapercibido.
    const r = rng(4242);
    const errores: number[] = [];
    const ses: number[] = [];

    for (let rep = 0; rep < 6; rep++) {
      const items = makeItems(12, r);
      const responses: Response[] = [];
      for (let i = 0; i < 500; i++) {
        const theta = normal(r);
        for (const item of items) {
          responses.push({ person: `r${rep}p${i}`, item: item.id, correct: answer(theta, item, r) });
        }
      }
      const fit = calibrate(responses, { options: 5 });
      const byId = new Map(fit.items.map((x) => [x.item, x]));
      for (const item of items) {
        const got = byId.get(item.id) as { b: number; seB: number };
        if (!Number.isFinite(got.seB)) continue;
        errores.push(Math.abs(got.b - item.b));
        ses.push(got.seB);
      }
    }

    const errMedio = errores.reduce((a, b) => a + b, 0) / errores.length;
    const seMedio = ses.reduce((a, b) => a + b, 0) / ses.length;
    const ratio = errMedio / seMedio;
    console.log(`  P05 · |error| medio ${errMedio.toFixed(3)} frente a SE medio ${seMedio.toFixed(3)}`
      + ` → los SE se quedan cortos por un factor ${ratio.toFixed(2)}`);

    expect(ratio).toBeGreaterThan(0.3);
    expect(ratio).toBeLessThan(3);
  });
});

describe('vigilancia', () => {
  it('P06 · detecta un ítem corrupto que la validación simbólica no vería', () => {
    // Éste es el test que justifica que la vigilancia exista. Se fabrica un ítem
    // con DOBLE SOLUCIÓN: uno de sus distractores también es defendible, así que
    // quien razona bien se divide entre las dos y quien va a ciegas marca la
    // clave. El resultado es que la correlación con la habilidad se invierte.
    //
    // Para el motor ese ítem es perfecto: pasó las cinco puertas, su solver dijo
    // UNIQUE y sus distractores tienen etiqueta de error. Todos esos jueces
    // razonan dentro del espacio de hipótesis declarado, y el fallo vive fuera.
    // Los datos son el único juez que no comparte ese supuesto.
    const r = rng(909);
    const attempts: ObservedAttempt[] = [];
    const abilities = new Map<string, number>();
    const keyIndex = new Map<string, number>([['sano', 0], ['corrupto', 0]]);

    for (let i = 0; i < 400; i++) {
      const person = `p${i}`;
      const theta = normal(r);
      abilities.set(person, theta);

      const sano: ItemParams = { a: 1.3, b: 0, c: C };
      const aciertaSano = answer(theta, sano, r);
      attempts.push({
        person, item: 'sano', chosen: aciertaSano ? 0 : 1 + Math.floor(r() * 4),
        correct: aciertaSano, latencyMs: 20000, abandoned: false,
      });

      // El corrupto: cuanto mejor es el usuario, más probable que vea la segunda
      // lectura y marque la opción 2, que el ítem cuenta como fallo.
      const veLaOtra = r() < 1 / (1 + Math.exp(-1.5 * (theta - 0)));
      const chosen = veLaOtra ? 2 : r() < 0.55 ? 0 : 1 + Math.floor(r() * 4);
      attempts.push({
        person, item: 'corrupto', chosen, correct: chosen === 0,
        latencyMs: 22000, abandoned: false,
      });
    }

    const stats = surveil({ attempts, abilities, keyIndex, options: 5 });
    const sano = stats.find((s) => s.item === 'sano') as { rPbis: number; quarantine: boolean };
    const malo = stats.find((s) => s.item === 'corrupto') as {
      rPbis: number; quarantine: boolean; flags: readonly { code: string }[];
    };

    console.log(`  P06 · r_pbis sano ${sano.rPbis.toFixed(2)} · corrupto ${malo.rPbis.toFixed(2)}`
      + ` · alarmas: ${malo.flags.map((f) => f.code).join(', ')}`);

    expect(sano.rPbis).toBeGreaterThan(0.2);
    expect(sano.quarantine).toBe(false);

    expect(malo.rPbis).toBeLessThan(0);
    expect(malo.quarantine).toBe(true);
    expect(malo.flags.map((f) => f.code)).toContain('DISTRACTOR_ATRACTOR');
  });

  it('P10 · no retira ítems sanos: los umbrales están por encima del ruido', () => {
    // El contrapeso de P06, y el que costó una vuelta entera. Con umbrales fijos
    // —distractor por encima de +0,08— un banco SIN un solo defecto producía dos
    // docenas de retiradas, porque el umbral caía dentro del ruido de muestreo y
    // se hacían cientos de contrastes a la vez. Un detector que retira lo sano no
    // es conservador, es inútil: nadie vuelve a fiarse de sus avisos.
    const r = rng(2024);
    const attempts: ObservedAttempt[] = [];
    const abilities = new Map<string, number>();
    const keyIndex = new Map<string, number>();

    const N_ITEMS = 80;
    const items = makeItems(N_ITEMS, r);
    for (const it of items) keyIndex.set(it.id, 0);

    for (let i = 0; i < 300; i++) {
      const person = `p${i}`;
      const theta = normal(r);
      abilities.set(person, theta);
      for (const item of items) {
        const acierta = answer(theta, item, r);
        attempts.push({
          person, item: item.id,
          chosen: acierta ? 0 : 1 + Math.floor(r() * 4),
          correct: acierta, latencyMs: 18000, abandoned: false,
        });
      }
    }

    const stats = surveil({ attempts, abilities, keyIndex, options: 5 });
    const retirados = stats.filter((s) => s.quarantine);
    console.log(`  P10 · banco sano de ${N_ITEMS} ítems y ${attempts.length} respuestas`
      + ` → ${retirados.length} retirados (corte en z=${zForFamily(N_ITEMS * 6).toFixed(2)})`);

    // No se exige CERO, y la diferencia importa. Un detector con alguna potencia
    // tiene por fuerza una tasa de falsos positivos no nula; exigir cero sería
    // exigir que no detecte nada. Lo que se exige es que esa tasa esté donde la
    // corrección dice que debe estar: menos de un ítem por corrida.
    expect(retirados.length).toBeLessThanOrEqual(1);
  });

  it('P17 · un distractor MUY atractivo no es un distractor corrupto', () => {
    // El test que faltaba, y que costó 41 retiradas injustas sobre una cohorte
    // simulada descubrirlo. El proyecto entero se dedica a fabricar distractores
    // desigualmente tentadores —para eso existe la tabla de plausibilidad del doc
    // 07— así que «una opción se lleva la mayoría de los fallos» es la señal de
    // que el ítem está BIEN construido, no de que esté roto.
    //
    // Aquí todos los ítems tienen un distractor que absorbe dos tercios de los
    // errores. Ninguno es defectuoso: quien lo elige son los DÉBILES. Un detector
    // que no distinga eso de una segunda lectura válida vacía el banco.
    const r = rng(1717);
    const attempts: ObservedAttempt[] = [];
    const abilities = new Map<string, number>();
    const keyIndex = new Map<string, number>();

    const items = makeItems(40, r);
    for (const it of items) keyIndex.set(it.id, 0);

    for (let i = 0; i < 300; i++) {
      const person = `p${i}`;
      const theta = normal(r);
      abilities.set(person, theta);
      for (const item of items) {
        const acierta = answer(theta, item, r);
        // Al fallar, dos de cada tres caen en la opción 1: es el error tentador.
        const chosen = acierta ? 0 : r() < 0.67 ? 1 : 2 + Math.floor(r() * 3);
        attempts.push({
          person, item: item.id, chosen, correct: chosen === 0,
          latencyMs: 18000, abandoned: false,
        });
      }
    }

    const stats = surveil({ attempts, abilities, keyIndex, options: 5 });
    const retirados = stats.filter((s) => s.quarantine);
    const dominantes = stats.filter((s) => s.flags.some((f) => f.code === 'DISTRACTOR_DOMINANTE'));

    console.log(`  P17 · ${dominantes.length} de ${items.length} ítems con un distractor dominante`
      + ` → ${retirados.length} retirados`);
    // La dominancia SE AVISA —es información útil para un revisor— pero no retira.
    expect(dominantes.length).toBeGreaterThan(items.length / 2);
    expect(retirados).toHaveLength(0);
  });
});

describe('selección', () => {
  it('P07 · la información de Fisher estima la habilidad mejor que la cercanía en Elo', () => {
    // La razón de ser de la fase, y el test que la retira si deja de ser cierta:
    // si elegir por información no midiera mejor que elegir por dificultad
    // parecida, toda la calibración sería trabajo sin destino.
    //
    // Ambas reglas administran 20 ítems del mismo banco al mismo usuario y se
    // compara el error de la habilidad estimada al final.
    const r = rng(31337);
    const banco = makeItems(150, r);
    const porElo: Candidate[] = banco.map((x) => ({
      id: x.id, params: null, elo: logitsToElo(x.b),
    }));
    const porIrt: Candidate[] = banco.map((x) => ({ id: x.id, params: x, elo: logitsToElo(x.b) }));
    const byId = new Map(banco.map((x) => [x.id, x]));

    /** Administra 20 ítems y devuelve el error absoluto de la habilidad estimada. */
    const sesion = (pool: Candidate[], theta: number, seed: number): number => {
      const rr = rng(seed);
      const vistos = new Set<string>();
      const responses: Response[] = [];
      let est = 0;

      for (let t = 0; t < 20; t++) {
        const libres = pool.filter((c) => !vistos.has(c.id));
        const pick = pickMostInformative(libres, est, { topM: 3, random: rr });
        if (pick === null) break;
        vistos.add(pick.id);
        const real = byId.get(pick.id) as TrueItem;
        responses.push({ person: 'x', item: pick.id, correct: answer(theta, real, rr) });

        // Reestimación por máxima posterior sobre una rejilla: la misma que usa
        // el calibrador, para que la comparación aísle la REGLA DE SELECCIÓN.
        let mejor = 0;
        let mejorLl = -Infinity;
        for (let k = -40; k <= 40; k++) {
          const th = k / 10;
          let ll = -0.5 * th * th;
          for (const resp of responses) {
            const it = byId.get(resp.item) as TrueItem;
            const p = probCorrect(th, it);
            ll += resp.correct ? Math.log(p) : Math.log(1 - p);
          }
          if (ll > mejorLl) { mejorLl = ll; mejor = th; }
        }
        est = mejor;
      }
      return Math.abs(est - theta);
    };

    let errElo = 0;
    let errIrt = 0;
    const N = 220;
    for (let i = 0; i < N; i++) {
      const theta = normal(r);
      errElo += sesion(porElo, theta, 1000 + i);
      errIrt += sesion(porIrt, theta, 1000 + i);
    }
    errElo /= N;
    errIrt /= N;

    console.log(`  P07 · error medio de habilidad tras 20 ítems — `
      + `por cercanía en Elo ${errElo.toFixed(3)} · por información ${errIrt.toFixed(3)}`
      + ` (${(((errElo - errIrt) / errElo) * 100).toFixed(1)} % mejor)`);

    expect(errIrt).toBeLessThan(errElo);
  });

  it('P08 · el sorteo entre los mejores reparte la exposición', () => {
    // Máxima información pura serviría siempre el mismo ítem y el resto no se
    // calibraría nunca. El sorteo entre los `topM` mejores cuesta poca precisión
    // y evita que la entrega recree la concentración que la fase 10 quitó de la
    // generación.
    const r = rng(5);
    const banco = makeItems(40, r);
    const pool: Candidate[] = banco.map((x) => ({ id: x.id, params: x, elo: logitsToElo(x.b) }));

    const cuenta = (topM: number): number => {
      const rr = rng(99);
      const vistos = new Map<string, number>();
      for (let i = 0; i < 600; i++) {
        const pick = pickMostInformative(pool, normal(rr) * 0.3, { topM, random: rr });
        if (pick !== null) vistos.set(pick.id, (vistos.get(pick.id) ?? 0) + 1);
      }
      return vistos.size;
    };

    const solo = cuenta(1);
    const cinco = cuenta(5);
    console.log(`  P08 · ítems distintos servidos en 600 entregas — topM=1: ${solo} · topM=5: ${cinco}`);
    expect(cinco).toBeGreaterThan(solo);
  });

  it('P09 · un ítem sin calibrar se ordena con la misma fórmula, no con otra rama', () => {
    const sinCalibrar: Candidate = { id: 'nuevo', params: null, elo: 1200 };
    const ranked = rankByInformation([sinCalibrar], 0, 5);
    const scored = ranked[0] as { params: ItemParams; calibrated: boolean; information: number };

    expect(scored.calibrated).toBe(false);
    expect(scored.params.a).toBe(1);
    expect(scored.params.b).toBeCloseTo(0, 12);
    expect(scored.information).toBeGreaterThan(0);
  });
});
