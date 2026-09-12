/**
 * Variación de programas: el operador que hace posible la búsqueda por iluminación
 * (doc 05.5).
 *
 * POR QUÉ NO SE MUTA LA SEED. Un algoritmo de calidad-diversidad necesita
 * **localidad**: que un cambio pequeño en el genoma produzca un cambio pequeño en
 * el comportamiento. Sólo así tiene sentido partir de un ejemplar bueno y buscar
 * cerca. La seed no la tiene — es la entrada de una función de hash, y cambiarle un
 * carácter produce un ejercicio sin ninguna relación con el anterior. Mutar seeds
 * sería sorteo con otro nombre, y además uno más caro que el muestreo directo.
 *
 * El genoma con localidad es el PROGRAMA. Cambiar un delta de +1 a +2 da un
 * ejercicio reconociblemente emparentado; cambiar un canal, uno de la misma familia
 * de dificultad; añadir una lógica, uno más difícil pero del mismo linaje.
 *
 * Las mutaciones no comprueban nada: producen candidatos, y el generador los valida
 * como a cualquier otro. Una mutación que rompa un retículo se rechazará por
 * `RULE_FAILED` igual que un muestreo desafortunado, y eso está bien — filtrar aquí
 * duplicaría la lógica de las puertas.
 */

import { channelSize, getChannel, setChannel } from '../core/channels.js';
import type { ItemChannel } from '../core/channels.js';
import type { Rng } from '../core/rng.js';
import type { Scene } from '../core/scene.js';
import { getTernary, ternaryOperators } from '../rules/ternary.js';
import type { Binding, Params, RuleProgram } from '../rules/types.js';
import type { Family } from '../families/types.js';

/** Qué se le hizo al programa. Se registra para poder medir qué mutación rinde. */
export type MutationKind =
  | 'delta' | 'boundary' | 'values' | 'operator' | 'channel'
  | 'axis' | 'seed-value' | 'add-rule' | 'drop-rule'
  | 'ternary-op' | 'ternary-cell'
  | 'marker-step' | 'marker-signals' | 'marker-target'
  | 'invariant-noise' | 'invariant-odd';

export interface Mutation {
  readonly program: RuleProgram;
  readonly kind: MutationKind;
}

function num(p: Params, k: string, d = 0): number {
  const v = p[k];
  return typeof v === 'number' ? v : d;
}

function withParams(b: Binding, params: Params): Binding {
  return { ...b, params: { ...b.params, ...params } };
}

function replaceBinding(program: RuleProgram, i: number, b: Binding): RuleProgram {
  return { ...program, bindings: program.bindings.map((x, k) => (k === i ? b : x)) };
}

/**
 * Mutaciones de un programa SERIAL. Ordenadas de menor a mayor salto: las primeras
 * mueven el ejercicio dentro de su celda del mapa, las últimas lo empujan a otra.
 */
function mutateSerial(program: RuleProgram, rng: Rng, family: Family): Mutation | null {
  const n = program.bindings.length;
  if (n === 0) return null;

  const i = rng.int(n);
  const b = program.bindings[i] as Binding;
  const layout = program.seedScene.layout;
  const size = b.channel === 'count' ? 16 : channelSize(b.channel as ItemChannel, layout);

  const choices: MutationKind[] = ['delta', 'boundary', 'values', 'operator', 'axis'];
  if (n < 4) choices.push('add-rule');
  if (n > 1) choices.push('drop-rule');

  switch (rng.pick(choices)) {
    case 'delta': {
      // El paso más pequeño posible: mismo operador, misma estructura, otro ritmo.
      if (b.params['delta'] === undefined && b.params['delta0'] === undefined) return null;
      const key = b.params['delta'] !== undefined ? 'delta' : 'delta0';
      const cur = num(b.params, key, 1);
      const next = cur + rng.pick([1, -1, 2, -2]);
      if (next === 0 || Math.abs(next) >= size) return null;
      return { program: replaceBinding(program, i, withParams(b, { [key]: next })), kind: 'delta' };
    }

    case 'boundary': {
      // Cambia qué pasa al llegar al tope: es un cambio diminuto en el genoma y
      // grande en el ejercicio, porque decide si la serie da la vuelta o se para.
      const cur = b.params['boundary'];
      if (cur === undefined) return null;
      const next = cur === 'wrap' ? 'clamp' : cur === 'clamp' ? 'fail' : 'wrap';
      return { program: replaceBinding(program, i, withParams(b, { boundary: next })), kind: 'boundary' };
    }

    case 'values': {
      const vs = b.params['values'];
      if (!Array.isArray(vs) || vs.length < 2) return null;
      const rotated = [...(vs as readonly number[]).slice(1), vs[0] as number];
      return { program: replaceBinding(program, i, withParams(b, { values: rotated })), kind: 'values' };
    }

    case 'operator': {
      // Salto medio: la misma lógica contada de otra forma.
      const alt = b.op === 'PROGRESSION' ? 'ACCEL_PROG'
        : b.op === 'ACCEL_PROG' ? 'PROGRESSION'
        : b.op === 'CYCLE' ? 'DISTRIBUTE'
        : b.op === 'DISTRIBUTE' ? 'CYCLE' : null;
      if (alt === null) return null;
      const params: Params = alt === 'ACCEL_PROG'
        ? { delta0: num(b.params, 'delta', 1), accel: rng.chance() ? 1 : -1, boundary: 'wrap' }
        : alt === 'PROGRESSION'
          ? { delta: num(b.params, 'delta0', 1), boundary: 'wrap' }
          : b.params;
      return { program: replaceBinding(program, i, { ...b, op: alt, params }), kind: 'operator' };
    }

    case 'axis': {
      // Sólo tiene sentido donde hay más de un eje. Mover una lógica de las filas a
      // las columnas reorganiza la matriz entera sin cambiar su vocabulario.
      if (family.axes.length < 2) return null;
      const other = family.axes.find((a) => a !== b.axis);
      if (other === undefined) return null;
      return { program: replaceBinding(program, i, { ...b, axis: other }), kind: 'axis' };
    }

    case 'drop-rule':
      return {
        program: { ...program, bindings: program.bindings.filter((_, k) => k !== i) },
        kind: 'drop-rule',
      };

    case 'add-rule': {
      // Duplicar una lógica en el otro eje es la forma barata de crear un canal
      // biaxial, que es justo lo que hace difícil una matriz (doc 03.3).
      if (family.axes.length < 2) return null;
      const other = family.axes.find((a) => a !== b.axis);
      if (other === undefined) return null;
      if (program.bindings.some((x) => x.axis === other && x.channel === b.channel)) return null;
      return {
        program: { ...program, bindings: [...program.bindings, { ...b, axis: other }] },
        kind: 'add-rule',
      };
    }

    default:
      return null;
  }
}

/** Mutaciones de un programa TERNARIO: la relación, o los datos de entrada. */
function mutateTernary(program: RuleProgram, rng: Rng, family: Family): Mutation | null {
  const t = program.ternary;
  if (t === undefined) return null;

  if (rng.chance(1, 2)) {
    // Otra relación de la misma clase: un XOR donde había una intersección.
    const kind = getTernary(t.op).kind;
    const alts = ternaryOperators().filter((o) => o.kind === kind && o.id !== t.op);
    if (alts.length === 0) return null;
    return {
      program: { ...program, ternary: { ...t, op: rng.pick(alts).id } },
      kind: 'ternary-op',
    };
  }

  // Volver a sortear UNA celda libre: el resto del ejercicio se mantiene, así que
  // el candidato es reconociblemente pariente del original.
  const plan = family.ternaryPlan?.(rng, 5);
  if (plan === undefined || plan === null) return null;
  const cell = plan.freeCell(rng);
  if (cell === null) return null;

  const k = rng.int(t.freeCells.length);
  const cells: Scene[] = t.freeCells.map((c, idx) => (idx === k ? cell : c));
  // Las celdas de un mismo ejercicio comparten disposición; si el plan ha elegido
  // otra, el candidato sería incoherente.
  if (JSON.stringify(cells[0]?.layout) !== JSON.stringify(cell.layout)) return null;

  return { program: { ...program, ternary: { ...t, freeCells: cells } }, kind: 'ternary-cell' };
}

/**
 * Mutaciones de un programa de INSTRUCCIÓN: la orden, su efecto o la secuencia.
 *
 * Sin esto, un ejemplar de marcador entraba en el archivo y se quedaba estéril:
 * `mutateSerial` mira `bindings`, que en estos programas está vacío, y devolvía
 * `null` siempre. El presupuesto que la iluminación gastaba en sus descendientes se
 * perdía entero y el tramo alto del mapa se quedaba sin explorar — se vio en I52,
 * que pasó de entregar 40 tipos distintos a 26 en cuanto aparecieron marcadores.
 */
function mutateMarker(program: RuleProgram, rng: Rng): Mutation | null {
  const m = program.marker;
  if (m === undefined) return null;

  switch (rng.pick(['marker-step', 'marker-signals', 'marker-target'] as const)) {
    case 'marker-step': {
      // El paso más pequeño: la misma indirección, otro efecto. Dos órdenes no
      // pueden acabar haciendo lo mismo, o deja de haber indirección que descubrir.
      const k = rng.int(m.steps.length);
      const cur = m.steps[k] as number;
      const next = cur + rng.pick([1, -1, 2, -2]);
      if (next === 0 || m.steps.some((s, j) => j !== k && s === next)) return null;
      const steps = m.steps.map((s, j) => (j === k ? next : s));
      return { program: { ...program, marker: { ...m, steps } }, kind: 'marker-step' };
    }

    case 'marker-signals': {
      // Otra secuencia de órdenes con las mismas reglas: pariente reconocible, y
      // suele caer en otra celda del mapa porque el recorrido cambia entero.
      const i = rng.int(m.signals.length);
      const alt = rng.int(m.states.length);
      if (alt === m.signals[i]) return null;
      const signals = m.signals.map((s, j) => (j === i ? alt : s));
      // Todas las órdenes tienen que seguir apareciendo entre las que gobiernan.
      if (new Set(signals.slice(0, signals.length - 1)).size !== m.states.length) return null;
      return { program: { ...program, marker: { ...m, signals } }, kind: 'marker-signals' };
    }

    case 'marker-target': {
      // Salto grande: la misma orden mandando sobre otro atributo. Muchas veces se
      // rechazará por desbordar el retículo, y está bien: filtrar aquí duplicaría
      // las puertas.
      const alt = (['tone', 'fill', 'size', 'rot'] as const)
        .filter((c) => c !== m.target && c !== m.signal);
      if (alt.length === 0) return null;
      return {
        program: { ...program, marker: { ...m, target: rng.pick(alt) } },
        kind: 'marker-target',
      };
    }

    default:
      return null;
  }
}

/**
 * Mutaciones de un programa de INVARIANTE (el intruso).
 *
 * Las dos respetan la condición que hace válido el ítem —el rasgo criterial se
 * reparte 4-1 y todo lo demás 5-0 o 3-2— porque si la rompieran producirían
 * candidatos que la puerta G5 rechaza siempre, y mutar dejaría de servir.
 *
 * Lo que NO existía y colgaba la aplicación: sin estas dos, `mutate` devolvía
 * `null` para todo programa de esta familia, y como una mutación inaplicable no
 * cuesta evaluación, el bucle de iluminación no terminaba nunca.
 */
function mutateInvariant(program: RuleProgram, rng: Rng): Mutation | null {
  const inv = program.invariant;
  if (inv === undefined || inv.cells.length < 3) return null;

  /** Canal que el criterio LEE. Mutarlo rompería el ejercicio. */
  const criterial: Record<string, ItemChannel | 'count'> = {
    tono: 'tone', tamaño: 'size', relleno: 'fill', lados: 'sides', glifo: 'glyph',
    n_elementos: 'count', paridad: 'count',
  };
  const vedado = criterial[inv.feature];

  if (rng.chance(1, 2)) {
    // Otro reparto 3-2 del RUIDO. Cambia cuántas dimensiones hay que descartar
    // para llegar al criterio, que es lo que mide el coste residual y por tanto
    // lo que mueve el ejercicio de casilla en el mapa de dificultad.
    const libres = (['tone', 'size', 'fill'] as const).filter((c) => c !== vedado);
    if (libres.length === 0) return null;
    const ch = rng.pick(libres);
    const size = channelSize(ch, inv.cells[0]?.layout ?? { kind: 'ring', n: 8 });
    const a = rng.int(size);
    const b = (a + 1 + rng.int(Math.max(1, size - 1))) % size;
    if (a === b) return null;

    const lados = rng.shuffle(inv.cells.map((_, i) => (i < 3 ? 0 : 1)));
    const cells = inv.cells.map((c, i) => ({
      ...c,
      items: c.items.map((it) => setChannel(it, ch, (lados[i] as number) === 0 ? a : b)),
    }));
    return { program: { ...program, invariant: { ...inv, cells } }, kind: 'invariant-noise' };
  }

  // Alejar o acercar al intruso: mismo criterio, otra distancia. Sólo vale en los
  // rasgos que son el valor de un canal; en los derivados —la paridad, el número
  // de figuras— «otro valor» significa cambiar el conjunto y no es local.
  if (vedado === undefined || vedado === 'count' || vedado === 'glyph') return null;
  const odd = inv.cells[inv.oddIndex];
  const conforme = inv.cells[(inv.oddIndex + 1) % inv.cells.length];
  if (odd === undefined || conforme === undefined) return null;

  const size = channelSize(vedado, odd.layout);
  const suyo = getChannel(odd.items[0] as never, vedado);
  const ajeno = getChannel(conforme.items[0] as never, vedado);
  if (suyo === null || ajeno === null) return null;

  const next = (suyo + rng.pick([1, -1, 2, -2]) + size * 2) % size;
  // Si aterriza en el valor de los conformes deja de haber intruso.
  if (next === ajeno) return null;

  const cells = inv.cells.map((c, i) => (i !== inv.oddIndex ? c : {
    ...c,
    items: c.items.map((it) => setChannel(it, vedado, next)),
  }));
  return { program: { ...program, invariant: { ...inv, cells } }, kind: 'invariant-odd' };
}

/** Un vecino del programa, o `null` si la mutación sorteada no era aplicable. */
export function mutate(program: RuleProgram, rng: Rng, family: Family): Mutation | null {
  if (program.ternary !== undefined) return mutateTernary(program, rng, family);
  if (program.marker !== undefined) return mutateMarker(program, rng);
  if (program.invariant !== undefined) return mutateInvariant(program, rng);
  return mutateSerial(program, rng, family);
}
