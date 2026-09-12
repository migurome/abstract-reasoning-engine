/**
 * Tests del arranque en frío, el logit de elección y el diagnóstico
 * (doc 11.14, P11-P16).
 *
 * Mismo criterio que P01-P10: un estimador se valida simulando con parámetros
 * conocidos y comprobando que los devuelve. Pero aquí hay una exigencia más, y es
 * la que de verdad importa en esta fase: **un modelo tiene que demostrar que
 * aporta algo sobre lo que ya había**. La fase 12 existe para mejorar dos cosas
 * que ya funcionan —la fórmula de dificultad del doc 08.3 y la tabla de
 * plausibilidad escrita a mano del doc 07— así que «funciona» no basta. Tiene que
 * ganar, y cuando no gana tiene que decirlo.
 */

import { describe, expect, it } from 'vitest';

import { choiceDesign, fitChoice, oddsRatios, type ChoiceObservation } from '../src/choice.js';
import { diagnose, type ChoiceRecord } from '../src/diagnose.js';
import { fitBest, fitRidge, fitTrees, type Matrix } from '../src/regress.js';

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

// ─── Arranque en frío ───────────────────────────────────────────────────────

/**
 * Banco sintético de ítems. La columna 0 es la «dificultad estructural»: una
 * versión ruidosa de la verdad, que es exactamente lo que la fórmula del doc 08.3
 * pretende ser. Las columnas 1..P son características adicionales.
 */
function sinteticos(
  n: number, p: number, r: () => number,
  verdad: (x: readonly number[]) => number,
  ruidoPrior: number,
): { X: Matrix; y: number[] } {
  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const extra = Array.from({ length: p }, () => normal(r));
    const b = verdad(extra);
    X.push([b + normal(r) * ruidoPrior, ...extra]);
    y.push(b + normal(r) * 0.15);
  }
  return { X, y };
}

describe('arranque en frío', () => {
  it('P11 · aprende lo que la fórmula estructural no ve', () => {
    // La dificultad verdadera depende de algo que el prior ignora. Es el caso que
    // justifica la fase D: si las características no aportaran nada más que el
    // prior, no habría nada que aprender.
    const r = rng(1212);
    const { X, y } = sinteticos(400, 6, r,
      (x) => 0.9 * (x[0] as number) + 0.6 * (x[1] as number) - 0.4 * (x[2] as number),
      0.75);

    const rep = fitBest(X, y, 0);
    console.log(`\n  P11 · referencia (prior solo) ${rep.baselineRmse.toFixed(3)}`
      + ` → modelo ${rep.cvRmse.toFixed(3)} [${rep.model?.kind}]`
      + `   ·  no saber nada: ${rep.nullRmse.toFixed(3)}`);
    for (const c of rep.candidates) console.log(`        ${c.name.padEnd(18)} ${c.cvRmse.toFixed(3)}`);

    expect(rep.worthIt).toBe(true);
    expect(rep.cvRmse).toBeLessThan(rep.baselineRmse * 0.8);
    expect(rep.cvRmse).toBeLessThan(rep.nullRmse);
  });

  it('P12 · y dice que NO cuando no hay nada que aprender', () => {
    // El test que impide desplegar la fase D por inercia. Aquí el prior ya lo
    // explica todo y las demás columnas son ruido puro: un modelo con cincuenta
    // parámetros SIEMPRE puede parecer mejor dentro de la muestra, y la validación
    // cruzada es lo único que lo desmiente.
    const r = rng(999);
    const { X, y } = sinteticos(300, 8, r, () => normal(r) * 1.2, 0.2);

    const rep = fitBest(X, y, 0);
    console.log(`  P12 · ruido puro · referencia ${rep.baselineRmse.toFixed(3)}`
      + ` → mejor modelo ${rep.cvRmse.toFixed(3)} [${rep.model?.kind}]`
      + ` → ¿merece la pena? ${rep.worthIt}`);

    // No se exige que pierda: se exige que no gane de forma apreciable. Empatar es
    // el resultado correcto cuando no hay señal.
    expect(rep.cvRmse).toBeGreaterThan(rep.baselineRmse * 0.98);
  });

  it('P13 · con pocos ítems, la cresta le gana a los árboles', () => {
    // El doc 08 daba por hecho LightGBM. Con 60 ítems calibrados —el orden de
    // magnitud realista durante mucho tiempo— y una verdad lineal, los árboles
    // tienen capacidad de sobra para ajustar el ruido. No es un defecto del
    // método: es que el método no corresponde al tamaño del problema.
    const r = rng(606);
    const { X, y } = sinteticos(60, 10, r,
      (x) => 0.8 * (x[0] as number) + 0.5 * (x[1] as number), 0.8);

    expect(fitRidge(X, y, 20)).not.toBeNull();
    expect(fitTrees(X, y, { depth: 3 })).not.toBeNull();

    const rep = fitBest(X, y, 0);
    const mejorCresta = rep.candidates.filter((c) => c.name.startsWith('cresta'))
      .reduce((m, c) => (c.cvRmse < m.cvRmse ? c : m));
    const mejorArbol = rep.candidates.filter((c) => c.name.startsWith('árboles'))
      .reduce((m, c) => (c.cvRmse < m.cvRmse ? c : m));

    console.log(`  P13 · con 60 ítems — ${mejorCresta.name}: ${mejorCresta.cvRmse.toFixed(3)}`
      + ` · ${mejorArbol.name}: ${mejorArbol.cvRmse.toFixed(3)}`);
    expect(mejorCresta.cvRmse).toBeLessThan(mejorArbol.cvRmse);
  });
});

// ─── Logit de elección ──────────────────────────────────────────────────────

const VOCAB = ['LOCAL_PERTURBATION', 'RULE_INVERTED', 'RULE_OMITTED', 'CELL_COPIED', 'WRONG_AXIS'];

/**
 * Simula elecciones ERRÓNEAS a partir de unos coeficientes conocidos.
 *
 * Sólo compiten distractores, porque el modelo es condicional a haber fallado.
 * La primera versión de estos tests metía la clave en el mismo sorteo, y sobre la
 * cohorte simulada eso recuperaba el orden de los atractivos a medias (r = 0,55)
 * — no por culpa del estimador sino del modelo, que obligaba a los mismos
 * parámetros a explicar a la vez cuánto sabe la persona y qué error le tienta. Lo
 * primero ya lo modela el IRT de la fase 11, y mejor.
 */
function simulaElecciones(
  n: number, beta: readonly number[], design: ReturnType<typeof choiceDesign>, r: () => number,
): { data: ChoiceObservation[]; records: ChoiceRecord[] } {
  const data: ChoiceObservation[] = [];
  const records: ChoiceRecord[] = [];

  for (let i = 0; i < n; i++) {
    const theta = normal(r);
    const labels: (string | null)[] = [...VOCAB].sort(() => r() - 0.5).slice(0, 4);
    const alts = design.encode(labels.map((label) => ({ label, theta, distance: r() * 2 })));

    const v = alts.map((x) => x.reduce((s, xi, j) => s + xi * (beta[j] as number), 0));
    const max = Math.max(...v);
    const e = v.map((z) => Math.exp(z - max));
    const total = e.reduce((a, b) => a + b, 0);
    const p = e.map((z) => z / total);

    let u = r();
    let chosen = p.length - 1;
    for (let k = 0; k < p.length; k++) {
      u -= p[k] as number;
      if (u <= 0) { chosen = k; break; }
    }

    data.push({ alternatives: alts, chosen });
    records.push({ labels, probabilities: p, chosen });
  }
  return { data, records };
}

describe('elección de distractor', () => {
  it('P14 · recupera los coeficientes con los que se simuló', () => {
    const design = choiceDesign(VOCAB, { abilityInteractions: false });
    const r = rng(4321);

    // Cuatro indicadoras (la primera etiqueta del vocabulario es la referencia y
    // no lleva columna) más la distancia.
    const beta = [1.1, 0.5, -0.3, 0.2, -0.4];
    expect(beta.length).toBe(design.size);

    const { data } = simulaElecciones(8000, beta, design, r);
    const fit = fitChoice(data, design.size);
    expect(fit).not.toBeNull();
    if (fit === null) return;

    console.log(`  P14 · ${fit.iterations} iteraciones, converge=${fit.converged}`);
    for (let j = 0; j < design.size; j++) {
      console.log(`        ${(design.names[j] as string).padEnd(22)}`
        + ` real ${(beta[j] as number).toFixed(2)}  estimado ${(fit.beta[j] as number).toFixed(2)}`
        + ` ± ${(fit.se[j] as number).toFixed(2)}`);
    }

    expect(fit.converged).toBe(true);
    expect(corr(beta, fit.beta)).toBeGreaterThan(0.97);
    for (let j = 0; j < design.size; j++) {
      expect(Math.abs((fit.beta[j] as number) - (beta[j] as number))).toBeLessThan(0.2);
    }
  });

  it('P15 · la interacción con la habilidad separa lo que el promedio mezcla', () => {
    // El doc 10.1 pedía poder decir «este error atrae, y el efecto decae con la
    // habilidad». La primera versión de este test daba por hecho que sin la
    // interacción el efecto saldría ATENUADO, y es falso: con θ centrada en cero,
    // un efecto de +1,4 con decaimiento −1,4 sigue promediando +1,4. La media se
    // conserva.
    //
    // Lo que se pierde no es el promedio sino la SEPARACIÓN. Un modelo sin
    // interacción da un solo número para dos poblaciones que se comportan al
    // revés, así que acierta en el centro y falla en los extremos — que es justo
    // donde esto serviría para algo.
    const conTheta = choiceDesign(VOCAB, { abilityInteractions: true });
    const r = rng(88);

    // Cuatro indicadoras, cuatro interacciones, distancia.
    const beta = [1.4, 0.1, 0.0, 0.3, -1.4, 0.0, 0.0, 0.0, -0.2];
    expect(beta.length).toBe(conTheta.size);

    const { data, records } = simulaElecciones(9000, beta, conTheta, r);

    const conFit = fitChoice(data, conTheta.size);
    expect(conFit).not.toBeNull();
    if (conFit === null) return;

    const iPrincipal = conTheta.names.indexOf('etq:RULE_INVERTED');
    const iInteraccion = conTheta.names.indexOf('etq:RULE_INVERTED×θ');
    console.log(`  P15 · RULE_INVERTED: efecto ${(conFit.beta[iPrincipal] as number).toFixed(2)}`
      + ` (×${oddsRatios(conFit)[iPrincipal]?.toFixed(1)} de atractivo)`
      + ` · decaimiento con θ ${(conFit.beta[iInteraccion] as number).toFixed(2)}`);

    expect(conFit.beta[iPrincipal] as number).toBeGreaterThan(1);
    expect(conFit.beta[iInteraccion] as number).toBeLessThan(-1);

    // El mismo dato visto por un modelo sin interacción.
    const sinTheta = choiceDesign(VOCAB, { abilityInteractions: false });
    const reducido: ChoiceObservation[] = data.map((obs) => ({
      chosen: obs.chosen,
      alternatives: obs.alternatives.map((x) => [
        x[0] as number, x[1] as number, x[2] as number, x[3] as number,
        x[x.length - 1] as number,
      ]),
    }));
    const sinFit = fitChoice(reducido, sinTheta.size);
    expect(sinFit).not.toBeNull();
    if (sinFit === null) return;

    // ¿Cuánto se equivoca cada modelo en los extremos? Se compara la cuota
    // OBSERVADA de RULE_INVERTED con la predicha, entre novatos y expertos.
    const probsSin = reducido.map((o) => sinFit.predict(o.alternatives));
    const cuota = (filtro: (theta: number) => boolean): { obs: number; con: number; sin: number } => {
      let n = 0;
      let obs = 0;
      let con = 0;
      let sin = 0;
      for (let i = 0; i < records.length; i++) {
        const rec = records[i] as ChoiceRecord;
        const k = rec.labels.indexOf('RULE_INVERTED');
        if (k < 0) continue;
        // θ se recupera de la columna de interacción de esa misma alternativa.
        const fila = (data[i] as ChoiceObservation).alternatives[k] as readonly number[];
        const theta = fila[4] as number;
        if (!filtro(theta)) continue;
        n += 1;
        if (rec.chosen === k) obs += 1;
        con += (conFit.predict((data[i] as ChoiceObservation).alternatives)[k] as number);
        sin += ((probsSin[i] as number[])[k] as number);
      }
      return { obs: obs / n, con: con / n, sin: sin / n };
    };

    const novatos = cuota((t) => t < -0.7);
    const expertos = cuota((t) => t > 0.7);

    console.log('         cuota de RULE_INVERTED   observada   con interacción   sin ella');
    console.log(`           novatos (θ<−0,7)         ${(novatos.obs * 100).toFixed(1)} %`
      + `          ${(novatos.con * 100).toFixed(1)} %         ${(novatos.sin * 100).toFixed(1)} %`);
    console.log(`           expertos (θ>+0,7)        ${(expertos.obs * 100).toFixed(1)} %`
      + `          ${(expertos.con * 100).toFixed(1)} %         ${(expertos.sin * 100).toFixed(1)} %`);

    const errCon = Math.abs(novatos.con - novatos.obs) + Math.abs(expertos.con - expertos.obs);
    const errSin = Math.abs(novatos.sin - novatos.obs) + Math.abs(expertos.sin - expertos.obs);
    console.log(`         error total en los extremos: ${(errCon * 100).toFixed(1)} %`
      + ` con interacción, ${(errSin * 100).toFixed(1)} % sin ella`);

    expect(errCon).toBeLessThan(errSin / 2);
    expect(conFit.logLik).toBeGreaterThan(sinFit.logLik);
  });
});

// ─── Diagnóstico ────────────────────────────────────────────────────────────

describe('diagnóstico por tipo de error', () => {
  it('P16 · encuentra el sesgo plantado y no inventa ninguno donde no lo hay', () => {
    const design = choiceDesign(VOCAB, { abilityInteractions: false });
    const r = rng(707);
    const beta = [1.1, 0.5, -0.3, 0.2, -0.4];

    // Usuario SIN sesgo: se equivoca exactamente como el modelo predice.
    const { records: sano } = simulaElecciones(240, beta, design, r);
    const dSano = diagnose(sano);
    console.log(`\n  P16 · usuario sin sesgo: ${dSano.biases.length} sesgos detectados`
      + ` sobre ${dSano.nErrors} errores`);
    expect(dSano.biases).toHaveLength(0);

    // Usuario CON sesgo: cuando WRONG_AXIS está disponible cae ahí tres de cada
    // cuatro veces, muy por encima de lo que su habilidad predice.
    const { records: base } = simulaElecciones(240, beta, design, r);
    const sesgado: ChoiceRecord[] = base.map((rec) => {
      const k = rec.labels.indexOf('WRONG_AXIS');
      if (k < 0) return rec;
      return { ...rec, chosen: r() < 0.75 ? k : rec.chosen };
    });

    const dSesgado = diagnose(sesgado);
    console.log(`         usuario sesgado: ${dSesgado.biases.map((b) => b.label).join(', ') || 'ninguno'}`);
    for (const b of dSesgado.biases) {
      console.log(`           ${b.label}: ${b.observed} veces, se esperaban`
        + ` ${b.expected.toFixed(1)} de ${b.opportunities} ocasiones (z=${b.z.toFixed(1)})`);
    }

    expect(dSesgado.biases.map((b) => b.label)).toContain('WRONG_AXIS');
    expect(dSesgado.biases).toHaveLength(1);
  });
});
