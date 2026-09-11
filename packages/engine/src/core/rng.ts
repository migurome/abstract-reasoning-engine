/**
 * PRNG determinista y divisible.
 *
 * Requisitos (doc 00, principio P2):
 *  - reproducible bit a bit en cualquier plataforma -> sólo aritmética entera de 32 bits;
 *  - divisible por etiqueta -> añadir consumo en una etapa no altera las demás (doc 05.2);
 *  - sin coma flotante en la generación de enteros -> muestreo por rechazo, no `% n` ni `*max`.
 *
 * Algoritmo: xoshiro128** sembrado con SplitMix32.
 */

/** Mezclador de 32 bits usado para sembrar el estado. */
function splitmix32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 16), 0x21f0aaad) >>> 0;
    t = Math.imul(t ^ (t >>> 15), 0x735a2d97) >>> 0;
    return (t ^ (t >>> 15)) >>> 0;
  };
}

/** FNV-1a de 32 bits sobre una cadena UTF-16. Determinista y sin dependencias. */
/**
 * Hash de 32 bits para SEMBRAR el generador pseudoaleatorio.
 *
 * No se usa para identificar contenido, y no debe usarse: para eso está `hash64`
 * en `core/hash.ts`, cuyos 32 bits adicionales evitan colisiones que con 2³²
 * valores aparecerían hacia los 77.000 ítems.
 *
 * Y no debe CAMBIARSE: cambiarla altera el flujo de números de toda seed
 * existente, de modo que cada ejercicio del banco pasaría a ser otro. Es intocable
 * por contrato (principio P4: la seed reproduce el ejercicio), no por comodidad.
 */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const rotl = (x: number, k: number): number => ((x << k) | (x >>> (32 - k))) >>> 0;

export interface Rng {
  /** Entero sin signo de 32 bits. */
  nextU32(): number;
  /** Entero uniforme en [0, maxExclusive). Muestreo por rechazo: sin sesgo y sin floats. */
  int(maxExclusive: number): number;
  /** Entero uniforme en [min, maxInclusive]. */
  range(min: number, maxInclusive: number): number;
  /** Elemento uniforme del array. Lanza si está vacío. */
  pick<T>(xs: readonly T[]): T;
  /** Barajado de Fisher-Yates; devuelve un array nuevo. */
  shuffle<T>(xs: readonly T[]): T[];
  /** `true` con probabilidad numerador/denominador (por defecto 1/2). */
  chance(num?: number, den?: number): boolean;
  /** Subflujo independiente e irrepetible, identificado por etiqueta. */
  derive(label: string): Rng;
}

export function makeRng(seed: string | number): Rng {
  const base = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
  return fromState(base);
}

function fromState(base: number): Rng {
  const sm = splitmix32(base);
  let s0 = sm(), s1 = sm(), s2 = sm(), s3 = sm();
  // Un estado todo-ceros es un punto fijo de xoshiro: hay que evitarlo.
  if ((s0 | s1 | s2 | s3) === 0) s0 = 0x9e3779b9;

  const nextU32 = (): number => {
    const result = (Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result;
  };

  const rng: Rng = {
    nextU32,

    int(maxExclusive: number): number {
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
        throw new RangeError(`int() exige un entero positivo, recibido ${maxExclusive}`);
      }
      if (maxExclusive === 1) return 0;
      // Rechazo del residuo superior para eliminar el sesgo del módulo.
      const limit = 0x100000000 - (0x100000000 % maxExclusive);
      let x = nextU32();
      while (x >= limit) x = nextU32();
      return x % maxExclusive;
    },

    range(min: number, maxInclusive: number): number {
      if (maxInclusive < min) throw new RangeError(`range inválido [${min}, ${maxInclusive}]`);
      return min + rng.int(maxInclusive - min + 1);
    },

    pick<T>(xs: readonly T[]): T {
      if (xs.length === 0) throw new RangeError('pick() sobre un array vacío');
      return xs[rng.int(xs.length)] as T;
    },

    shuffle<T>(xs: readonly T[]): T[] {
      const out = xs.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        const tmp = out[i] as T;
        out[i] = out[j] as T;
        out[j] = tmp;
      }
      return out;
    },

    chance(num = 1, den = 2): boolean {
      return rng.int(den) < num;
    },

    derive(label: string): Rng {
      // Se deriva del estado INICIAL, no del actual: así el subflujo no depende
      // de cuántos números haya consumido el flujo padre (invariante I5).
      return fromState((base ^ Math.imul(hashString(label), 0x85ebca6b)) >>> 0);
    },
  };

  return rng;
}
