/**
 * Modelo IRT y puente con la escala Elo (doc 08.4, fases B y C).
 *
 * ── QUÉ MODELO, Y POR QUÉ NO EL QUE DECÍA EL DOCUMENTO ──────────────────────
 *
 * El doc 08.4 titulaba la fase «IRT 2PL» y escribía debajo la fórmula del 3PL,
 * con un parámetro de adivinación `c` estimado. No es lo mismo, y la diferencia
 * importa: `c` es el parámetro peor identificado de la psicometría. Separar «el
 * ítem es difícil» de «el ítem se acierta a veces por azar» exige observaciones
 * en la cola baja de habilidad, que es justo donde un test adaptativo deja de
 * mandar gente. Estimarlo con doscientas respuestas por ítem da un número con un
 * error estándar mayor que el propio número.
 *
 * Aquí `c` se FIJA en 1/opciones —0,20 con cinco— y se estiman sólo `a` y `b`.
 * Esto no es ignorar la adivinación: es afirmar que con cinco opciones el suelo
 * es 0,20 salvo que algo falle, y comprobar por separado si falla. Ese algo se
 * detecta mejor midiendo el acierto observado entre los usuarios de habilidad
 * baja (`surveillance.ts`) que ajustando un tercer parámetro inestable. El doc 08
 * ya decía qué significa un `c` alto —«hay descarte fácil: algún distractor es
 * rechazable de un vistazo»— y eso es una MEDIDA, no un parámetro.
 *
 * ── LA ESCALA ELO ES UNA ESCALA LOGIT DISFRAZADA ────────────────────────────
 *
 * Tener dos escalas de habilidad en el mismo sistema es una fábrica de errores
 * silenciosos. No hacen falta dos: son la misma.
 *
 *     Elo:   P = 1 / (1 + 10^((b − θ)/400))
 *     logit: P = 1 / (1 + exp(−(θ − b)))
 *
 * Y 10^(x/400) = exp(x·ln10/400), así que un punto logit son 400/ln(10) ≈ 173,72
 * puntos Elo, exactamente. No es una aproximación ni una calibración empírica: es
 * la misma función escrita en otra base. Por eso la conversión vive aquí, en una
 * constante con nombre, y no repartida en factores mágicos por el código.
 *
 * La consecuencia útil llega en la selección: un ítem SIN calibrar no es un caso
 * aparte, es un 2PL con `a = 1` y `b` leído de su Elo. Elo es Rasch, y Rasch es
 * 2PL con la discriminación fijada. Así la selección tiene UNA fórmula en vez de
 * una rama por estado de calibración.
 */

/** Puntos Elo por logit: `400 / ln(10)`. Igualdad exacta, no ajuste empírico. */
export const ELO_PER_LOGIT = 400 / Math.LN10;

/** Centro convencional de la escala Elo del proyecto. */
export const ELO_CENTER = 1200;

export function eloToLogits(elo: number, center = ELO_CENTER): number {
  return (elo - center) / ELO_PER_LOGIT;
}

export function logitsToElo(theta: number, center = ELO_CENTER): number {
  return center + theta * ELO_PER_LOGIT;
}

export interface ItemParams {
  /**
   * Discriminación: la pendiente en `b`. Alta separa a fuertes de débiles; baja
   * significa que el ítem responde casi igual a todo el mundo, y **negativa que
   * responde AL REVÉS** — los buenos fallan más. Esa es la firma empírica de un
   * ítem corrupto, y el motivo principal por el que este modelo existe.
   */
  readonly a: number;
  /** Dificultad, en logits: la habilidad a la que el acierto está a medio camino. */
  readonly b: number;
  /** Suelo por adivinación. FIJO, no estimado: ver la cabecera. */
  readonly c: number;
}

/** Suelo de adivinación de un ítem de `k` opciones. */
export function guessFloor(options: number): number {
  return options > 0 ? 1 / options : 0;
}

/** Un ítem sin calibrar, leído de su Elo: Rasch es 2PL con la pendiente fijada. */
export function fromElo(elo: number, options: number): ItemParams {
  return { a: 1, b: eloToLogits(elo), c: guessFloor(options) };
}

export function probCorrect(theta: number, item: ItemParams): number {
  const psi = 1 / (1 + Math.exp(-item.a * (theta - item.b)));
  return item.c + (1 - item.c) * psi;
}

/**
 * Información de Fisher del ítem a la habilidad `theta` (doc 10.2).
 *
 *     I(θ) = a² · ((P − c)/(1 − c))² · (1 − P)/P
 *
 * Con `c = 0` se reduce a `a²·P·(1−P)`, que es la forma que cita el doc 10. El
 * suelo de adivinación DESPLAZA el máximo por encima de `b`: un ítem que se
 * acierta un 20 % por azar no informa nada de quien está en su `b`, porque a esa
 * altura buena parte de los aciertos son ruido. Ignorarlo haría servir ítems
 * sistemáticamente demasiado difíciles.
 */
export function fisherInformation(theta: number, item: ItemParams): number {
  const p = probCorrect(theta, item);
  if (p <= item.c || p >= 1) return 0;
  const r = (p - item.c) / (1 - item.c);
  return item.a * item.a * r * r * (1 - p) / p;
}
