/**
 * Estadísticos de vigilancia de ítems (doc 08.5).
 *
 * Esto es el control de calidad *a posteriori*, y su papel en el proyecto es
 * particular: **es el único juez que no comparte los supuestos del generador**.
 * Todo lo demás —solver, puertas, distractores, métricas— razona dentro del
 * espacio de hipótesis declarado, así que un fallo que viva FUERA de ese espacio
 * es invisible para todos ellos a la vez. Un ítem con doble solución que el solver
 * no ve, o una pista superficial que el test de señuelos no cubre, sólo se delata
 * de una forma: la gente buena lo falla y la mala lo acierta.
 *
 * Por eso el estadístico central es la correlación ítem-habilidad, y por eso su
 * signo importa más que su tamaño.
 *
 * ── UNA CONSECUENCIA DE SERVIR ADAPTATIVAMENTE ──────────────────────────────
 *
 * El manual calcula `r_pbis` contra la PUNTUACIÓN TOTAL del test. Aquí no hay
 * puntuación total comparable: cada usuario ve un subconjunto distinto, elegido
 * precisamente para ser difícil PARA ÉL, así que dos personas con el mismo número
 * de aciertos pueden tener habilidades muy distintas. Usar el total crudo daría
 * correlaciones sistemáticamente atenuadas, y peor, atenuadas de forma desigual
 * entre ítems fáciles y difíciles.
 *
 * Se correlaciona contra la HABILIDAD ESTIMADA (el EAP del calibrador), que es lo
 * que la puntuación total pretendía medir. Es la corrección correcta, no un apaño:
 * cuando el test es fijo las dos coinciden, y cuando es adaptativo sólo una de las
 * dos significa algo.
 *
 * Nota sobre la corrección clásica: el `r_pbis` de manual se calcula «corregido»,
 * restando el ítem del total para que no se correlacione consigo mismo. Aquí esa
 * corrección es de segundo orden —un ítem entre muchos apenas mueve el EAP— y
 * aplicarla exigiría recalibrar sin cada ítem, una vez por ítem. Se omite, y el
 * sesgo que introduce es hacia arriba: puede hacer pasar por sano a un ítem que no
 * lo está, nunca al revés. Como todas las alarmas de aquí son por valores BAJOS,
 * el sesgo juega en contra de la alarma, que es el lado seguro para un sesgo.
 */

/** Una respuesta con todo lo que la vigilancia necesita mirar. */
export interface ObservedAttempt {
  readonly person: string;
  readonly item: string;
  /** Índice de la opción elegida, o `null` si abandonó. */
  readonly chosen: number | null;
  readonly correct: boolean | null;
  readonly latencyMs: number | null;
  readonly abandoned: boolean;
}

export interface OptionStats {
  readonly index: number;
  readonly isKey: boolean;
  readonly count: number;
  readonly share: number;
  /**
   * Correlación entre elegir ESTA opción y la habilidad. En la clave debe ser
   * claramente positiva; en un distractor, negativa. **Un distractor con
   * correlación positiva significa que los mejores lo eligen**, y eso sólo pasa
   * por dos motivos: o también es correcto, o el ítem premia un razonamiento más
   * fino que el que el generador creía estar pidiendo.
   */
  readonly rPbis: number;
}

export type FlagCode =
  | 'P_MUY_BAJA' | 'P_MUY_ALTA' | 'RPBIS_BAJA' | 'RPBIS_NEGATIVA'
  | 'DISTRACTOR_ATRACTOR' | 'DISTRACTOR_GANA_A_CLAVE'
  | 'SUELO_ALTO' | 'RAPIDO_Y_FACIL' | 'ABANDONO_ALTO';

export interface Flag {
  readonly code: FlagCode;
  readonly text: string;
  /** `true` si por sí sola justifica retirar el ítem de circulación. */
  readonly quarantine: boolean;
}

export interface ItemSurveillance {
  readonly item: string;
  readonly nResponses: number;
  readonly nAbandoned: number;
  /** Proporción de aciertos entre quienes respondieron. */
  readonly p: number;
  readonly rPbis: number;
  readonly options: readonly OptionStats[];
  readonly medianLatencyMs: number | null;
  readonly abandonRate: number;
  /** Acierto observado en el quintil de habilidad más bajo: el `c` empírico. */
  readonly floorObserved: number | null;
  readonly flags: readonly Flag[];
  readonly quarantine: boolean;
}

/**
 * Umbrales.
 *
 * ── POR QUÉ LOS DE CUARENTENA NO SON NÚMEROS FIJOS ──────────────────────────
 *
 * La primera versión alarmaba con una correlación fija: distractor por encima de
 * +0,08, clave por debajo de −0,05. Medido sobre una cohorte simulada de 23.400
 * respuestas con UN solo ítem defectuoso, retiró 23 — veintidós de ellos sanos.
 *
 * No era un umbral mal elegido, era un umbral del tipo equivocado. El error
 * típico de una correlación bajo la hipótesis nula vale aproximadamente
 * `1/√(n−1)`, que con doscientas respuestas son 0,07: el umbral entero estaba
 * DENTRO del ruido. Y como se prueban cuatro distractores por ítem, el banco
 * hacía varios cientos de contrastes a la vez; a un 5 % de falsos positivos por
 * contraste, las dos docenas de retiradas no eran un defecto del banco, eran
 * exactamente lo que la aritmética predecía.
 *
 * Ahora se alarma por PUNTUACIÓN z —`r·√(n−1)`— con un corte de 3, que sobre unos
 * cientos de contrastes deja los falsos positivos esperados por debajo de uno.
 * Con más respuestas el criterio se vuelve automáticamente más sensible, que es
 * justo lo que debe pasar y lo que un número fijo no puede hacer.
 */
export const THRESHOLDS = {
  /**
   * Mínimo de respuestas para juzgar. Es un suelo de VALIDEZ, no un sustituto de
   * la potencia: por debajo de treinta, aproximar la distribución de una
   * correlación por una normal deja de estar justificado y la z no significa
   * nada. Por encima, no hace falta ningún mínimo — la propia z ya crece con la
   * raíz de n, así que un ítem poco servido sencillamente no alcanza el corte.
   *
   * Poner aquí un número alto «por prudencia» fue un intento anterior, y era el
   * mismo error que los umbrales fijos: un número redondo haciendo el trabajo que
   * le corresponde a la aritmética. Con 150, el ítem defectuoso de la cohorte
   * simulada quedaba sin juzgar pese a que su distractor ganaba a la clave 47 a 7
   * — evidencia abrumadora, descartada por no llegar a una cifra arbitraria.
   */
  minResponses: 30,
  pLow: 0.15,
  pHigh: 0.95,
  /** Por debajo, el ítem apenas distingue: revisión obligatoria (doc 08.5). */
  rPbisLow: 0.1,
  /**
   * Puntuación z a partir de la cual una correlación deja de ser ruido. Tres
   * desviaciones, no dos: se hacen cientos de contrastes a la vez y el coste de
   * un falso positivo —retirar un ítem sano— es real.
   */
  zAlarm: 3,
  /** Margen sobre el suelo teórico de adivinación que se tolera. */
  floorExcess: 0.2,
  /** Latencia por debajo de la cual un acierto alto huele a pista superficial. */
  fastMs: 6000,
  abandonHigh: 0.25,
} as const;

/**
 * Puntuación z de una correlación bajo la hipótesis de que vale cero.
 *
 * Se usa la aproximación `r·√(n−1)` en vez de la transformación de Fisher porque
 * cerca de cero —que es donde están todos estos contrastes— las dos coinciden, y
 * ésta se lee de un vistazo.
 */
function zCorr(r: number, n: number): number {
  return n < 3 ? 0 : r * Math.sqrt(n - 1);
}

/**
 * Puntuación z de la diferencia entre dos recuentos de elección.
 *
 * Es el contraste que de verdad delata una clave equivocada, y es más sensible
 * que la correlación para ese fallo concreto: si un distractor se elige 47 veces
 * y la clave 7, no hace falta mirar quién los eligió.
 */
function zCounts(n1: number, n2: number): number {
  const total = n1 + n2;
  return total === 0 ? 0 : (n1 - n2) / Math.sqrt(total);
}

function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i] as number;
    my += ys[i] as number;
  }
  mx /= n;
  my /= n;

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
  return dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
}

function median(v: readonly number[]): number | null {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? (s[mid] as number) : (((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

export interface SurveillanceInput {
  readonly attempts: readonly ObservedAttempt[];
  /** Habilidad estimada de cada persona, en logits (EAP del calibrador). */
  readonly abilities: ReadonlyMap<string, number>;
  /** Índice de la opción correcta de cada ítem. */
  readonly keyIndex: ReadonlyMap<string, number>;
  /** Opciones por ítem: fija el suelo de adivinación esperado. */
  readonly options?: number;
}

export function surveil(input: SurveillanceInput): ItemSurveillance[] {
  const nOptions = input.options ?? 5;
  const floorExpected = nOptions > 0 ? 1 / nOptions : 0;

  const byItem = new Map<string, ObservedAttempt[]>();
  for (const a of input.attempts) {
    const list = byItem.get(a.item) ?? [];
    list.push(a);
    byItem.set(a.item, list);
  }

  const out: ItemSurveillance[] = [];

  for (const [item, all] of byItem) {
    const answered = all.filter((a) => !a.abandoned && a.correct !== null);
    const nAbandoned = all.length - answered.length;
    const abandonRate = all.length === 0 ? 0 : nAbandoned / all.length;

    const theta = answered.map((a) => input.abilities.get(a.person) ?? 0);
    const hit: number[] = answered.map((a) => (a.correct === true ? 1 : 0));
    const p = answered.length === 0 ? 0 : hit.reduce((s, v) => s + v, 0) / answered.length;
    const rPbis = pearson(hit, theta);

    const key = input.keyIndex.get(item) ?? -1;
    const options: OptionStats[] = [];
    for (let i = 0; i < nOptions; i++) {
      const picked: number[] = answered.map((a) => (a.chosen === i ? 1 : 0));
      const count = picked.reduce((s, v) => s + v, 0);
      options.push({
        index: i,
        isKey: i === key,
        count,
        share: answered.length === 0 ? 0 : count / answered.length,
        rPbis: pearson(picked, theta),
      });
    }

    const latencies = answered
      .map((a) => a.latencyMs)
      .filter((v): v is number => v !== null && v > 0);
    const medianLatencyMs = median(latencies);

    // Suelo empírico: acierto en el quintil de habilidad más bajo. Es la medida
    // que sustituye a estimar `c` (ver `model.ts`).
    let floorObserved: number | null = null;
    if (answered.length >= 10) {
      const order = answered
        .map((a, i) => ({ th: theta[i] as number, u: hit[i] as number }))
        .sort((x, y) => x.th - y.th);
      const take = Math.max(2, Math.floor(order.length / 5));
      const low = order.slice(0, take);
      floorObserved = low.reduce((s, v) => s + v.u, 0) / low.length;
    }

    const flags: Flag[] = [];
    const enough = answered.length >= THRESHOLDS.minResponses;

    if (enough) {
      const n = answered.length;

      if (p < THRESHOLDS.pLow) {
        flags.push({ code: 'P_MUY_BAJA', quarantine: false,
          text: `sólo lo acierta el ${(p * 100).toFixed(0)} %: o está roto o sobra de difícil` });
      }
      if (p > THRESHOLDS.pHigh) {
        flags.push({ code: 'P_MUY_ALTA', quarantine: false,
          text: `lo acierta el ${(p * 100).toFixed(0)} %: no discrimina porque no cuesta` });
      }

      const z = zCorr(rPbis, n);
      if (z < -THRESHOLDS.zAlarm) {
        flags.push({ code: 'RPBIS_NEGATIVA', quarantine: true,
          text: `correlación con la habilidad ${rPbis.toFixed(2)} (z=${z.toFixed(1)}): los mejores `
            + 'lo fallan MÁS, que es la firma de doble solución o de clave equivocada' });
      } else if (rPbis < THRESHOLDS.rPbisLow) {
        flags.push({ code: 'RPBIS_BAJA', quarantine: false,
          text: `correlación con la habilidad ${rPbis.toFixed(2)}: apenas separa a fuertes de débiles` });
      }

      for (const o of options) {
        if (o.isKey || o.count === 0) continue;
        const zo = zCorr(o.rPbis, n);
        if (zo > THRESHOLDS.zAlarm) {
          flags.push({ code: 'DISTRACTOR_ATRACTOR', quarantine: true,
            text: `la opción ${o.index} correlaciona +${o.rPbis.toFixed(2)} con la habilidad `
              + `(z=${zo.toFixed(1)}): los mejores la eligen, así que probablemente también sea válida` });
        }
      }

      const keyOpt = options.find((o) => o.isKey);
      const worst = options.filter((o) => !o.isKey).sort((x, y) => y.count - x.count)[0];
      if (keyOpt !== undefined && worst !== undefined && worst.count > keyOpt.count) {
        const zc = zCounts(worst.count, keyOpt.count);
        flags.push({ code: 'DISTRACTOR_GANA_A_CLAVE', quarantine: zc > THRESHOLDS.zAlarm,
          text: `la opción ${worst.index} se elige más que la clave `
            + `(${worst.count} frente a ${keyOpt.count}, z=${zc.toFixed(1)})` });
      }

      if (floorObserved !== null && floorObserved > floorExpected + THRESHOLDS.floorExcess) {
        flags.push({ code: 'SUELO_ALTO', quarantine: false,
          text: `los peores aciertan el ${(floorObserved * 100).toFixed(0)} % frente al `
            + `${(floorExpected * 100).toFixed(0)} % del azar: hay descarte fácil` });
      }

      if (medianLatencyMs !== null && medianLatencyMs < THRESHOLDS.fastMs && p > 0.85) {
        flags.push({ code: 'RAPIDO_Y_FACIL', quarantine: false,
          text: `se resuelve en ${(medianLatencyMs / 1000).toFixed(1)} s con un ${(p * 100).toFixed(0)} % `
            + 'de acierto: puede haber pista superficial' });
      }
    }

    if (all.length >= THRESHOLDS.minResponses && abandonRate > THRESHOLDS.abandonHigh) {
      flags.push({ code: 'ABANDONO_ALTO', quarantine: false,
        text: `lo abandona el ${(abandonRate * 100).toFixed(0)} %` });
    }

    out.push({
      item,
      nResponses: answered.length,
      nAbandoned,
      p,
      rPbis,
      options,
      medianLatencyMs,
      abandonRate,
      floorObserved,
      flags,
      quarantine: flags.some((f) => f.quarantine),
    });
  }

  return out.sort((a, b) => a.rPbis - b.rPbis);
}
