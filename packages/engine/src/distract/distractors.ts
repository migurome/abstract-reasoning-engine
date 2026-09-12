/**
 * Generación de distractores (doc 07).
 *
 * Principio: un distractor NO es "una figura distinta de la solución", es el
 * resultado de EJECUTAR CORRECTAMENTE UN PROGRAMA EQUIVOCADO. De ahí salen de
 * golpe todas las propiedades que se quieren: plausibilidad, etiqueta de error
 * exacta, valor diagnóstico y falsedad demostrable.
 *
 * Con varios ejes, cada lógica se aplica desde SU predecesor: en una matriz, la
 * regla de fila parte de la casilla de la izquierda y la de columna de la de
 * arriba. Es lo que hace un humano, y es lo que hace que el distractor represente
 * un error real y no un artefacto del generador.
 */

import { canonicalKey } from '../core/canonical.js';
import { COUNT_SIZE, channelSize, getChannel, isCyclicChannel, isItemChannel, sceneCount, setChannel, type ItemChannel } from '../core/channels.js';
import { sceneDistance } from '../core/matching.js';
import type { Rng } from '../core/rng.js';
import { sceneFromSlots, slotCount, type Item, type Scene } from '../core/scene.js';
import { getOperator } from '../rules/registry.js';
import { resolveSelector, type Binding, type ErrorLabel } from '../rules/types.js';
import type { RuleProgram } from '../rules/types.js';
import { laneToUnknown, type Family } from '../families/types.js';
import { getTernary, slotsOf, ternaryOperators } from '../rules/ternary.js';
import { isMarker, signalOf, subjectsOf } from '../rules/marker.js';
import { applyBoundary } from '../core/lattices.js';
import { neighbourFor, predecessorFor } from '../quality/elimination.js';

export interface Candidate {
  readonly scene: Scene;
  readonly label: ErrorLabel;
  /** Índice del binding mal aplicado; -1 si la mutación no es de regla. */
  readonly bindingIndex: number;
  readonly plausibility: number;
  readonly distance: number;
}

/** Plausibilidad relativa de cada tipo de error (doc 07.2). */
const PLAUSIBILITY: Record<ErrorLabel, number> = {
  RULE_OMITTED: 5, RULE_INVERTED: 5, PHASE_OFF_BY_ONE: 5, ACCEL_AS_LINEAR: 5,
  RULE_MAGNITUDE: 4, LAST_CELL_REPEATED: 4, WRONG_SELECTOR: 4, WRONG_AXIS: 4,
  CHANNEL_SWAPPED: 3, CELL_COPIED: 3, LOCAL_PERTURBATION: 1,
  // Aplicar la relación conjuntista equivocada es EL error de estos ítems: quien
  // ve dos celdas y una tercera con menos elementos prueba la intersección antes
  // que el XOR. Invertir el orden de los operandos sólo engaña en la diferencia,
  // que es la única no conmutativa, y por eso vale menos.
  SET_WRONG_OP: 5, SET_OPERANDS_SWAPPED: 3,
};

/**
 * Aplica un binding de forma CIEGA: toma los valores de su celda de origen y le
 * aplica la regla tal cual, sin exigir que el pasado la cumpla. Es exactamente lo
 * que hace quien ha leído mal la lógica.
 *
 * `base` aporta la estructura de la escena resultante; `source` aporta los valores
 * de partida del canal. En una serie ambas coinciden; en una matriz difieren cuando
 * la lógica es de columna.
 */
function stepBinding(base: Scene, source: Scene, binding: Binding, index: number): Scene | null {
  const op = getOperator(binding.op);

  if (binding.channel === 'count') {
    const target = op.step(sceneCount(source), index, binding.params, COUNT_SIZE);
    if (target === null) return null;
    const delta = target - sceneCount(base);
    if (delta === 0) return base;
    const r = op.applyStruct?.({ layout: base.layout, history: [base] }, {
      ...binding, params: { ...binding.params, delta },
    });
    return r !== undefined && r.ok ? r.value : null;
  }

  if (!isItemChannel(binding.channel)) return null;
  const ch: ItemChannel = binding.channel;
  const size = channelSize(ch, base.layout);
  const selected = new Set(resolveSelector(base, binding.selector));

  const items: Item[] = [];
  for (let i = 0; i < base.items.length; i++) {
    const item = base.items[i] as Item;
    if (!selected.has(i)) { items.push(item); continue; }

    // El valor de partida sale de la celda de origen de ESTA lógica.
    const srcItem = source.items[i] ?? item;
    const current = getChannel(srcItem, ch);
    if (current === null) { items.push(item); continue; }

    const next = op.step(current, index, binding.params, size);
    if (next === null) return null;
    items.push(setChannel(item, ch, next));
  }
  // Dos elementos en el mismo hueco se taparían: la escena deja de ser legible.
  if (new Set(items.map((i) => i.slot)).size !== items.length) return null;
  return { ...base, items };
}

/**
 * Aplica el programa completo de forma ciega, opcionalmente sustituyendo u omitiendo
 * un binding (mutaciones M1-M4, M9).
 */
function applyProgramBlind(
  cells: readonly Scene[], family: Family, program: RuleProgram, base: Scene,
  override?: { at: number; binding: Binding | null },
  side: 'before' | 'after' = 'before',
): Scene | null {
  let current = base;

  for (const phase of ['attr', 'struct'] as const) {
    for (let i = 0; i < program.bindings.length; i++) {
      let b = program.bindings[i] as Binding;
      if (override !== undefined && override.at === i) {
        if (override.binding === null) continue;   // omitida
        b = override.binding;
      }
      if (getOperator(b.op).kind !== phase) continue;

      const pred = neighbourFor(cells, family, b, side);
      if (pred === null) return null;

      const next = stepBinding(current, pred.source, b, pred.index);
      if (next === null) return null;
      current = next;
    }
  }
  return current;
}

/** Todos los candidatos a distractor derivados del programa. */
/**
 * Distractores de un ítem CONJUNTISTA (doc 07.2, mutaciones M12-M14).
 *
 * Las mutaciones seriales no sirven aquí: no hay parámetros que perturbar ni
 * regla que omitir. Los errores reales de estos ítems son otros tres, y los tres
 * salen de aplicar una lectura equivocada a los MISMOS dos operandos, que es lo
 * que hace que el distractor sea indistinguible sin entender la relación:
 *
 *  M12 · **Operador equivocado.** El error dominante. Quien ve una tercera casilla
 *        con menos elementos prueba la intersección antes que el XOR.
 *  M13 · **Operandos invertidos.** Sólo produce algo distinto en la diferencia,
 *        la única relación no conmutativa — y ahí engaña mucho.
 *  M14 · **Copia de un operando.** «La tercera se parece a la primera» es la
 *        lectura perezosa por excelencia.
 *
 * Se completa con una perturbación local (una posición de más o de menos sobre la
 * clave), que es el error de conteo, no de lógica.
 */
function setCandidates(
  cells: readonly Scene[], family: Family, program: RuleProgram, key: Scene, rng: Rng,
  push: (scene: Scene | null, label: ErrorLabel, bindingIndex: number) => void,
): void {
  const t = program.ternary;
  if (t === undefined) return;

  const found = laneToUnknown(family, t.axis);
  if (found === null || found.lane.length !== 3 || found.at !== 2) return;
  const a = cells[found.lane[0] as number];
  const b = cells[found.lane[1] as number];
  if (a === undefined || b === undefined) return;

  // M12 · las otras relaciones DEL MISMO TIPO sobre los mismos operandos. Un ítem
  // de conteo se equivoca sumando o restando, no intersecando posiciones.
  const intended = getTernary(t.op);
  for (const other of ternaryOperators()) {
    if (other.id === t.op || other.kind !== intended.kind) continue;
    // En los dos órdenes: una relación no conmutativa como la resta no es
    // representable en uno de ellos («1 menos 3» no da figura), y entonces el
    // ejercicio se quedaba sin ningún distractor de operación equivocada. Quien se
    // confunde de operación resta en la dirección que le sale.
    push(other.derive(a, b), 'SET_WRONG_OP', -1);
    push(other.derive(b, a), 'SET_WRONG_OP', -1);
  }

  // M13 · la relación correcta con los operandos al revés. Sólo cambia algo en las
  // no conmutativas —diferencia y resta— y ahí engaña mucho.
  push(intended.derive(b, a), 'SET_OPERANDS_SWAPPED', -1);


  // M14 · copiar un operando.
  push(a, 'CELL_COPIED', -1);
  push(b, 'CELL_COPIED', -1);

  // M15 · la relación CORRECTA aplicada a la fila equivocada. Es el error de quien
  // ha entendido la lógica y se ha despistado de línea, y produce un conjunto de
  // tamaño parecido al de la clave, que es justo lo que hace falta aquí.
  for (const other of family.lanes(t.axis)) {
    if (other[2] === family.unknownIndex) continue;
    const oa = cells[other[0] as number];
    const ob = cells[other[1] as number];
    if (oa === undefined || ob === undefined) continue;
    push(intended.derive(oa, ob), 'WRONG_SELECTOR', -1);
  }

  // M16 · la relación aplicada a la COLUMNA que desemboca en la incógnita, en vez
  // de a su fila. Es la confusión de quien ha entendido la lógica y se ha
  // despistado de dirección, y aporta una etiqueta de error que ninguna otra
  // mutación cubre: en las familias aritméticas sólo hay cuatro etiquetas
  // disponibles y se exigen cuatro distintas, así que sin ésta no había margen.
  {
    const cols = family.cellCount === 9 ? [2, 5] : [];
    const ca = cells[cols[0] ?? -1];
    const cb = cells[cols[1] ?? -1];
    if (ca !== undefined && cb !== undefined) {
      push(intended.derive(ca, cb), 'WRONG_AXIS', -1);
      push(intended.derive(cb, ca), 'WRONG_AXIS', -1);
    }
  }

  // Perturbaciones locales. Las de INTERCAMBIO (una posición por otra) conservan el
  // cardinal, y eso no es un detalle estético: si la clave es la única opción con
  // cuatro elementos, se acierta CONTANDO. En un ítem conjuntista el cardinal es la
  // pista superficial evidente —lo detectan a la vez «nº de elementos», «slots
  // ocupados» y «tinta total»— y sin candidatos que lo conserven no existe ninguna
  // selección que pase el test de singleton: era el 50 % de los rechazos.
  const occupied = slotsOf(key);
  const nSlots = slotCount(key.layout);
  const freeSlots = Array.from({ length: nSlots }, (_, i) => i).filter((i) => !occupied.has(i));
  const usedSlots = [...occupied];

  // Los INTERCAMBIOS conservan el cardinal y sólo valen en una lógica de posiciones.
  //
  // En una lógica de conteo serían un distractor que el enunciado no descarta: si la
  // regla dice «tantos elementos como las dos primeras juntas», una opción con ese
  // número de elementos colocados de otra forma LA CUMPLE. El motor la distinguiría
  // por su clave canónica y la daría por incorrecta, pero la explicación que lee el
  // usuario diría lo contrario. Un distractor tiene que ser falso por la lógica
  // ENUNCIADA, no por un detalle que la explicación no menciona.
  if (intended.kind === 'set') {
    for (const out of rng.shuffle(usedSlots)) {
      for (const inn of rng.shuffle(freeSlots)) {
        const swapped = new Set(occupied);
        swapped.delete(out);
        swapped.add(inn);
        push(sceneFromSlots(key, swapped, `ds${out}-${inn}`), 'LOCAL_PERTURBATION', -1);
      }
    }
  }

  // Contar uno de más o uno de menos: el error de conteo, no de lógica. En una
  // familia aritmética se reconstruye rellenando por orden, que es la convención
  // con la que se dibuja todo el tablero; dejar un hueco sería otra figura.
  const nudge = (size: number): void => {
    if (size < 1 || size > nSlots) return;
    const slots = intended.kind === 'count'
      ? new Set(Array.from({ length: size }, (_, i) => i))
      : nudgedSlots(occupied, freeSlots, usedSlots, size, rng);
    if (slots === null) return;
    push(sceneFromSlots(key, slots, `dn${size}`), 'LOCAL_PERTURBATION', -1);
  };
  nudge(occupied.size + 1);
  nudge(occupied.size - 1);
}

/** Añade o quita una posición al azar conservando el resto. */
function nudgedSlots(
  occupied: ReadonlySet<number>, freeSlots: readonly number[], usedSlots: readonly number[],
  size: number, rng: Rng,
): Set<number> | null {
  const out = new Set(occupied);
  if (size > occupied.size) {
    if (freeSlots.length === 0) return null;
    out.add(rng.pick(freeSlots));
  } else {
    if (usedSlots.length <= 1) return null;
    out.delete(rng.pick(usedSlots));
  }
  return out;
}

/**
 * Distractores de un ítem de INSTRUCCIÓN (O16, doc 07.2, mutaciones M18-M21).
 *
 * Todos se construyen DESPLAZANDO el canal que la orden gobierna a partir de la
 * clave, y eso no es un atajo de implementación sino la forma correcta: la clave
 * vale `v + paso_correcto`, así que quien aplica `paso_equivocado` obtiene
 * exactamente `clave + (equivocado − correcto)`. Construirlo así garantiza además
 * lo que más importa aquí: **todas las opciones llevan el mismo marcador**.
 *
 * Si el marcador cambiara entre opciones sería una pista superficial devastadora —
 * bastaría buscar la que lleva el símbolo «correcto» sin entender la orden—, y
 * además sería incoherente: el marcador es ENUNCIADO, no respuesta.
 *
 *  M18 · **La orden contraria.** El error dominante: se ve que hay una instrucción,
 *        se lee al revés. Es el equivalente de invertir el sentido de una regla.
 *  M19 · **Obedecer al marcador de la casilla que falta**, en vez de al de la
 *        anterior. Es el error de quien entiende la indirección pero la aplica un
 *        paso tarde, y sólo existe porque hay un símbolo en cada casilla.
 *  M20 · **La orden correcta con la magnitud equivocada.**
 *  M21 · **Desobedecer**: dejar la figura como estaba, o copiar otra casilla.
 */
function markerCandidates(
  cells: readonly Scene[], family: Family, program: RuleProgram, key: Scene, rng: Rng,
  push: (scene: Scene | null, label: ErrorLabel, bindingIndex: number) => void,
): void {
  const m = program.marker;
  if (m === undefined) return;

  const found = laneToUnknown(family, m.axis);
  if (found === null || found.at < 1) return;
  const from = cells[found.lane[found.at - 1] as number];
  if (from === undefined) return;

  const layout = key.layout;
  const size = channelSize(m.target, layout);
  const cyclic = isCyclicChannel(m.target);

  const estado = signalOf(from, m);
  if (estado === null) return;
  const k = m.states.indexOf(estado);
  const correcto = m.steps[k];
  if (correcto === undefined) return;

  /** La clave con el canal gobernado desplazado: el marcador se queda intacto. */
  const desplazada = (delta: number): Scene | null => {
    if (delta === 0) return null;
    const items: Item[] = [];
    for (const it of key.items) {
      if (isMarker(it, m)) { items.push(it); continue; }
      const cur = getChannel(it, m.target);
      if (cur === null) return null;
      const next = applyBoundary(cur + delta, size, cyclic ? 'wrap' : 'fail');
      if (next === null) return null;
      items.push(setChannel(it, m.target, next));
    }
    return { ...key, items };
  };

  // M18 · la orden contraria.
  for (let j = 0; j < m.steps.length; j++) {
    if (j === k) continue;
    push(desplazada((m.steps[j] as number) - correcto), 'RULE_INVERTED', -1);
  }

  // M19 · obedecer al marcador de la casilla que falta, no al de la anterior.
  const suyo = m.steps[m.signals[found.at] ?? -1];
  if (suyo !== undefined) push(desplazada(suyo - correcto), 'PHASE_OFF_BY_ONE', -1);

  // M20 · la dirección buena, la cantidad mala.
  const signo = Math.sign(correcto) === 0 ? 1 : Math.sign(correcto);
  push(desplazada(signo), 'RULE_MAGNITUDE', -1);
  push(desplazada(-signo), 'RULE_MAGNITUDE', -1);
  push(desplazada(correcto), 'RULE_MAGNITUDE', -1);       // el doble del paso

  // M21 · desobedecer: la figura se queda como estaba.
  push(desplazada(-correcto), 'LAST_CELL_REPEATED', -1);

  // M22 · obedecer al canal equivocado.
  //
  // Se deja el canal gobernado como estaba y se mueve OTRO la misma cantidad: es
  // quien ha entendido que el símbolo manda pero no sobre qué. Aporta la cuarta
  // etiqueta distinta, que es un requisito duro de la selección — sin ella, en un
  // retículo pequeño los desplazamientos disponibles colapsaban entre sí y el
  // rechazo `NOT_ENOUGH_DISTRACTORS` se llevaba más de un tercio de estos ítems.
  const quieta = desplazada(-correcto);
  if (quieta !== null) {
    for (const ch of ['size', 'tone', 'fill', 'rot'] as const) {
      if (ch === m.target || ch === m.signal) continue;
      const otroSize = channelSize(ch, layout);
      const otroCiclico = isCyclicChannel(ch);
      const items: Item[] = [];
      let ok = true;
      for (const it of quieta.items) {
        if (isMarker(it, m)) { items.push(it); continue; }
        const cur = getChannel(it, ch);
        const next = cur === null ? null : applyBoundary(cur + correcto, otroSize, otroCiclico ? 'wrap' : 'fail');
        if (next === null) { ok = false; break; }
        items.push(setChannel(it, ch, next));
      }
      if (ok) push({ ...quieta, items }, 'CHANNEL_SWAPPED', -1);
    }
  }

  // …o toma el valor de otra casilla del tablero.
  const valorClave = getChannel(subjectsOf(key, m)[0] as Item, m.target);
  for (let t = 0; t < cells.length && valorClave !== null; t++) {
    if (t === family.unknownIndex) continue;
    const otra = cells[t];
    const sujeto = otra === undefined ? undefined : subjectsOf(otra, m)[0];
    if (sujeto === undefined) continue;
    const v = getChannel(sujeto, m.target);
    if (v === null) continue;
    push(desplazada(v - valorClave), 'CELL_COPIED', -1);
  }

  // Perturbación local en un canal que la orden NO gobierna: es el error de
  // detalle, no de lógica, y hace falta para que las distancias no se agolpen.
  for (const ch of ['size', 'tone', 'fill'] as const) {
    if (ch === m.target) continue;
    const idx = key.items.findIndex((it) => !isMarker(it, m));
    const item = key.items[idx];
    if (item === undefined) continue;
    const cur = getChannel(item, ch);
    if (cur === null) continue;
    const delta = rng.chance() ? 1 : -1;
    const next = ((cur + delta) % channelSize(ch, layout) + channelSize(ch, layout)) % channelSize(ch, layout);
    push({ ...key, items: key.items.map((it, i) => (i === idx ? setChannel(it, ch, next) : it)) },
      'LOCAL_PERTURBATION', -1);
  }
}

export function generateCandidates(
  cells: readonly Scene[], family: Family, program: RuleProgram, key: Scene, rng: Rng,
): readonly Candidate[] {
  // Base estructural: el predecesor de la incógnita en el primer eje disponible.
  const firstBinding = program.bindings[0];
  const basePred = firstBinding === undefined ? null : predecessorFor(cells, family, firstBinding);

  const keyKey = canonicalKey(key);
  const out: Candidate[] = [];

  const push = (scene: Scene | null, label: ErrorLabel, bindingIndex: number): void => {
    if (scene === null) return;
    if (canonicalKey(scene) === keyKey) return;      // sería doble solución
    out.push({
      scene, label, bindingIndex,
      plausibility: PLAUSIBILITY[label],
      distance: sceneDistance(key, scene),
    });
  };

  if (program.ternary !== undefined) {
    setCandidates(cells, family, program, key, rng, push);
    return dedupe(out);
  }

  if (program.marker !== undefined) {
    markerCandidates(cells, family, program, key, rng, push);
    return dedupe(out);
  }

  if (basePred === null) return [];
  const base = basePred.source;

  // M1 · Omisión: aplicar todas las lógicas menos una.
  if (program.bindings.length > 1) {
    for (let i = 0; i < program.bindings.length; i++) {
      push(applyProgramBlind(cells, family, program, base, { at: i, binding: null }), 'RULE_OMITTED', i);
    }
  }

  // M2-M4, M9 · Mutaciones de parámetros, provistas por cada operador.
  for (let i = 0; i < program.bindings.length; i++) {
    const b = program.bindings[i] as Binding;
    const op = getOperator(b.op);
    const size = b.channel === 'count' ? 16 : channelSize(b.channel as ItemChannel, base.layout);
    for (const p of op.perturb(b.params, rng, size)) {
      push(
        applyProgramBlind(cells, family, program, base, { at: i, binding: { ...b, params: p.params } }),
        p.label, i,
      );
    }
  }

  // M5 · Inercia: repetir la casilla anterior tal cual.
  push(base, 'LAST_CELL_REPEATED', -1);

  // M17 · Leer el carril desde el lado equivocado.
  //
  // Sólo existe con hueco INTERIOR, y es el error propio de esa familia: quien
  // tiene celdas a los dos lados puede tomar la de la derecha y aplicarle la lógica
  // hacia adelante, cuando lo que toca es deshacerla hacia atrás. Produce el valor
  // que iría DESPUÉS del vecino derecho, que es plausible por construcción: cumple
  // la lógica, sólo que una casilla más allá.
  //
  // Sin esto, `missing_middle` hereda exactamente los mismos errores que `series` y
  // la familia no aporta ningún diagnóstico nuevo, que era medio motivo para
  // tenerla. La etiqueta es la que ya existía —«aplica la lógica en la dirección
  // equivocada»— y describe esto literalmente: no hace falta vocabulario nuevo.
  const after = firstBinding === null || firstBinding === undefined
    ? null : neighbourFor(cells, family, firstBinding, 'after');
  if (after !== null) {
    push(applyProgramBlind(cells, family, program, after.source, undefined, 'after'), 'WRONG_AXIS', -1);
  }

  // M10 · Copiar otra casilla del tablero.
  for (let t = 0; t < cells.length; t++) {
    if (t === family.unknownIndex) continue;
    const c = cells[t];
    if (c !== undefined && canonicalKey(c) !== canonicalKey(base)) push(c, 'CELL_COPIED', -1);
  }

  // M11 · Perturbación local de la clave (último recurso, poco plausible).
  for (const ch of ['size', 'tone', 'fill', 'slot'] as const) {
    const size = channelSize(ch, key.layout);
    const idx = rng.int(Math.max(1, key.items.length));
    const item = key.items[idx];
    if (item === undefined) continue;
    const cur = getChannel(item, ch);
    if (cur === null) continue;
    const delta = rng.chance() ? 1 : -1;
    const next = ((cur + delta) % size + size) % size;
    const items = key.items.map((it, i) => (i === idx ? setChannel(it, ch, next) : it));
    if (new Set(items.map((i) => i.slot)).size !== items.length) continue;
    push({ ...key, items }, 'LOCAL_PERTURBATION', -1);
  }

  return dedupe(out);
}

/** Deduplica por clave canónica, conservando el candidato más plausible. */
function dedupe(out: readonly Candidate[]): readonly Candidate[] {
  const byKey = new Map<string, Candidate>();
  for (const c of out) {
    const k = canonicalKey(c.scene);
    const prev = byKey.get(k);
    if (prev === undefined || c.plausibility > prev.plausibility) byKey.set(k, c);
  }
  return [...byKey.values()];
}
