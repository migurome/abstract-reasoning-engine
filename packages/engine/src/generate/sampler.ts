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
import { channelSize, isCyclicChannel, type ItemChannel } from '../core/channels.js';
import type { Rng } from '../core/rng.js';
import { makeItem, slotCount, type Glyph, type Item, type Layout, type Scene } from '../core/scene.js';
import type { Axis, Binding, OperatorId, Params, RuleProgram } from '../rules/types.js';
import { getTernary, ternaryOperators, type TernaryOperatorId } from '../rules/ternary.js';
import type { MarkerBinding } from '../rules/marker.js';
import { canonicalKey, isFillable, rotationOrder } from '../core/canonical.js';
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

// ─── Programas de relación ternaria ────────────────────────────────────────

/**
 * Muestreo de un programa TERNARIO (doc 03.4).
 *
 * Es una vía distinta y no un caso particular de `sampleProgram`, por el motivo de
 * fondo: aquí no hay semilla que propagar. Dos de cada tres celdas son datos libres
 * y sólo la tercera es consecuencia, así que el muestreo produce celdas, no reglas.
 *
 * No sabe qué familias existen. La familia aporta su PLAN —qué relaciones admite y
 * cómo es una celda libre suya— y aquí sólo se imponen las condiciones que valen
 * para cualquier relación ternaria.
 */
export interface SampledSetProgram {
  readonly program: RuleProgram;
  readonly op: TernaryOperatorId;
}

export function sampleTernaryProgram(rng: Rng, cfg: SampleConfig): SampledSetProgram | null {
  const family = cfg.family;
  const axis = family.axes[0] as Axis;
  const lanes = family.lanes(axis);
  // La relación es posicional y ternaria: sobre carriles de otra longitud
  // sencillamente no está definida.
  if (lanes.length === 0 || lanes.some((l) => l.length !== 3)) return null;

  const plan = family.ternaryPlan?.(rng, cfg.targetDifficulty);
  if (plan === undefined || plan === null || plan.ops.length === 0) return null;

  const opId = rng.pick(plan.ops);
  const op = getTernary(opId);
  // Las RIVALES son TODAS las relaciones de la misma clase, no sólo las que la
  // familia muestrea en esta dificultad. El solver las prueba todas al buscar
  // lecturas alternativas, así que filtrar por el repertorio del momento dejaba
  // pasar tableros que una relación no muestreada explicaba igual de bien: la
  // aceptación de `setgrid` subía al 75 %, por encima de la banda sana, porque el
  // prefiltro era más laxo que la puerta.
  const rivals = ternaryOperators().filter((o) => o.id !== opId && o.kind === op.kind);

  const free: Scene[] = [];
  const seenRows = new Set<string>();

  for (let r = 0; r < lanes.length; r++) {
    let placed = false;

    for (let attempt = 0; attempt < 60 && !placed; attempt++) {
      const a = plan.freeCell(rng);
      const b = plan.freeCell(rng);
      if (a === null || b === null) continue;

      const c = op.derive(a, b);
      if (c === null) continue;

      const ka = canonicalKey(a);
      const kb = canonicalKey(b);
      const kc = canonicalKey(c);

      // Si los dos operandos coinciden, casi todas las relaciones dan lo mismo.
      if (ka === kb) continue;
      // Si el resultado copia un operando, «se repite la primera casilla» compite
      // con la relación y suele ganarle en MDL: el ítem se rechazaría por ambiguo.
      if (kc === ka || kc === kb) continue;

      // LA CONDICIÓN QUE HACE VÁLIDO EL ÍTEM: la evidencia identifica la relación.
      //
      // Empezó siendo una condición específica de los conjuntistas —«solape
      // propio»: que los dos conjuntos compartan algo y cada uno tenga algo suyo—
      // deducida a mano para que las cuatro relaciones dieran resultados distintos.
      // Pero esa era la consecuencia, no el principio. Enunciado de forma general
      // vale para cualquier repertorio, incluido el aritmético, y se comprueba solo:
      // ninguna rival puede producir la misma tercera casilla.
      //
      // Sin esto, el generador producía tableros donde XOR y unión coinciden en las
      // dos filas de ejemplo. El solver los rechazaba por ambiguos —con razón,
      // porque un humano tampoco podría distinguirlos— y eran más de la mitad de
      // los rechazos en dificultad alta. Comprobarlo al muestrear es gratis;
      // descubrirlo en la puerta G5 cuesta construir el ítem entero para tirarlo.
      if (rivals.some((rv) => {
        const d = rv.derive(a, b);
        return d !== null && canonicalKey(d) === kc;
      })) continue;

      const rowKey = `${ka}|${kb}`;
      if (seenRows.has(rowKey)) continue;
      seenRows.add(rowKey);

      free.push(a, b);
      placed = true;
    }
    if (!placed) return null;
  }

  const seedScene = free[0] as Scene;
  return {
    program: { seedScene, bindings: [], ternary: { op: opId, axis, freeCells: free } },
    op: opId,
  };
}

// ─── Programas de INSTRUCCIÓN (O16) ────────────────────────────────────────

/**
 * Muestreo de un programa de MARCADOR (doc 03, O16).
 *
 * Tercera vía, por el mismo motivo que la ternaria tiene la suya: aquí la semilla
 * no basta como ADN. La secuencia de órdenes es un dato libre —lo que el ejercicio
 * enuncia— y hay que sortearla, no derivarla.
 *
 * Todo lo que hace legible una instrucción se CONSTRUYE aquí en vez de comprobarse
 * después, que es la disciplina del resto de este fichero:
 *
 *  1. **El marcador tiene que verse como un marcador.** Glifo propio, hueco propio
 *     y ningún sujeto que lo comparta. Si se confundiera con la figura, el
 *     ejercicio no tendría instrucción: tendría ruido.
 *  2. **Todas las órdenes aparecen, y ninguna hace lo que otra.** Si una orden no
 *     sale nunca no hay nada que demostrar; si dos hacen lo mismo, lo que hay es
 *     una progresión corriente con un adorno al lado — y el solver lo descubre y la
 *     lee así, que es más barato. Sería un ítem fácil disfrazado de difícil, el
 *     peor resultado posible para la calibración.
 *  3. **Ninguna casilla se repite.** Dos casillas son iguales si coinciden en lo
 *     que se ve, y lo que se ve aquí es el par (figura, orden).
 */
export interface SampledMarkerProgram {
  readonly program: RuleProgram;
  readonly marker: MarkerBinding;
}

/** Variantes de marcador: qué símbolo, en qué canal se lee y con qué estados. */
const MARKER_KITS: readonly {
  glyph: Glyph; signal: ItemChannel; states: readonly number[];
}[] = [
  // Una flecha que apunta arriba o abajo. Orden de simetría 1: los 24 giros se ven.
  { glyph: { kind: 'arrow' }, signal: 'rot', states: [0, 12] },
  // Tres direcciones. Una orden más que recordar, y con ella el salto al tramo
  // extremo de la escala que `MARKER_OP` promete (doc 03, O16).
  { glyph: { kind: 'arrow' }, signal: 'rot', states: [0, 6, 12] },
  // Un símbolo claro u oscuro. El tono es el contraste más inmediato que hay.
  { glyph: { kind: 'circle' }, signal: 'tone', states: [0, 2] },
  { glyph: { kind: 'circle' }, signal: 'tone', states: [0, 1, 2] },
];

/**
 * Canales que una orden puede gobernar, con los pasos que tienen sentido en cada
 * uno. Se dan como repertorio y el muestreo compone tantos como estados tenga el
 * marcador. `slot` queda fuera: los sujetos chocarían con el hueco reservado.
 */
const MARKER_TARGETS: readonly { channel: ItemChannel; steps: readonly number[] }[] = [
  { channel: 'rot', steps: [6, -6, 3, -3, 9, -9] },
  { channel: 'fill', steps: [1, -1, 2, -2] },
  { channel: 'size', steps: [1, -1, 2] },
  { channel: 'tone', steps: [1, -1] },
];

/** Intentos de composición antes de rendirse y volver a la vía serial. */
const MARKER_TRIES = 40;

/** Hueco reservado al marcador. Ningún sujeto lo ocupa. */
const MARKER_SLOT = 0;

/**
 * ¿Puede esta familia llevar una instrucción?
 *
 * Una orden gobierna UN recorrido: con dos ejes habría que decidir a cuál obedece
 * cada casilla, y eso ya no es una orden sino un acertijo sobre la orden. Y hacen
 * falta al menos cuatro casillas, o no hay transiciones donde demostrar que las
 * órdenes distintas hacen cosas distintas.
 *
 * Se pregunta ANTES de sortear nada, y eso importa más de lo que parece: si el
 * sorteo se consumiera igualmente en las familias que no admiten marcador, el flujo
 * aleatorio se desplazaría y todas ellas generarían ejercicios distintos a los de
 * ayer sin que nada hubiera cambiado para ellas. Las mediciones publicadas de
 * `grid3x3`, `analogy` y las conjuntistas dejarían de reproducirse por un cambio
 * que no les afecta.
 */
export function familyAllowsMarker(family: Family): boolean {
  if (family.axes.length !== 1 || family.axes[0] !== 'seq') return false;
  const lane = family.lanes('seq')[0];
  return lane !== undefined && lane.length >= 4;
}

export function sampleMarkerProgram(rng: Rng, cfg: SampleConfig): SampledMarkerProgram | null {
  const family = cfg.family;
  if (!familyAllowsMarker(family)) return null;
  const axis = 'seq' as Axis;
  const lane = family.lanes(axis)[0] as readonly number[];

  const layout: Layout = { kind: 'ring', n: 8 };
  // Sólo las `lane.length - 1` primeras órdenes gobiernan una transición; la última
  // casilla lleva símbolo porque lo lleva el formato, pero no manda sobre nada.
  const gobiernan = lane.length - 1;

  for (let intento = 0; intento < MARKER_TRIES; intento++) {
    const kit = rng.pick(MARKER_KITS);
    // Hacen falta tantas transiciones como órdenes, y una más para que alguna se
    // repita: si cada orden apareciera exactamente una vez, «la orden manda» y
    // «cada casilla hace una cosa distinta» serían indistinguibles.
    if (kit.states.length > gobiernan - 1) continue;

    const target = rng.pick(MARKER_TARGETS.filter((t) => t.channel !== kit.signal));
    if (target === undefined) continue;

    const steps = rng.shuffle([...target.steps]).slice(0, kit.states.length);
    if (steps.length < kit.states.length) continue;

    const signals = Array.from({ length: lane.length }, () => rng.int(kit.states.length));
    if (new Set(signals.slice(0, gobiernan)).size !== kit.states.length) continue;

    // ── Recorrido del canal gobernado ───────────────────────────────────────
    const size = channelSize(target.channel, layout);
    const cyclic = isCyclicChannel(target.channel);
    let acc = 0;
    const recorrido = [0];
    for (let t = 0; t < gobiernan; t++) {
      acc += steps[signals[t] as number] as number;
      recorrido.push(acc);
    }

    // Valor inicial que aguanta el recorrido entero: se construye para que quepa,
    // igual que `startForProgression`.
    let start: number;
    if (cyclic) {
      start = rng.int(size);
    } else {
      const min = -Math.min(...recorrido);
      const max = size - 1 - Math.max(...recorrido);
      if (min > max) continue;
      start = rng.range(min, max);
    }
    const valores = recorrido.map((d) => (((start + d) % size) + size) % size);

    // ── La condición que evita el tablero degenerado ────────────────────────
    //
    // Exigir que los VALORES fueran todos distintos sería más fuerte de lo
    // necesario y dejaría fuera los retículos pequeños —el tono tiene tres valores
    // y no hay forma de recorrer seis casillas sin repetir—. La condición exacta es
    // que no se repita el PAR (figura, orden), que es lo que se ve. Comprobarlo
    // aquí en vez de descubrirlo en `DEGENERATE_BOARD` tras construir el tablero
    // entero: era más de la mitad de los intentos de esta vía.
    const pares = valores.map((v, i) => `${v}|${signals[i] as number}`);
    if (new Set(pares).size !== pares.length) continue;
    if (new Set(valores).size < 2) continue;

    // ── Glifo de los sujetos ────────────────────────────────────────────────
    //
    // Para una orden sobre el GIRO no basta con que la orientación se vea: hay que
    // mirar el periodo de simetría. Un cuadrado tiene orden 4, así que la
    // canonicalización reduce `rot` módulo 6 y los giros de 90° son literalmente
    // la misma figura. El tablero salía con casillas idénticas y se rechazaba por
    // `DEGENERATE_BOARD` — el 56 % de los intentos de esta vía, y por un motivo
    // que no tenía nada que ver con la instrucción.
    //
    // Se toman los glifos de `ROTATABLE`, que ya están filtrados por
    // conmensurabilidad con el retículo, y el recorrido se comprueba módulo el
    // periodo REAL del glifo, unas líneas más abajo.
    const usables = (target.channel === 'rot' ? ROTATABLE : NEUTRAL).filter((g) =>
      g.kind !== kit.glyph.kind
      && (target.channel !== 'rot' || Number.isFinite(rotationOrder(g)))
      && (target.channel !== 'fill' || isFillable(g))
      && (target.channel !== 'tone' || isFillable(g)));
    if (usables.length === 0) continue;
    const subjectGlyph = rng.pick(usables);

    // El periodo con el que el ojo ve este canal sobre este glifo. Sólo el giro lo
    // tiene distinto del retículo; en los demás canales coinciden.
    const periodo = target.channel === 'rot'
      ? (Number.isInteger(size / rotationOrder(subjectGlyph)) ? size / rotationOrder(subjectGlyph) : size)
      : size;
    const vistos = valores.map((v) => ((v % periodo) + periodo) % periodo);
    const paresVistos = vistos.map((v, i) => `${v}|${signals[i] as number}`);
    if (new Set(paresVistos).size !== paresVistos.length) continue;
    if (new Set(vistos).size < 2) continue;

    // Lo que esta comprobación NO alcanza, y por qué se deja a la puerta: la
    // canonicalización colapsa combinaciones que la aritmética ve distintas. Un
    // elemento con `tone` blanco no muestra relleno, así que `fill=4,tone=0` y
    // `fill=0,tone=0` son la MISMA figura (doc 02.5). Comprobarlo aquí exigiría
    // construir el tablero, que es lo que hace el generador dos líneas después;
    // duplicarlo sólo movería el rechazo de sitio.

    // ── Escena semilla: marcador en su hueco, sujetos en los demás ──────────
    const nSubjects = Math.min(rng.range(1, 2), Math.max(1, cfg.maxItems - 1));
    const libres = rng.shuffle(
      Array.from({ length: slotCount(layout) }, (_, i) => i).filter((i) => i !== MARKER_SLOT),
    ).slice(0, nSubjects);

    const marker: MarkerBinding = {
      axis: 'seq', glyph: kit.glyph.kind, slot: MARKER_SLOT,
      signal: kit.signal, target: target.channel,
      states: kit.states, steps, signals,
    };

    const items: Item[] = [
      makeItem('m', kit.glyph, MARKER_SLOT, {
        size: 1, stroke: 2, fill: 0, tone: 2,
        [kit.signal]: kit.states[signals[0] as number] as number,
      }),
      ...libres.map((slot, i) => makeItem(`s${i}`, subjectGlyph, slot, {
        size: 2, rot: 0, fill: 4, tone: 2, stroke: 2, hatch: 0, flip: 0,
        [target.channel]: start,
      })),
    ];

    return { program: { seedScene: { layout, items }, bindings: [], marker }, marker };
  }

  return null;
}

/**
 * Dificultad a partir de la cual se sortean instrucciones, y con qué frecuencia.
 *
 * El doc 03 reserva `MARKER_OP` para dificultad alta y la razón es su coste: 6, el
 * más caro del catálogo. Un ítem de instrucción no puede salir fácil ni forzándolo,
 * así que ofrecerlo en la parte baja de la escala sólo produciría ejercicios cuya
 * dificultad medida no se parece a la pedida — que es justo lo que penaliza el
 * indicador de correlación del doc 12.5.
 *
 * La probabilidad crece con la dificultad en vez de ser fija porque en el 7 la
 * instrucción es una opción entre otras y en el 10 es casi la única forma de
 * llegar: una serie con cuatro lógicas satura los retículos (ver `ruleCountFor`).
 */
const MARKER_MIN_DIFFICULTY = 7;

/**
 * Punto de entrada único del muestreo. Despacha según la clase de programa que la
 * FAMILIA declara, de modo que ni el generador ni ninguna otra capa necesitan saber
 * qué familias existen.
 */
export function sampleFor(
  rng: Rng, cfg: SampleConfig,
): SampledProgram | SampledSetProgram | SampledMarkerProgram | SampledInvariantProgram | null {
  if (cfg.family.programKind === 'ternary') return sampleTernaryProgram(rng, cfg);
  if (cfg.family.programKind === 'invariant') return sampleInvariantProgram(rng, cfg);

  if (familyAllowsMarker(cfg.family)
      && cfg.targetDifficulty >= MARKER_MIN_DIFFICULTY
      && rng.chance(cfg.targetDifficulty - MARKER_MIN_DIFFICULTY + 1, 5)) {
    const m = sampleMarkerProgram(rng.derive('marker'), cfg);
    // Si la composición no cuaja se sigue por la vía serial en vez de abandonar:
    // la dificultad se alcanza también con más lógicas.
    if (m !== null) return m;
  }

  return sampleProgram(rng, cfg);
}

// ─── Programas de INVARIANTE: el intruso (doc 04, F5) ──────────────────────

/**
 * Muestreo de un ítem de INTRUSO.
 *
 * La condición que hace válido el ejercicio no es que exista un criterio, sino
 * que **no exista ningún otro**: con cinco figuras y una docena de rasgos
 * observables, que otra celda sea «la rara» por otro motivo es lo normal, no la
 * excepción (doc 04, F5). El muestreo se construye entero alrededor de eso.
 *
 * La idea, que es lo único que hay que entender aquí:
 *
 *   · El rasgo CRITERIAL se reparte 4-1. Es el que señala al intruso.
 *   · Todo lo demás se reparte 5-0 (constante) o 3-2. **Un reparto 3-2 no señala
 *     a nadie**, así que da variedad sin crear un criterio rival.
 *
 * Sin la variedad, el ítem sería cinco figuras idénticas salvo una y se
 * resolvería sin razonar. Con variedad repartida al azar, aparecerían criterios
 * rivales y el ítem sería ambiguo. El 3-2 es exactamente la forma de tener lo uno
 * sin lo otro, y es comprobable: la puerta G5 lo verifica después sobre el
 * espacio COMPLETO de predicados, incluidos los que este muestreador no usa.
 */
export interface SampledInvariantProgram {
  readonly program: RuleProgram;
  readonly feature: string;
}

/** Cómo se fabrica una celda antes de convertirla en escena. */
interface CellSpec {
  glyph: Glyph;
  count: number;
  slots: readonly number[];
  tone: number;
  fill: number;
  size: number;
}

/**
 * Rasgos que el muestreador sabe CONSTRUIR, con su coste de lectura.
 *
 * No es todo `H_pred`: el solver prueba más rasgos de los que esto genera, y así
 * tiene que ser — un prefiltro más laxo que la puerta deja pasar ítems ambiguos,
 * que es la lección que dejó `setgrid` (doc 04).
 */
const CRITERIA: readonly {
  id: string; cost: number;
  /** Aplica el valor `k`-ésimo del rasgo a la plantilla. `null` si no se puede. */
  apply(spec: CellSpec, variante: number, rng: Rng): CellSpec | null;
}[] = [
  {
    id: 'glifo', cost: 1,
    apply: (s, v) => {
      const g = [{ kind: 'circle' }, { kind: 'square' }, { kind: 'triangle' }][v];
      return g === undefined ? null : { ...s, glyph: g as Glyph };
    },
  },
  {
    id: 'tono', cost: 1,
    apply: (s, v) => ({ ...s, tone: [0, 2, 1][v] ?? 0 }),
  },
  {
    id: 'tamaño', cost: 1,
    apply: (s, v) => ({ ...s, size: [1, 4, 2][v] ?? 1 }),
  },
  {
    id: 'lados', cost: 1,
    apply: (s, v) => {
      const n = [3, 6, 4][v];
      return n === undefined ? null : { ...s, glyph: { kind: 'polygon', n } };
    },
  },
  {
    id: 'n_elementos', cost: 1,
    apply: (s, v) => ({ ...s, count: [2, 3, 4][v] ?? 2 }),
  },
  {
    // Los conformes llevan un número PAR de figuras, pero no el mismo: si todos
    // llevaran dos, el criterio barato sería «hay dos» y la paridad no se leería
    // nunca. Es la diferencia entre un ítem de 3 y uno de 8.
    id: 'paridad', cost: 3,
    apply: (s, v, rng) => ({ ...s, count: v === 0 ? rng.pick([2, 4]) : rng.pick([1, 3]) }),
  },
];

/** Rasgos de RUIDO: se reparten 3-2 y por eso no señalan a nadie. */
const NOISE: readonly { id: string; apply(spec: CellSpec, lado: number): CellSpec }[] = [
  { id: 'tono', apply: (s, l) => ({ ...s, tone: l === 0 ? 2 : 1 }) },
  { id: 'tamaño', apply: (s, l) => ({ ...s, size: l === 0 ? 2 : 3 }) },
  { id: 'relleno', apply: (s, l) => ({ ...s, fill: l === 0 ? 4 : 2 }) },
];

function sceneFromSpec(spec: CellSpec, layout: Layout, tag: string): Scene | null {
  if (spec.count < 1 || spec.count > spec.slots.length) return null;
  const items: Item[] = spec.slots.slice(0, spec.count).map((slot, i) =>
    makeItem(`${tag}-${i}`, spec.glyph, slot, {
      size: spec.size, rot: 0, fill: spec.fill, tone: spec.tone,
      stroke: 2, hatch: 0, flip: 0,
    }));
  return { layout, items };
}

/**
 * Las dos palancas de dificultad de un intruso, movidas a la vez y por bandas.
 *
 * La primera es CUÁNTO CUESTA LEER EL CRITERIO: «todos son círculos» se ve;
 * «todos tienen un número par de figuras» hay que construirlo. La segunda es
 * CUÁNTAS DIMENSIONES HAY QUE DESCARTAR antes de dar con él, que es lo que cobra
 * `residualCost`.
 *
 * Van juntas y por bandas porque sortearlas por separado daba una escala con
 * agujeros: la correlación entre dificultad pedida y medida se quedaba en r = 0,56,
 * por debajo del objetivo de 0,70 del doc 12.5, y el histograma tenía dos montones
 * con nada entre medias. No es un defecto de la fórmula: es que sólo había dos
 * niveles de ruido y dos de criterio, así que sólo había cuatro dificultades
 * alcanzables.
 *
 * Un detalle que arrastra más de lo que parece: un criterio sobre el NÚMERO de
 * figuras hace variar también las posiciones ocupadas y a veces la paridad, así
 * que sube el coste residual sin que nadie añada ruido. Por eso ocupa la banda
 * media aunque su coste propio sea 1.
 */
function planFor(difficulty: number): { costes: readonly number[]; ruido: number } {
  if (difficulty <= 2) return { costes: [1], ruido: 0 };
  if (difficulty <= 4) return { costes: [1], ruido: 1 };
  if (difficulty <= 6) return { costes: [1], ruido: 2 };
  if (difficulty <= 8) return { costes: [3], ruido: 2 };
  return { costes: [3], ruido: 3 };
}

export function sampleInvariantProgram(
  rng: Rng, cfg: SampleConfig,
): SampledInvariantProgram | null {
  const n = cfg.family.cellCount;
  if (n < 4) return null;

  const layout: Layout = { kind: 'ring', n: 8 };

  const plan = planFor(cfg.targetDifficulty);
  // En la banda media se prefiere el criterio de conteo: su coste propio es 1 pero
  // arrastra las posiciones ocupadas, y eso lo sitúa entre los baratos y la paridad.
  const repertorio = cfg.targetDifficulty >= 5 && cfg.targetDifficulty <= 6
    ? CRITERIA.filter((c) => c.id === 'n_elementos')
    : CRITERIA.filter((c) => plan.costes.includes(c.cost));
  const criterio = rng.pick(repertorio.length > 0 ? repertorio : CRITERIA);
  if (criterio === undefined) return null;

  const base: CellSpec = {
    glyph: { kind: 'circle' }, count: 2,
    slots: Array.from({ length: slotCount(layout) }, (_, i) => i),
    tone: 2, fill: 4, size: 2,
  };

  const ruidos = rng.shuffle(NOISE.filter((x) => x.id !== criterio.id))
    .slice(0, plan.ruido);

  const oddIndex = rng.int(n);
  // El reparto 3-2 del ruido se sortea aparte del intruso: si coincidiera siempre
  // con él, el ruido dejaría de ser ruido y sería una segunda pista.
  const lados = ruidos.map(() => rng.shuffle(Array.from({ length: n }, (_, i) => (i < 3 ? 0 : 1))));

  const cells: Scene[] = [];
  for (let i = 0; i < n; i++) {
    let spec: CellSpec | null = { ...base };
    spec = criterio.apply(spec, i === oddIndex ? 1 : 0, rng);
    if (spec === null) return null;
    for (let k = 0; k < ruidos.length; k++) {
      spec = (ruidos[k] as { apply(s: CellSpec, l: number): CellSpec })
        .apply(spec, (lados[k] as number[])[i] as number);
    }
    // Cada celda coloca sus figuras en huecos PROPIOS Y DISTINTOS de los de las
    // demás. Si dos celdas coincidieran en todo, serían la misma figura y el ítem
    // se caería por `DUPLICATE_OPTIONS` — era el 41 % de los intentos cuando el
    // reparto se sorteaba sin más, y no por ningún motivo interesante: con cinco
    // celdas sacando pares de un conjunto de cuatro huecos, el cumpleaños decide.
    let sc: Scene | null = null;
    for (let intento = 0; intento < 30 && sc === null; intento++) {
      const slots = rng.shuffle([...base.slots]);
      const cand = sceneFromSpec({ ...spec, slots }, layout, `c${i}`);
      if (cand === null) return null;
      const k = canonicalKey(cand);
      if (!cells.some((c) => canonicalKey(c) === k)) sc = cand;
    }
    if (sc === null) return null;
    cells.push(sc);
  }

  return {
    program: {
      seedScene: cells[0] as Scene,
      bindings: [],
      invariant: { feature: criterio.id, cells, oddIndex },
    },
    feature: criterio.id,
  };
}
