/**
 * Diagnóstico del CATÁLOGO DE REGLAS a partir de las celdas vacías (doc 10.3).
 *
 * Es la promesa que el doc 10 dejó escrita y que ningún código cumplía:
 *
 *   > cuando una celda del archivo queda vacía —por ejemplo, «dificultad 9 con
 *   > complejidad visual baja»— eso ES INFORMACIÓN: indica que esa combinación no
 *   > es alcanzable con el conjunto de operadores actual, y señala con precisión
 *   > qué operador nuevo hace falta.
 *
 * ── LO PRIMERO QUE HAY QUE ARREGLAR, Y NO ES UN DETALLE ─────────────────────
 *
 * **En el mapa que usa el archivo, «celda vacía» no está definido.** Su clave es
 * `dificultad|lógicas|firma`, y la firma es una cadena DESCUBIERTA del programa,
 * no un valor de una lista: no se puede enumerar lo que nunca se ha visto, así que
 * no hay forma de saber qué celdas faltan. Con ese descriptor la única pregunta
 * contestable es «cuántas celdas se han tocado», que es lo que se venía midiendo.
 *
 * El diagnóstico necesita un mapa distinto, con ejes **enumerables a priori**, y
 * ésos son la dificultad (1..10) y la complejidad visual por bandas. Los dos están
 * acotados antes de generar nada, así que la cuadrícula existe antes que los datos
 * y preguntar qué falta significa algo. Es el mismo mapa del ejemplo del doc 10.3.
 *
 * ── LA SEGUNDA TRAMPA: TRES MOTIVOS DISTINTOS PARA ESTAR VACÍA ──────────────
 *
 * Una celda vacía puede serlo porque:
 *
 *   1. el catálogo de reglas no sabe llegar ahí          → ESTO es la información
 *   2. el presupuesto se agotó antes de intentarlo       → no dice nada
 *   3. la CONFIGURACIÓN lo prohíbe, no el catálogo        → no dice nada del catálogo
 *   4. la familia salta por encima de ese nivel           → falta finura, no potencia
 *
 * Confundirlos convierte el diagnóstico en ruido con pinta de hallazgo, y la
 * tentación es fuerte porque los cuatro se ven igual: un hueco. Se separan así:
 *
 *   · (2) se descarta de dos formas, y hacen falta las dos. La primera es la CURVA
 *     DE DESCUBRIMIENTO: si la búsqueda seguía encontrando celdas nuevas cuando se
 *     le acabó el presupuesto, no ha terminado de explorar. La segunda es
 *     **replicar la búsqueda con semillas independientes**, y costó dos intentos
 *     llegar a ella:
 *
 *       - Con una sola pasada, `odd_one_out` se declaraba saturado a las 700
 *         evaluaciones —última celda nueva en la 300— y el informe afirmaba SIETE
 *         celdas inalcanzables. A 2.500 seguía descubriendo hasta la 842 y
 *         quedaban tres: la curva se aplana un rato y luego sigue.
 *       - Con dos pasadas de presupuesto CRECIENTE tampoco: una decía que la banda
 *         de complejidad baja llegaba a dificultad 4 y otra, con otra semilla, que
 *         llegaba a 8. Lo que domina no es el presupuesto sino **la semilla**, que
 *         es exactamente lo que ya había enseñado I52 con el recuento de celdas.
 *
 *     Así que se replica con semillas distintas y una celda sólo se declara
 *     inalcanzable si sigue vacía **en todas**. Y el techo de cada banda se estima
 *     sobre la UNIÓN de las pasadas: quedarse con una sola tira evidencia que ya
 *     está pagada.
 *   · (3) apareció al medir y no estaba previsto. La banda de complejidad ALTA
 *     necesita cinco figuras por casilla y `GenConfig.maxItems` vale 4, así que
 *     estaba vacía en seis de las ocho familias por un tope de configuración que
 *     no tiene nada que ver con los operadores. Habría sido facilísimo leerlo como
 *     «falta un operador que recargue la casilla» y no es eso: se dice aparte.
 *   · (4) se distingue por estar por DEBAJO del techo de la familia. Un hueco
 *     interior no pide un operador más caro: subir el coste mueve el hueco, no lo
 *     rellena. Pide palancas con más pasos.
 *   · Lo que queda —hueco por encima del techo, con el archivo saturado y la
 *     configuración permitiéndolo— es (1), y el informe acompaña la afirmación de
 *     la cuenta: cuánto coste haría falta, invirtiendo la fórmula del doc 08.4, y
 *     cuánto ofrece el operador más caro que existe.
 */

import { DIFFICULTY_WEIGHTS } from '../quality/score.js';
import type { FamilyId } from '../families/types.js';
import { allOperators } from '../rules/registry.js';
import { ternaryOperators } from '../rules/ternary.js';
import { MARKER_COST, MARKER_STATE_COST } from '../rules/marker.js';
import type { Exercise } from './generator.js';
import { archiveExercises, describe as descriptorOf, type IlluminationResult } from './illuminate.js';

/**
 * Bandas de complejidad visual, en la unidad que la métrica mide: ELEMENTOS.
 *
 * Tres y no diez porque lo que el diagnóstico necesita es la distinción del
 * ejemplo del doc 10.3 —difícil CON poca figura frente a difícil A BASE de
 * figura— y para eso sobra resolución.
 *
 * Dónde van los cortes no es cosmético y la primera versión los puso mal. Miré la
 * fórmula (`0,6 · min(2, vc/6)`, que satura en 12) y corté en 6 y 12, con lo que
 * el 90 % de los ítems caía en «baja» y la banda «alta» se quedaba vacía en las
 * ocho familias: el eje no separaba nada y el diagnóstico no podía decir nada
 * sobre él. Medido, la complejidad visual real de este motor va de 2,3 a 8,3.
 *
 * Los cortes están ahora en la unidad de la métrica. `visualComplexity` vale
 * `elementos + 0,5·glifos + 0,5·tonos + 0,3·tamaños + 0,8·solapes`, así que con
 * apariencia uniforme sale `elementos + 1,3`:
 *
 *   baja   vc < 4     una o dos figuras
 *   media  vc < 6     tres o cuatro
 *   alta   vc >= 6    cinco o más
 *
 * Que sea absoluto y no un reparto por cuantiles es deliberado: un corte definido
 * sobre la distribución observada se mueve cuando la distribución se mueve, y
 * entonces el eje del mapa cambia de significado sin que nadie lo note. Es la
 * misma razón por la que las mediciones se vuelven a tomar en vez de heredarse.
 */
export type VisualBand = 'baja' | 'media' | 'alta';

export const VISUAL_BANDS: readonly VisualBand[] = ['baja', 'media', 'alta'];

export function visualBand(vc: number): VisualBand {
  return vc < 4 ? 'baja' : vc < 6 ? 'media' : 'alta';
}

export interface CoverageCell {
  readonly difficulty: number;
  readonly visual: VisualBand;
  readonly count: number;
  /** Evaluación en la que se ocupó por primera vez. `null` si está vacía. */
  readonly firstSeenAt: number | null;
}

/**
 * Un hueco con veredicto. Tres, y cada uno pide una cosa distinta:
 *
 *   · `inalcanzable`    por encima del techo de la familia: falta un operador MÁS CARO
 *   · `hueco interior`  por debajo del techo, saltado: faltan palancas MÁS FINAS
 *   · `sin explorar`    la búsqueda no había terminado: falta PRESUPUESTO
 *
 * El interior es el que casi se quedó fuera, con un comentario que prometía
 * tratarlo y no lo trataba. Y dice algo que ninguno de los otros dos dice: que la
 * familia salta por encima de un nivel. Pasa en `odd_one_out` y en `countgrid`, y
 * el arreglo no es un operador caro sino una palanca con más pasos — subir el
 * coste no rellena un hueco del medio, lo mueve.
 */
export interface CatalogueGap {
  readonly difficulty: number;
  readonly visual: VisualBand;
  readonly verdict: 'inalcanzable' | 'hueco interior' | 'sin explorar';
  /** Dificultad máxima que la familia SÍ alcanza en esa banda. */
  readonly reachedMax: number;
  /** Coste activo máximo observado en esa banda. */
  readonly activeObserved: number;
  /** Coste activo que haría falta, invirtiendo la fórmula del doc 08.4. */
  readonly activeNeeded: number;
  /** El operador más caro que el catálogo ofrece hoy. */
  readonly activeAvailable: number;
  readonly text: string;
}

export interface CoverageReport {
  readonly family: FamilyId;
  readonly cells: readonly CoverageCell[];
  /** Celdas de la cuadrícula que sí se han alcanzado, de las 30 posibles. */
  readonly reached: number;
  readonly total: number;
  /**
   * ¿Ha dejado la búsqueda de encontrar celdas nuevas?
   *
   * Sin esto, ningún hueco se puede interpretar: una búsqueda que seguía
   * descubriendo cuando se le acabó el presupuesto no ha dicho todavía que algo
   * sea inalcanzable, sólo que no llegó.
   */
  readonly saturated: boolean;
  /** En qué evaluación se descubrió la última celda nueva. */
  readonly lastDiscoveryAt: number;
  readonly evaluated: number;
  /** Presupuestos de las pasadas comparadas, de menor a mayor. */
  readonly budgets: readonly number[];
  /**
   * ¿Hay más de una pasada? Sin eso, ningún hueco puede declararse inalcanzable.
   */
  readonly confirmed: boolean;
  readonly gaps: readonly CatalogueGap[];
  /**
   * Bandas que la familia no visita NUNCA, con el motivo cuando se conoce.
   *
   * Van aparte de los huecos a propósito: una banda entera vacía casi nunca habla
   * del catálogo de reglas. O la familia no dibuja casillas así —`setgrid` no baja
   * de cuatro figuras y nunca será de complejidad baja— o lo impide la
   * configuración. Meterlas entre los huecos habría inflado el informe con seis
   * «faltan operadores» que no eran verdad.
   */
  readonly notes: readonly string[];
}

/** Figuras por casilla que hacen falta para caer en cada banda (ver `visualBand`). */
export function itemsForBand(v: VisualBand): number {
  return v === 'baja' ? 1 : v === 'media' ? 3 : 5;
}

/**
 * Coste activo más alto que el catálogo actual puede poner en una sola lógica.
 *
 * Es el techo del término que más pesa en la dificultad, y por tanto el límite de
 * lo que se puede alcanzar sin apilar reglas —que es justamente lo que sube la
 * complejidad visual—. Se calcula del registro y no a mano: añadir un operador
 * mueve este número solo, que es la mitad del sentido de este módulo.
 */
export function catalogueCeiling(): number {
  // Los operadores seriales cobran según sus parámetros; se toma su coste con la
  // parametrización más cara que el muestreador puede emitir (ciclos de tres
  // valores, desplazamientos grandes).
  const serial = Math.max(...allOperators().map((op) => op.cost({ delta: 4, values: [0, 1, 2] })));
  const ternary = Math.max(...ternaryOperators().map((op) => op.cost));
  const marker = MARKER_COST + 2 * MARKER_STATE_COST;   // tres órdenes
  return Math.max(serial, ternary, marker);
}

/**
 * Fracción final del presupuesto en la que no debe aparecer ninguna celda nueva
 * para dar el archivo por saturado.
 *
 * Un tercio es conservador a propósito: declarar saturación antes de tiempo
 * convierte «no he buscado bastante» en «el catálogo no llega», que es exactamente
 * la confusión que este módulo existe para evitar. Equivocarse hacia el otro lado
 * sólo cuesta decir «sin explorar» de algo que sí era inalcanzable, y eso se
 * arregla subiendo el presupuesto.
 */
const SATURATION_TAIL = 1 / 3;

/**
 * Ítems mínimos en una banda para pronunciarse sobre ella.
 *
 * Es un suelo de validez, no una reserva de prudencia: el techo de una banda se
 * estima como el máximo observado, y un máximo sobre tres observaciones no dice
 * dónde está el techo, dice dónde cayeron tres muestras. Con la banda `alta` de
 * las familias seriales —que la tocan tres veces en 2.500 evaluaciones— el
 * informe afirmaba techos y saltos que eran ruido de muestreo.
 *
 * Es el mismo razonamiento que `minResponses` en la vigilancia de ítems: por
 * debajo del suelo el estadístico deja de significar lo que dice, y callar es la
 * respuesta correcta.
 */
const MIN_BAND_SAMPLE = 8;

export interface CoverageOptions {
  /** Dificultades de la cuadrícula. Por defecto, la escala entera. */
  readonly difficulties?: readonly number[];
  /**
   * Tope de figuras por casilla con el que se generó (`GenConfig.maxItems`).
   *
   * Hace falta para no acusar al catálogo de algo que impide la configuración.
   */
  readonly maxItems?: number;
}

/**
 * Diagnóstico a partir de UNA O VARIAS pasadas de iluminación.
 *
 * Con una sola se puede dibujar el mapa y decir qué se ha alcanzado, pero no se
 * puede afirmar que algo sea inalcanzable: para eso hacen falta al menos dos
 * pasadas con presupuestos distintos, y el informe lo dice cuando no las tiene.
 */
export function coverageOf(
  results: readonly IlluminationResult[] | IlluminationResult,
  family: FamilyId, opts: CoverageOptions = {},
): CoverageReport {
  const runs = Array.isArray(results) ? results : [results];
  const difficulties = opts.difficulties ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  // El mapa y los techos salen de la UNIÓN de las pasadas: lo que una encontró y
  // otra no, el catálogo lo sabe hacer. La saturación, en cambio, es una
  // propiedad de cada búsqueda, y se toma de la más larga.
  const result = runs.reduce((a, b) => (b.stats.evaluated > a.stats.evaluated ? b : a));
  const porPasada = runs.map((r) => archiveExercises(r));
  const items = porPasada.flat();

  // ── Rellenar la cuadrícula ────────────────────────────────────────────────
  const counts = new Map<string, number>();
  const first = new Map<string, number>();
  const key = (d: number, v: VisualBand): string => `${d}|${v}`;

  for (const e of items) {
    const k = key(e.quality.difficulty, visualBand(e.quality.visualComplexity));
    counts.set(k, (counts.get(k) ?? 0) + 1);
    // Cuándo se vio por primera vez algo de esta banda. Sólo tiene sentido para la
    // pasada de la que viene el `firstSeen`, así que al unir varias queda
    // indefinido para los ítems de las demás — y así se deja, en vez de mezclar
    // índices de búsquedas distintas como si fueran la misma.
    const cuando = result.stats.firstSeen.get(cellKeyOf(e));
    if (cuando !== undefined) first.set(k, Math.min(first.get(k) ?? Infinity, cuando));
  }

  const cells: CoverageCell[] = [];
  for (const d of difficulties) {
    for (const v of VISUAL_BANDS) {
      const k = key(d, v);
      const n = counts.get(k) ?? 0;
      cells.push({
        difficulty: d, visual: v, count: n,
        firstSeenAt: n === 0 ? null : (first.get(k) ?? null),
      });
    }
  }

  // ── ¿Se ha saturado la búsqueda? ──────────────────────────────────────────
  const descubrimientos = [...result.stats.firstSeen.values()];
  const lastDiscoveryAt = descubrimientos.length === 0 ? 0 : Math.max(...descubrimientos);
  const evaluated = result.stats.evaluated;
  const saturated = evaluated > 0 && lastDiscoveryAt < evaluated * (1 - SATURATION_TAIL);

  // Celdas que TODAS las pasadas dejaron vacías. Con una sola pasada este conjunto
  // es el mismo que las vacías de esa pasada, y entonces no se puede concluir
  // nada: lo dice `confirmed`.
  const confirmed = runs.length > 1;
  const vaciaEnTodas = (d: number, v: VisualBand): boolean => porPasada.every((lote) =>
    !lote.some((e) =>
      e.quality.difficulty === d && visualBand(e.quality.visualComplexity) === v));

  // ── Huecos, con veredicto y con la cuenta de lo que falta ─────────────────
  const ceiling = catalogueCeiling();
  const gaps: CatalogueGap[] = [];

  const notes: string[] = [];
  const maxItems = opts.maxItems;

  for (const v of VISUAL_BANDS) {
    const enBanda = items.filter((e) => visualBand(e.quality.visualComplexity) === v);
    if (enBanda.length > 0 && enBanda.length < MIN_BAND_SAMPLE) {
      notes.push(`banda ${v}: sólo ${enBanda.length} ${enBanda.length === 1 ? 'ítem' : 'ítems'}, `
        + `por debajo del mínimo de ${MIN_BAND_SAMPLE} para estimar un techo. No se `
        + 'diagnostica: con tan pocas muestras el máximo observado es ruido.');
      continue;
    }
    if (enBanda.length === 0) {
      // Una banda entera vacía no es un hueco del catálogo, y el motivo casi
      // siempre se puede nombrar. Se dice como nota, no como carencia.
      const necesita = itemsForBand(v);
      notes.push(maxItems !== undefined && necesita > maxItems
        ? `banda ${v}: haría falta un mínimo de ${necesita} figuras por casilla y la `
          + `configuración topa en ${maxItems}. No es el catálogo de reglas: es `
          + '`GenConfig.maxItems`.'
        : `banda ${v}: la familia no produce casillas de esa complejidad. No se puede `
          + 'decir nada del catálogo a partir de esto.');
      continue;
    }

    const reachedMax = Math.max(...enBanda.map((e) => e.quality.difficulty));
    const activeObserved = Math.max(...enBanda.map((e) =>
      (Number.isFinite(e.solve.mdlActiveMin) ? e.solve.mdlActiveMin : 0)));

    const reachedMin = Math.min(...enBanda.map((e) => e.quality.difficulty));

    for (const d of difficulties) {
      if ((counts.get(key(d, v)) ?? 0) > 0) continue;
      // Por debajo del mínimo alcanzado no hay nada que diagnosticar: que una
      // familia no produzca ejercicios fáciles es una propiedad conocida y
      // documentada —una matriz necesita dos lógicas—, no un hueco del catálogo.
      if (d < reachedMin) continue;

      // Inversión de primer orden de la fórmula (doc 08.4): manteniendo todo lo
      // demás como se ha observado en esta banda, subir `k` niveles de dificultad
      // exige `k / peso` de coste activo más.
      const activeNeeded = activeObserved
        + Math.max(0, d - reachedMax) / DIFFICULTY_WEIGHTS.activeMdl;

      // Para afirmar «inalcanzable» hacen falta las tres cosas: archivo saturado,
      // por encima del techo de la banda, y vacía en TODAS las pasadas. Si falta
      // cualquiera, el veredicto honesto es «sin explorar».
      const verdict: CatalogueGap['verdict'] =
        d > reachedMax
          ? (saturated && confirmed && vaciaEnTodas(d, v) ? 'inalcanzable' : 'sin explorar')
          : (saturated ? 'hueco interior' : 'sin explorar');

      const text = verdict === 'sin explorar'
        ? `dificultad ${d} con complejidad ${v}: ${!confirmed
            ? 'con una sola pasada no se puede afirmar que sea inalcanzable; hacen falta '
              + 'dos presupuestos distintos que coincidan'
            : `la búsqueda todavía encontraba celdas nuevas al acabarse el presupuesto `
              + `(${evaluated} evaluaciones)`}. Hace falta más búsqueda, no más operadores.`
        : verdict === 'inalcanzable'
        ? `dificultad ${d} con complejidad ${v}: el catálogo llega a ${reachedMax} y no `
          + `más. Haría falta una lectura de coste activo de unos ${activeNeeded.toFixed(1)} `
          + `(observado ${activeObserved.toFixed(1)}), y el operador más caro que existe `
          + `cuesta ${ceiling}. Falta un operador ${v === 'baja'
            ? 'caro que NO añada elementos'
            : 'más caro que los actuales'}.`
        : `dificultad ${d} con complejidad ${v}: la familia salta por encima de este `
          + `nivel — alcanza de ${reachedMin} a ${reachedMax} pero no éste. No falta un `
          + 'operador más caro: faltan palancas con más pasos, porque las que hay mueven '
          + 'la dificultad a saltos demasiado grandes.';

      gaps.push({
        difficulty: d, visual: v, verdict, reachedMax, activeObserved,
        activeNeeded, activeAvailable: ceiling, text,
      });
    }
  }

  return {
    family,
    cells,
    reached: cells.filter((c) => c.count > 0).length,
    total: cells.length,
    saturated,
    lastDiscoveryAt,
    evaluated,
    budgets: runs.map((r) => r.stats.evaluated).sort((a, b) => a - b),
    confirmed,
    gaps,
    notes,
  };
}

/** La clave del archivo para este ejercicio, para cruzar con `firstSeen`. */
function cellKeyOf(e: Exercise): string {
  const d = descriptorOf(e);
  return `${d.difficulty}|${d.rules}|${d.signature}`;
}
