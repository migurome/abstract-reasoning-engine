/**
 * Muestreo de programas de reglas y construcción de la escena semilla (doc 05.3).
 *
 * La escena semilla no se sortea al azar y luego se comprueba: se CONSTRUYE para
 * satisfacer las precondiciones de las reglas elegidas (un CSP resuelto de forma
 * constructiva). Sortear y rezar daría una tasa de aceptación ínfima.
 *
 * Precondiciones que importan de verdad, y que son la diferencia entre un ejercicio
 * legible y uno roto:
 *   · `rot` sobre un círculo es INVISIBLE -> el canal exige un glifo con orientación
 *     observable. Es el mismo fallo que detecta la canonicalización (riesgo R3),
 *     pero atajado en el origen.
 *   · `sides` sólo existe en polígonos y estrellas.
 *   · una progresión con saturación necesita recorrido suficiente para todos los pasos.
 *   · un ciclo exige que la semilla arranque en la fase correcta.
 */

import { FILL, ROT_STEPS, SIDES_MIN, TONE } from '../core/lattices.js';
import { channelSize, type ItemChannel } from '../core/channels.js';
import type { Rng } from '../core/rng.js';
import { makeItem, slotCount, type Glyph, type Item, type Layout, type Scene } from '../core/scene.js';
import type { Axis, Binding, OperatorId, Params, RuleProgram } from '../rules/types.js';
import { getTernary, setsEqual, type TernaryOperatorId } from '../rules/ternary.js';
import { isFillable, rotationOrder } from '../core/canonical.js';
import type { Family } from '../families/types.js';

export interface SampleConfig {
  readonly family: Family;
  readonly targetDifficulty: number;   // 1..10
  readonly maxItems: number;
}

/**
 * Glifos cuya orientación es observable Y conmensurable con el retículo.
 *
 * No basta con que el giro se vea: el orden de simetría tiene que DIVIDIR los 24
 * pasos de `rot`, o dos índices distintos producen figuras casi idénticas. Un
 * heptágono tiene periodo 24/7 = 3,43 pasos, así que `rot6` y `rot23` se
 * diferencian en unos 2°: canónicamente distintos, indistinguibles en pantalla.
 * `canonicalRotation` ya avisaba de que con periodo no entero «no se puede reducir
 * sin perder información»; lo que faltaba era no generarlos.
 *
 * Quedan fuera el pentágono y la estrella de cinco puntas (orden 5, y 24/5 = 4,8).
 * Los de orden 1 —flecha y arco— se quedan: sin simetría, los 24 giros son
 * distintos y todos visibles.
 */
const ROTATABLE: readonly Glyph[] = [
  { kind: 'triangle' }, { kind: 'square' }, { kind: 'arrow' }, { kind: 'line' },
  { kind: 'cross' }, { kind: 'arc' },
];

const TONE_SIZE = TONE.length;
const FILL_SIZE = FILL.length;

const NEUTRAL: readonly Glyph[] = [
  { kind: 'dot' }, { kind: 'circle' }, { kind: 'square' }, { kind: 'triangle' },
  { kind: 'polygon', n: 5 }, { kind: 'star', n: 5 },
];

interface ChannelSpec {
  readonly channel: ItemChannel | 'count';
  readonly weight: number;
  readonly glyphNeed: 'rotatable' | 'polygon' | 'fillable' | 'none';
  /** `laneLen` = casillas del carril de ESE eje, no del tablero entero. */
  sample(rng: Rng, laneLen: number, layout: Layout): { op: OperatorId; params: Params; seedValue: number } | null;

  /**
   * Muestreo para el papel BIAXIAL: gobernar los DOS ejes de una matriz a la vez.
   *
   * Existe como método aparte y no como bandera porque el papel exige parámetros
   * DISTINTOS de los del papel normal, y las dos condiciones son estrictas:
   *
   *  1. Operador RELATIVO (leer el valor anterior y desplazarlo). Uno absoluto como
   *     `CYCLE` escribe `valores[c mod k]` ignorando lo que hubiera, así que la
   *     regla de filas borraría la de columnas y ésta quedaría decorativa: rechazo
   *     `RULE_ELIMINATES_NOTHING` garantizado.
   *  2. Retículo CÍCLICO (`wrap`). Con saturación, el recorrido acumulado de los dos
   *     ejes desborda y la última fila sale aplastada contra el tope; además el
   *     solver dejaría de encontrar UNA progresión común a todos los carriles.
   *
   * Un canal sin este método no puede ser biaxial. `size` y `sides` quedan fuera a
   * propósito aunque técnicamente podrían: que una figura enorme pase de golpe a
   * ser diminuta, o un octógono a triángulo, se lee como un error de dibujo y no
   * como una regla.
   */
  sampleBiaxial?(rng: Rng, layout: Layout): { op: OperatorId; params: Params; seedValue: number } | null;
}

function gcd(a: number, b: number): number {
  return b === 0 ? Math.abs(a) : gcd(b, a % b);
}

/**
 * Periodo de una regla: cada cuántos pasos vuelve a repetirse un valor.
 *
 * Con UNA sola regla el periodo no puede ser menor o igual que la longitud del
 * carril, o el tablero repite casillas y sale degenerado. Sobre seis casillas: una
 * alternancia repite la 1, la 3 y la 5; un ciclo de tres repite la 1 y la 4; un giro
 * de 90 grados tiene periodo 4 y repite también.
 */
function periodOf(op: OperatorId, params: Params, size: number): number {
  if (op === 'ALTERNATE') return 2;
  if (op === 'CYCLE' || op === 'DISTRIBUTE') {
    const v = params['values'];
    return Array.isArray(v) ? v.length : 3;
  }
  if (op === 'PROGRESSION') {
    const delta = typeof params['delta'] === 'number' ? params['delta'] : 1;
    if (delta === 0) return 1;
    if (params['boundary'] !== 'wrap') return Infinity;   // monótona: nunca repite
    return size / gcd(size, Math.abs(delta));
  }
  return Infinity;
}

/** Valor inicial que permite `steps` pasos de `delta` sin salirse del retículo. */
function startForProgression(rng: Rng, size: number, delta: number, steps: number): number | null {
  const span = Math.abs(delta) * steps;
  if (span > size - 1) return null;
  return delta > 0 ? rng.range(0, size - 1 - span) : rng.range(span, size - 1);
}

/**
 * En carriles cortos (matrices 3x3, analogías) no se puede confirmar la periodicidad
 * de un ciclo a partir de los datos: con tres casillas y tres valores, "ciclo" y
 * "los tres valores aparecen una vez cada uno" son indistinguibles. La lectura
 * honesta es la segunda, así que ahí se emite `DISTRIBUTE` en vez de `CYCLE`.
 */
function periodicOp(laneLen: number, values: readonly number[]): OperatorId {
  return laneLen <= values.length ? 'DISTRIBUTE' : 'CYCLE';
}

const CHANNELS: readonly ChannelSpec[] = [
  {
    channel: 'slot', weight: 5, glyphNeed: 'none',
    sample(rng, _laneLen, layout) {
      const n = slotCount(layout);
      const delta = rng.pick([1, -1, 2, -2, 3].filter((d) => Math.abs(d) < n / 2 + 1));
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(n) };
    },
    sampleBiaxial(rng, layout) {
      const n = slotCount(layout);
      const delta = rng.pick([1, -1, 2, -2].filter((d) => Math.abs(d) < n / 2 + 1));
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(n) };
    },
  },
  {
    channel: 'rot', weight: 4, glyphNeed: 'rotatable',
    sample(rng) {
      // Múltiplos de 45 y 90 grados: los giros que aparecen en el material real.
      const delta = rng.pick([6, -6, 3, -3, 8, -8, 12]);
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(ROT_STEPS) };
    },
    sampleBiaxial(rng) {
      const delta = rng.pick([6, -6, 8, -8, 12]);
      return { op: 'PROGRESSION', params: { delta, boundary: 'wrap' }, seedValue: rng.int(ROT_STEPS) };
    },
  },
  {
    channel: 'tone', weight: 4, glyphNeed: 'none',
    sample(rng, laneLen) {
      if (rng.chance(1, 2)) {
        const values = rng.pick([[2, 1, 0], [0, 1, 2], [2, 0, 1]]);
        return { op: periodicOp(laneLen, values), params: { values }, seedValue: values[0] as number };
      }
      const values = rng.pick([[2, 0], [0, 2], [2, 1]]);
      return { op: periodicOp(laneLen, values), params: { values }, seedValue: values[0] as number };
    },
    // El tono recorre blanco -> gris -> negro y vuelve: es un ciclo de tres, igual
    // de legible al bajar por las columnas que al avanzar por las filas.
    sampleBiaxial(rng) {
      return {
        op: 'PROGRESSION',
        params: { delta: rng.chance() ? 1 : -1, boundary: 'wrap' },
        seedValue: rng.int(TONE_SIZE),
      };
    },
  },
  {
    channel: 'fill', weight: 3, glyphNeed: 'fillable',
    sample(rng, laneLen) {
      if (rng.chance(1, 2)) {
        const values = rng.pick([[0, 4], [4, 0], [4, 2]]);
        return { op: periodicOp(laneLen, values), params: { values }, seedValue: values[0] as number };
      }
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 5, delta, laneLen - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
    // La escala de relleno va de vacío a sólido; darle la vuelta es volver a
    // empezar, que es lo mismo que hace un ciclo y se lee igual de bien.
    sampleBiaxial(rng) {
      return {
        op: 'PROGRESSION',
        params: { delta: rng.chance() ? 1 : -1, boundary: 'wrap' },
        seedValue: rng.int(FILL_SIZE),
      };
    },
  },
  {
    channel: 'size', weight: 3, glyphNeed: 'none',
    sample(rng, laneLen) {
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 6, delta, laneLen - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
  },
  {
    channel: 'sides', weight: 3, glyphNeed: 'polygon',
    sample(rng, laneLen) {
      const delta = rng.pick([1, -1]);
      const start = startForProgression(rng, 6, delta, laneLen - 1);
      if (start === null) return null;
      return { op: 'PROGRESSION', params: { delta, boundary: 'fail' }, seedValue: start };
    },
  },
  {
    channel: 'count', weight: 2, glyphNeed: 'none',
    sample(rng) {
      return { op: 'COUNT_DELTA', params: { delta: rng.pick([1, -1]), boundary: 'fail' }, seedValue: 0 };
    },
  },
];

/**
 * Número de reglas según la dificultad objetivo. Es la palanca más fuerte sobre la
 * dificultad, así que conviene que sea nítida: con rangos solapados, la correlación
 * entre objetivo y dificultad real se quedaba en r = 0,62.
 *
 * El suelo lo impone la familia, no la dificultad: una matriz sin regla de columna
 * repite la primera columna en todas las filas. Por eso la palanca cuenta reglas
 * ADICIONALES sobre el mínimo estructural. Una serie va de 1 a 3 lógicas; una
 * matriz, de 2 a 4. Consecuencia que conviene decir en voz alta: **una matriz no
 * puede ser un ejercicio de dificultad 1**, y la escala de dificultad es global (un
 * 6 significa lo mismo en todas las familias), así que las matrices ocupan la parte
 * media-alta y no llegan al extremo fácil. Normalizar por familia haría que el
 * mando pareciera funcionar mejor a costa de que el número dejase de ser comparable
 * entre familias, que es justo lo que el Elo y la selección adaptativa necesitan.
 */
function ruleCountFor(difficulty: number, rng: Rng, minRules: number): number {
  const extra =
    difficulty <= 2 ? 0
    : difficulty <= 4 ? (rng.chance(3, 4) ? 0 : 1)
    : difficulty <= 6 ? 1
    : difficulty <= 8 ? (rng.chance(1, 2) ? 1 : 2)
    // El tramo más alto admite una lógica más, pero SÓLO en familias de varios
    // ejes. Una serie con cuatro lógicas sobre seis casillas satura los retículos
    // y se rechaza casi siempre; una matriz tiene dos ejes donde repartirlas, y sin
    // ese escalón no producía ni un solo ítem de dificultad 9 o 10.
    : minRules > 1 && difficulty >= 10 && rng.chance(1, 2) ? 3
    : 2;
  return minRules + extra;
}

/**
 * Reparto de reglas entre ejes para una familia de VARIOS ejes (las matrices).
 *
 * El reparto ingenuo —un canal por eje, todos distintos— produce matrices fáciles,
 * y el solver lo demuestra: si el tono sólo cambia por columnas, entonces el tono
 * es CONSTANTE a lo largo de cada fila, y ésa es la lectura más barata. Una matriz
 * así no es bidimensional; son dos series independientes pegadas. Medido sobre 400
 * matrices, ninguna pasaba de dificultad 7 y la media se quedaba en 2,2.
 *
 * Lo que hace bidimensional a una matriz es que ALGÚN canal avance por los dos
 * ejes: `celda(r,c).slot = semilla + dFila*c + dCol*r`. Entonces ninguna lectura
 * de un solo eje lo declara constante y hay que componer las dos lógicas.
 *
 * El canal biaxial NO puede ir solo: con un único canal variando, las casillas de
 * una misma antidiagonal salen idénticas (mismo `dFila*c + dCol*r`) y el tablero
 * se rechaza por degenerado. Siempre lleva acompañante.
 */
/**
 * ¿Choca este canal con los ya elegidos por exigir glifos incompatibles?
 *
 * Se comprueba AL ELEGIR y no después. Comprobarlo al final obligaba a tirar el
 * programa entero por una incompatibilidad que se resolvía cambiando un canal:
 * `NO_PROGRAM_FOUND` se multiplicó por dos en cuanto se añadió la restricción.
 * Aquí el bucle simplemente prueba otro canal.
 */
function conflicts(c: ChannelSpec, chosen: readonly { spec: ChannelSpec }[]): boolean {
  const need = (g: ChannelSpec['glyphNeed']): boolean =>
    c.glyphNeed === g || chosen.some((x) => x.spec.glyphNeed === g);
  // `sides` recorre 3..8 lados, y con 5 o 7 la simetría deja de ser conmensurable
  // con los 24 pasos de `rot`: los giros se vuelven indistinguibles a mitad de la
  // serie. Las dos lógicas no pueden convivir.
  return need('polygon') && need('rotatable');
}

function planMultiAxis(
  rng: Rng, axes: readonly Axis[], nRules: number, pool: readonly ChannelSpec[],
): { spec: ChannelSpec; axis: Axis }[] {
  const plan: { spec: ChannelSpec; axis: Axis }[] = [];

  // Con sólo dos reglas no cabe canal biaxial: ocuparía las dos y no quedaría
  // acompañante. Es la matriz fácil, y está bien que exista en la parte baja
  // de la escala.
  if (nRules >= 3) {
    const biaxial = pool.filter((c) => c.sampleBiaxial !== undefined);
    if (biaxial.length > 0) {
      const shared = rng.pick(biaxial);
      for (const axis of axes) plan.push({ spec: shared, axis });

      // Con cuatro reglas caben DOS canales bidimensionales: la matriz dura, donde
      // ninguna lectura de un solo eje explica nada y hay que componer los dos.
      if (nRules >= 2 * axes.length) {
        const second = biaxial.filter((c) => c.channel !== shared.channel);
        if (second.length > 0) {
          const other = rng.pick(second);
          for (const axis of axes) plan.push({ spec: other, axis });
        }
      }
    }
  }

  // El resto: canales nuevos, alternando ejes para que ninguno quede vacío.
  for (let guard = 0; guard < 60 && plan.length < nRules; guard++) {
    const axis = axes[plan.length % axes.length] as Axis;
    const c = rng.pick(pool);
    if (plan.some((x) => x.spec.channel === c.channel)) continue;
    if (c.channel === 'count' && plan.some((x) => x.spec.channel === 'slot')) continue;
    if (c.channel === 'slot' && plan.some((x) => x.spec.channel === 'count')) continue;
    if (conflicts(c, plan)) continue;
    plan.push({ spec: c, axis });
  }

  // Invariante del formato: ningún eje sin regla, o la primera fila/columna se
  // repite idéntica en todo el tablero.
  const covered = new Set(plan.map((x) => x.axis));
  return covered.size === axes.length ? plan : [];
}

/**
 * `ACCEL_PROG` es el operador con más poder discriminativo del catálogo (el patrón
 * "+1, +2, +3" del material EPSO): quien va con prisa lo lee como progresión lineal.
 */
function wantsAccel(difficulty: number, rng: Rng): boolean {
  if (difficulty <= 5) return false;
  return rng.chance(difficulty - 5, 6);
}

export interface SampledProgram {
  readonly program: RuleProgram;
  readonly channels: readonly string[];
}

export function sampleProgram(rng: Rng, cfg: SampleConfig): SampledProgram | null {
  const family = cfg.family;
  const layout: Layout = rng.chance(3, 4) ? { kind: 'ring', n: 8 } : { kind: 'row', n: 5 };
  // Una familia con varios ejes necesita AL MENOS una regla por eje. Sin regla de
  // columna, la primera columna de una matriz es idéntica en todas las filas y el
  // tablero sale degenerado por construcción: era el 75 % de los rechazos.
  // Consecuencia honesta: una matriz no puede ser un ítem de dificultad 1; tener dos
  // lógicas es intrínseco al formato.
  const multiAxis = family.axes.length > 1;
  const nRules = ruleCountFor(cfg.targetDifficulty, rng, family.axes.length);

  const laneLenOf = (axis: Axis): number => family.lanes(axis)[0]?.length ?? 2;

  // ── 1 · Repartir reglas entre ejes y canales ──────────────────────────────
  // La invariante de independencia es por EJE, no global: que el mismo canal siga
  // una regla por filas y otra por columnas no es un conflicto, es exactamente
  // cómo se construye una matriz de verdad, y `fila^c(columna^r(semilla))`
  // satisface las dos a la vez.
  const pool: ChannelSpec[] = [];
  for (const c of CHANNELS) for (let k = 0; k < c.weight; k++) pool.push(c);

  let chosen: { spec: ChannelSpec; axis: Axis }[];

  if (multiAxis) {
    chosen = planMultiAxis(rng, family.axes, nRules, pool);
  } else {
    const axis = family.axes[0] as Axis;
    chosen = [];
    for (let guard = 0; guard < 60 && chosen.length < nRules; guard++) {
      const c = rng.pick(pool);
      if (chosen.some((x) => x.spec.channel === c.channel)) continue;
      // `count` y `slot` interfieren: añadir elementos cambia qué huecos quedan libres.
      if (c.channel === 'count' && chosen.some((x) => x.spec.channel === 'slot')) continue;
      if (c.channel === 'slot' && chosen.some((x) => x.spec.channel === 'count')) continue;
      if (conflicts(c, chosen)) continue;
      chosen.push({ spec: c, axis });
    }
  }
  if (chosen.length === 0) return null;

  // ── 3 · Glifo compatible con TODAS las restricciones ──────────────────────
  const needsPolygon = chosen.some((c) => c.spec.glyphNeed === 'polygon');
  const needsRotatable = chosen.some((c) => c.spec.glyphNeed === 'rotatable');
  const needsFillable = chosen.some((c) => c.spec.glyphNeed === 'fillable');

  // Se elige del conjunto COMPATIBLE con todas las exigencias a la vez, en vez de
  // sortear y comprobar después. Con `rot` y `fill` juntos, por ejemplo, quedan el
  // triángulo y el cuadrado: son los rotables que además admiten relleno.
  const candidates: readonly Glyph[] = needsPolygon
    ? [{ kind: 'polygon', n: SIDES_MIN }, { kind: 'star', n: SIDES_MIN }]
    : (needsRotatable ? ROTATABLE : NEUTRAL).filter((g) => !needsFillable || isFillable(g));

  const usable = candidates.filter((g) => !needsRotatable || Number.isFinite(rotationOrder(g)));
  if (usable.length === 0) return null;
  const glyph: Glyph = needsPolygon && rng.chance(1, 3)
    ? (usable[1] as Glyph)
    : (rng.pick(usable) as Glyph);

  // ── 4 · Instanciar las reglas ─────────────────────────────────────────────
  const bindings: Binding[] = [];
  const seedValues = new Map<ItemChannel, number>();
  let accelBudget = wantsAccel(cfg.targetDifficulty, rng) ? 1 : 0;
  const soleRule = chosen.length === 1;

  for (const { spec, axis } of chosen) {
    const laneLen = laneLenOf(axis);
    // Un canal que aparece en dos ejes está en el papel biaxial y necesita su
    // propio muestreo: relativo y cíclico, o las dos reglas no componen.
    const isBiaxial = chosen.filter((x) => x.spec.channel === spec.channel).length > 1;

    // Se reintentan los parámetros en lugar de abandonar el programa entero: la
    // condición de periodo descarta parámetros concretos, no la combinación de
    // canales. Sin reintento, el rechazo sólo cambiaría de nombre.
    let s: { op: OperatorId; params: Params; seedValue: number } | null = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const cand = isBiaxial && spec.sampleBiaxial !== undefined
        ? spec.sampleBiaxial(rng, layout)
        : spec.sample(rng, laneLen, layout);
      if (cand === null) continue;
      if (soleRule && spec.channel !== 'count') {
        const size = channelSize(spec.channel, layout);
        if (periodOf(cand.op, cand.params, size) <= laneLen) continue;
      }
      s = cand;
      break;
    }
    if (s === null) return null;

    // Sólo los canales cíclicos admiten aceleración sin desbordar: en `size` o
    // `sides` una progresión acelerada agota el retículo en dos pasos. Y hacen falta
    // al menos cuatro casillas para que la aceleración sea observable.
    //
    // Un canal que gobierna los dos ejes queda fuera: la composición
    // fila^c(columna^r(...)) sólo es limpia con desplazamientos constantes, y con
    // aceleración el desplazamiento de una fila depende de en qué fila esté.
    const cyclic = spec.channel === 'slot' || spec.channel === 'rot';
    if (accelBudget > 0 && cyclic && !isBiaxial && s.op === 'PROGRESSION' && laneLen >= 4) {
      const delta0 = typeof s.params['delta'] === 'number' ? s.params['delta'] : 1;
      bindings.push({
        op: 'ACCEL_PROG', channel: spec.channel, selector: { kind: 'all' }, axis,
        params: { delta0, accel: rng.chance() ? 1 : -1, boundary: 'wrap' },
      });
      accelBudget -= 1;
    } else {
      bindings.push({ op: s.op, channel: spec.channel, selector: { kind: 'all' }, axis, params: s.params });
    }

    if (spec.channel !== 'count') seedValues.set(spec.channel, s.seedValue);
  }

  // ── 5 · Escena semilla que satisface las precondiciones ───────────────────
  const nSlots = slotCount(layout);
  const nItems = Math.min(
    rng.range(1, chosen.some((c) => c.spec.channel === 'count') ? 2 : 3),
    cfg.maxItems, nSlots - 2,
  );
  if (nItems < 1) return null;

  const slots = rng.shuffle(Array.from({ length: nSlots }, (_, i) => i)).slice(0, nItems);
  const baseSlot = seedValues.get('slot');

  const items: Item[] = slots.map((slot, i) => {
    const g: Glyph = glyph.kind === 'polygon' || glyph.kind === 'star'
      ? { ...glyph, n: (seedValues.get('sides') ?? 0) + SIDES_MIN }
      : glyph;

    return makeItem(`e${i}`, g, baseSlot !== undefined ? (baseSlot + i * 2) % nSlots : slot, {
      size: seedValues.get('size') ?? 2,
      rot: seedValues.get('rot') ?? 0,
      fill: seedValues.get('fill') ?? 4,
      tone: seedValues.get('tone') ?? 2,
      // Trazo siempre visible: así un relleno vacío sigue viéndose como contorno y
      // el número de elementos nunca cambia por accidente al variar el relleno.
      stroke: 2,
      hatch: 0,
      flip: 0,
    });
  });

  if (new Set(items.map((i) => i.slot)).size !== items.length) return null;

  const seedScene: Scene = { layout, items };
  return { program: { seedScene, bindings }, channels: chosen.map((c) => c.spec.channel) };
}

// ─── Programas conjuntistas ─────────────────────────────────────────────────

/**
 * Muestreo de un programa CONJUNTISTA (doc 03.4).
 *
 * Es una vía distinta y no un caso particular de `sampleProgram`, por el motivo de
 * fondo: aquí no hay semilla que propagar. Dos de cada tres celdas son datos libres
 * y sólo la tercera es consecuencia, así que el muestreo produce celdas, no reglas.
 *
 * Las restricciones que hacen legible un ítem conjuntista, todas comprobadas aquí
 * porque construir es más barato que rechazar:
 *
 *  · **Ninguna celda vacía ni llena.** Un conjunto vacío no se ve, y uno completo
 *    no deja ver qué falta.
 *  · **`A ≠ B`.** Si las dos primeras coinciden, unión, intersección y diferencia
 *    dan el mismo resultado y el ítem no distingue entre operadores.
 *  · **`C ∉ {A, B}`.** Si el resultado es una copia de un operando, la lectura
 *    «se repite la primera casilla» compite con la conjuntista y suele ganarle en
 *    MDL: el ítem se rechazaría luego por ambiguo.
 *  · **Las tres filas usan repartos distintos.** Tres filas iguales son una sola
 *    demostración repetida.
 */
export interface SampledSetProgram {
  readonly program: RuleProgram;
  readonly op: TernaryOperatorId;
}

/** Densidad de ocupación según la dificultad: más posiciones, más que comparar. */
function setSizeFor(difficulty: number, nSlots: number, rng: Rng): number {
  // Mínimo 2: con un solo elemento no puede haber solape propio (algo compartido y
  // algo propio a la vez), y sin solape propio las cuatro relaciones no se
  // distinguen entre sí. El techo se acota además por la rejilla: sobre cuatro
  // huecos, dos conjuntos de cuatro no dejan nada propio a ninguno.
  const lo = 2;
  const hi = Math.min(
    difficulty <= 3 ? 3 : difficulty <= 6 ? 4 : 5,
    Math.max(2, nSlots - 1),
  );
  return rng.range(lo, Math.max(lo, hi));
}

/**
 * Operador según la dificultad. El orden no es arbitrario: la unión es la lectura
 * que se intenta primero, y el XOR obliga a mantener dos condiciones a la vez.
 */
function setOpFor(difficulty: number, rng: Rng): TernaryOperatorId {
  if (difficulty <= 3) return 'SET_UNION';
  if (difficulty <= 5) return rng.chance() ? 'SET_UNION' : 'SET_INTERSECT';
  if (difficulty <= 7) return rng.pick<TernaryOperatorId>(['SET_INTERSECT', 'SET_XOR']);
  return rng.pick<TernaryOperatorId>(['SET_XOR', 'SET_XOR', 'SET_DIFF']);
}

export function sampleSetProgram(rng: Rng, cfg: SampleConfig): SampledSetProgram | null {
  const family = cfg.family;
  const lanes = family.lanes(family.axes[0] as Axis);
  if (lanes.length === 0 || lanes.some((l) => l.length !== 3)) return null;

  // Rejilla de posiciones: es la disposición en la que estos ítems son legibles.
  // Sobre un anillo, «qué posiciones están ocupadas» se lee mucho peor.
  //
  // El tamaño de la rejilla es una palanca de dificultad REAL, no cosmética:
  // comparar dos conjuntos sobre nueve posiciones exige nueve comprobaciones donde
  // sobre cuatro exige cuatro. Y es además la ÚNICA fuente de variedad que tiene
  // esta familia: con cuatro operadores en total, y sólo dos de ellos en el tramo
  // alto, medir la variedad por la firma de reglas daba 2 firmas distintas en 75
  // ejercicios. La forma de la rejilla es lo que hace que dos XOR no se parezcan.
  const shapes: readonly Layout[] = cfg.targetDifficulty <= 3
    ? [{ kind: 'grid', rows: 2, cols: 2 }, { kind: 'grid', rows: 2, cols: 3 }]
    : cfg.targetDifficulty <= 6
      ? [{ kind: 'grid', rows: 2, cols: 3 }, { kind: 'grid', rows: 3, cols: 2 }, { kind: 'grid', rows: 2, cols: 2 }]
      : [{ kind: 'grid', rows: 3, cols: 3 }, { kind: 'grid', rows: 2, cols: 3 }, { kind: 'grid', rows: 3, cols: 2 }];
  const layout = rng.pick(shapes);
  const nSlots = slotCount(layout);
  const opId = setOpFor(cfg.targetDifficulty, rng);
  const op = getTernary(opId);

  const glyph: Glyph = rng.pick([{ kind: 'dot' }, { kind: 'square' }, { kind: 'circle' }] as const);
  const all = Array.from({ length: nSlots }, (_, i) => i);

  // Tamaño 1 y no 2: sobre una rejilla de tres columnas, un elemento de tamaño 2
  // deja menos de dos unidades de hueco con el de al lado. En un ítem cuya única
  // pregunta es QUÉ POSICIONES están ocupadas, que se toquen entre sí convierte la
  // lectura en un ejercicio de agudeza visual.
  const cellOf = (slots: readonly number[], tag: string): Scene => ({
    layout,
    items: [...slots].sort((x, y) => x - y).map((slot, i) =>
      makeItem(`${tag}-${i}`, glyph, slot, { size: 1, fill: 4, tone: 2, stroke: 2 })),
  });

  const free: Scene[] = [];
  const rowKeys = new Set<string>();

  for (let r = 0; r < lanes.length; r++) {
    let placed = false;

    for (let attempt = 0; attempt < 40 && !placed; attempt++) {
      const sa = rng.shuffle(all).slice(0, setSizeFor(cfg.targetDifficulty, nSlots, rng));
      const sb = rng.shuffle(all).slice(0, setSizeFor(cfg.targetDifficulty, nSlots, rng));
      const A = new Set(sa);
      const B = new Set(sb);
      if (setsEqual(A, B)) continue;

      // SOLAPE PROPIO: los dos conjuntos comparten algo y cada uno tiene algo
      // propio. Es la condición que hace que las CUATRO relaciones den resultados
      // distintos en esta fila, y por tanto que la evidencia identifique cuál es.
      //
      // Sin ella el generador producía tableros donde XOR y unión coinciden en las
      // dos filas de ejemplo (ocurre siempre que los operandos son disjuntos): el
      // solver los rechazaba por ambiguos —con razón, porque un humano tampoco
      // podría distinguirlos— y eran más de la mitad de los rechazos en dificultad
      // alta. Comprobarlo al muestrear es gratis; descubrirlo en la puerta G5
      // cuesta construir el ítem entero para tirarlo.
      const inter = [...A].filter((v) => B.has(v)).length;
      if (inter === 0 || inter === A.size || inter === B.size) continue;

      const C = op.combine(A, B);
      if (C.size === 0 || C.size === nSlots) continue;
      if (setsEqual(C, A) || setsEqual(C, B)) continue;

      const key = [[...A].sort(), [...B].sort()].map((v) => v.join(',')).join('|');
      if (rowKeys.has(key)) continue;
      rowKeys.add(key);

      free.push(cellOf(sa, `r${r}c0`), cellOf(sb, `r${r}c1`));
      placed = true;
    }
    if (!placed) return null;
  }

  const seedScene = free[0] as Scene;
  return {
    program: {
      seedScene,
      bindings: [],
      ternary: { op: opId, axis: family.axes[0] as Axis, freeCells: free },
    },
    op: opId,
  };
}

/**
 * Punto de entrada único del muestreo. Despacha según la clase de programa que la
 * FAMILIA declara, de modo que ni el generador ni ninguna otra capa necesitan
 * saber qué familias existen.
 */
export function sampleFor(
  rng: Rng, cfg: SampleConfig,
): SampledProgram | SampledSetProgram | null {
  return cfg.family.programKind === 'ternary' ? sampleSetProgram(rng, cfg) : sampleProgram(rng, cfg);
}
