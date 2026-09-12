/**
 * Selección adaptativa por máxima información de Fisher (doc 10.2).
 *
 * El ítem óptimo para un usuario de habilidad θ es el que más reduce la
 * incertidumbre sobre θ, y eso es una fórmula cerrada, no un problema de
 * aprendizaje. El doc 10 lo argumenta como el caso donde más se abusa del
 * refuerzo: cincuenta años de tests adaptativos ya resolvieron esto.
 *
 * ── QUÉ APORTA SOBRE LA REGLA QUE SUSTITUYE ─────────────────────────────────
 *
 * Antes se elegía por `|elo − θ|` mínimo: el ítem de dificultad más parecida a la
 * habilidad. Es la respuesta correcta cuando todos los ítems discriminan igual
 * —es decir, bajo Rasch— y deja de serlo en cuanto se estima `a`. Un ítem con
 * pendiente alta y `b` algo desviado informa MÁS que uno plano justo en el
 * blanco, porque lo que se mide no es la cercanía sino cuánto cambia la respuesta
 * esperada al mover θ. La regla vieja no puede ver esa diferencia porque no tiene
 * dónde guardarla.
 *
 * ── POR QUÉ NO HAY DOS CAMINOS ──────────────────────────────────────────────
 *
 * Un ítem sin calibrar NO es un caso aparte que necesite su propia rama: es un
 * 2PL con `a = 1` y `b` leído de su Elo (ver `model.ts`). Así el banco entero
 * —recién generado y veterano— se ordena con la misma fórmula, y el día que un
 * ítem se calibra no cambia de camino, sólo de parámetros.
 *
 * ── EL ÍTEM MÁS INFORMATIVO NO SE PUEDE SERVIR SIEMPRE ──────────────────────
 *
 * Maximizar información sin más concentra la exposición en unos pocos ítems: los
 * de `a` alta cerca de la θ media se sirven a todo el mundo y el resto no se
 * sirve nunca. Eso es el riesgo R9 otra vez, y además se muerde la cola — un ítem
 * que no se sirve no acumula respuestas, así que no se calibra, así que su `a`
 * sigue valiendo 1 y nunca compite. La búsqueda por iluminación se pasó una fase
 * entera arreglando justo esta forma de concentración en la generación; sería
 * absurdo reintroducirla en la entrega.
 *
 * La solución estándar es el método «randomesque» (Kingsbury y Zara, 1989):
 * ordenar por información, quedarse con los `topM` mejores y sortear entre ellos.
 * Cuesta muy poca precisión —los primeros candidatos informan casi lo mismo— y
 * reparte la exposición por un factor `topM`.
 */

import { fisherInformation, fromElo, type ItemParams } from './model.js';

export interface Candidate {
  readonly id: string;
  /** Parámetros calibrados, o `null` si el ítem aún no los tiene. */
  readonly params: ItemParams | null;
  /** Elo actual: sirve de `b` mientras no haya calibración. */
  readonly elo: number;
}

export interface SelectionOptions {
  /** Cuántos candidatos entran en el sorteo. 1 = máxima información pura. */
  readonly topM?: number;
  readonly options?: number;
  /** Fuente de azar; inyectada para que la selección sea reproducible en tests. */
  readonly random?: () => number;
}

export interface Scored {
  readonly id: string;
  readonly information: number;
  readonly params: ItemParams;
  readonly calibrated: boolean;
}

/** Parámetros efectivos de un candidato: los calibrados, o los que da su Elo. */
export function effectiveParams(c: Candidate, options = 5): ItemParams {
  return c.params ?? fromElo(c.elo, options);
}

/** Los candidatos ordenados de más a menos informativos para esa habilidad. */
export function rankByInformation(
  candidates: readonly Candidate[], theta: number, options = 5,
): Scored[] {
  return candidates
    .map((c) => {
      const params = effectiveParams(c, options);
      return {
        id: c.id,
        params,
        calibrated: c.params !== null,
        information: fisherInformation(theta, params),
      };
    })
    .sort((a, b) => b.information - a.information);
}

/**
 * El siguiente ítem a servir: uno de los `topM` más informativos, al azar.
 *
 * `theta` va en LOGITS. Si el llamante guarda la habilidad en escala Elo, debe
 * convertirla antes con `eloToLogits`: mezclar las dos escalas da resultados
 * plausibles y silenciosamente equivocados, que es la peor clase de error.
 */
export function pickMostInformative(
  candidates: readonly Candidate[], theta: number, opts: SelectionOptions = {},
): Scored | null {
  if (candidates.length === 0) return null;
  const topM = Math.max(1, opts.topM ?? 5);
  const random = opts.random ?? Math.random;

  const ranked = rankByInformation(candidates, theta, opts.options ?? 5);
  const pool = ranked.slice(0, Math.min(topM, ranked.length));
  return pool[Math.floor(random() * pool.length)] ?? (pool[0] as Scored);
}
