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
  | 'DISTRACTOR_ATRACTOR' | 'DISTRACTOR_DOMINANTE'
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
   * SUELO de la puntuación z. El corte real se calcula en cada corrida a partir
   * de cuántos contrastes se hacen (ver `zForFamily`); esto es sólo el mínimo
   * por debajo del cual no se baja aunque el banco sea diminuto.
   */
  zAlarm: 3,
  /**
   * Falsos positivos que se aceptan POR CORRIDA COMPLETA, no por contraste.
   *
   * Fijar la z en 3 fue el arreglo anterior y seguía siendo un número fijo donde
   * hacía falta una cuenta: con 80 ítems y cuatro distractores se contrastan 720
   * hipótesis, y a z=3 se esperan unos 0,97 falsos positivos — de hecho salió
   * exactamente uno. El corte tiene que depender de cuántas preguntas se hacen,
   * porque el riesgo de equivocarse al menos una vez crece con ellas.
   */
  familyErrors: 0.1,
  /** Margen sobre el suelo teórico de adivinación que se tolera. */
  floorExcess: 0.2,
  /** Latencia por debajo de la cual un acierto alto huele a pista superficial. */
  fastMs: 6000,
  abandonHigh: 0.25,
} as const;

/**
 * Inversa de la normal tipificada (aproximación racional de Acklam).
 *
 * Hace falta para traducir «acepto 0,1 falsos positivos en toda la corrida» a un
 * corte en z. Con una tabla fija habría que elegir de antemano cuántos ítems
 * tiene el banco, que es justo lo que no se sabe.
 */
function invNorm(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.383577518672690e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416];
  const lo = 0.02425;

  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;

  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return ((((((c[0] as number) * q + (c[1] as number)) * q + (c[2] as number)) * q
      + (c[3] as number)) * q + (c[4] as number)) * q + (c[5] as number))
      / (((((d[0] as number) * q + (d[1] as number)) * q + (d[2] as number)) * q
        + (d[3] as number)) * q + 1);
  }
  if (p > 1 - lo) return -invNorm(1 - p);

  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] as number) * r + (a[1] as number)) * r + (a[2] as number)) * r
    + (a[3] as number)) * r + (a[4] as number)) * r + (a[5] as number)) * q
    / (((((( b[0] as number) * r + (b[1] as number)) * r + (b[2] as number)) * r
      + (b[3] as number)) * r + (b[4] as number)) * r + 1);
}

/**
 * Corte en z para `nTests` contrastes simultáneos.
 *
 * Es la corrección de Bonferroni escrita como umbral en vez de como nivel: se
 * reparte el error que uno está dispuesto a cometer EN TODA LA CORRIDA entre las
 * pruebas que va a hacer. Con más ítems el corte sube solo, que es la propiedad
 * que un número fijo no tiene.
 */
export function zForFamily(nTests: number, familyErrors = THRESHOLDS.familyErrors): number {
  if (nTests <= 1) return THRESHOLDS.zAlarm;
  return Math.max(THRESHOLDS.zAlarm, invNorm(1 - familyErrors / nTests));
}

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
 * ¿Este distractor absorbe más fallos de los que le tocan?
 *
 * ── EL CONTRASTE QUE HABÍA AQUÍ ESTABA MAL ──────────────────────────────────
 *
 * La primera versión comparaba el distractor con LA CLAVE: si se elegía más
 * veces, alarma. Sobre la cohorte simulada retiró un ítem perfectamente sano
 * cuyo único delito era ser dificilísimo — y es que en un ítem que sólo acierta
 * el 8 %, los fallos se reparten entre cuatro opciones a razón del 23 % cada
 * una, así que CUALQUIERA de ellas gana a la clave sin que eso signifique nada.
 * El contraste confundía «atraer» con «estar en un ítem difícil».
 *
 * Lo que hay que preguntar no es si le gana a la clave sino si se lleva más de
 * su parte DE LOS FALLOS. Bajo la hipótesis de que un fallo se reparte por igual
 * entre los distractores, cada uno espera `1/(k−1)` de ellos; la desviación se
 * mide con el binomial de siempre. Así el contraste es independiente de lo
 * difícil que sea el ítem, que es justo lo que hacía falta.
 *
 * ── Y AUN ASÍ NO PUEDE RETIRAR NADA ─────────────────────────────────────────
 *
 * Arreglado el confundido con la dificultad, apareció el de verdad: **esa
 * hipótesis nula es falsa por construcción**. El proyecto entero se dedica a
 * fabricar distractores DESIGUALMENTE atractivos — la tabla `PLAUSIBILITY` del
 * doc 07 existe precisamente para que unos errores tienten más que otros. Sobre
 * una cohorte con atractivos distintos por etiqueta, este contraste retiró 41
 * ítems sanos de 86: estaba midiendo que los distractores funcionan.
 *
 * Lo que distingue una segunda lectura válida de un distractor simplemente
 * tentador no es cuánta gente lo elige, sino QUIÉN. Un error atractivo lo eligen
 * los DÉBILES, y correlaciona negativamente con la habilidad; una lectura
 * defendible la eligen los FUERTES, y correlaciona en positivo. Esa distinción no
 * está en los recuentos y no hay forma de sacarla de ellos: hay que mirar la
 * habilidad de quien elige, que es lo que hacen `RPBIS_NEGATIVA` y
 * `DISTRACTOR_ATRACTOR`.
 *
 * Así que esto queda como AVISO para revisión humana y no como causa de retirada.
 * Es información útil —un distractor que se lleva dos tercios de los fallos
 * merece una mirada— pero no es prueba de nada.
 */
function zShareOfErrors(count: number, totalWrong: number, nDistractors: number): number {
  if (totalWrong === 0 || nDistractors < 2) return 0;
  const p = 1 / nDistractors;
  const esperado = totalWrong * p;
  const se = Math.sqrt(totalWrong * p * (1 - p));
  return se <= 0 ? 0 : (count - esperado) / se;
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

  // Por ítem se contrasta la clave, cada distractor por separado y el dominante.
  // El corte sube con el total, de modo que ampliar el banco no multiplique las
  // retiradas injustas.
  const zCut = zForFamily(byItem.size * (nOptions + 1));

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
      if (z < -zCut) {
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
        if (zo > zCut) {
          flags.push({ code: 'DISTRACTOR_ATRACTOR', quarantine: true,
            text: `la opción ${o.index} correlaciona +${o.rPbis.toFixed(2)} con la habilidad `
              + `(z=${zo.toFixed(1)}): los mejores la eligen, así que probablemente también sea válida` });
        }
      }

      const distractores = options.filter((o) => !o.isKey);
      const fallos = distractores.reduce((s, o) => s + o.count, 0);
      const dominante = [...distractores].sort((x, y) => y.count - x.count)[0];
      if (dominante !== undefined && fallos > 0) {
        const zd = zShareOfErrors(dominante.count, fallos, distractores.length);
        if (zd > zCut) {
          const esperado = fallos / distractores.length;
          flags.push({ code: 'DISTRACTOR_DOMINANTE', quarantine: false,
            text: `la opción ${dominante.index} se lleva ${dominante.count} de los ${fallos} fallos `
              + `cuando le tocaban ${esperado.toFixed(0)} (z=${zd.toFixed(1)}): merece una mirada, `
              + 'aunque un distractor bueno también domina y esto solo no prueba nada' });
        }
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
