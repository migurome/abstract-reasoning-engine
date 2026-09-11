/**
 * Hash de CONTENIDO, de 64 bits.
 *
 * Existe separado de `hashString` (en `rng.ts`) porque los dos resuelven problemas
 * distintos y mezclarlos sería un error difícil de deshacer:
 *
 * - `hashString` **siembra el PRNG**. Sus 32 bits sobran para eso, y cambiarla
 *   alteraría el flujo de números de toda seed existente: cada ejercicio del banco
 *   pasaría a ser otro. Es intocable por contrato, no por comodidad.
 * - Ésta **identifica contenido**. Sirve para decir «este ejercicio ya existe», y
 *   ahí 32 bits no bastan: por la paradoja del cumpleaños, con 2³² valores se
 *   esperan colisiones alrededor de los **77.000 ítems**. El sistema promete
 *   generación prácticamente ilimitada, así que ese techo se alcanzaría, y una
 *   colisión significaría descartar un ejercicio legítimo por confundirlo con otro.
 *
 * Con 64 bits el mismo cálculo sitúa las colisiones cerca de los 4.000 millones de
 * ítems, que es holgura suficiente para la vida del sistema.
 *
 * FNV-1a de 64 bits, con `BigInt` porque los enteros de 53 bits de JavaScript no
 * llegan. No es camino caliente: se calcula una vez por ejercicio generado.
 */

const FNV64_OFFSET = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const MASK64 = (1n << 64n) - 1n;

/** Hash de contenido en 16 dígitos hexadecimales, estable entre plataformas. */
export function hash64(s: string): string {
  let h = FNV64_OFFSET;
  for (let i = 0; i < s.length; i++) {
    h = (h ^ BigInt(s.charCodeAt(i))) & MASK64;
    h = (h * FNV64_PRIME) & MASK64;
  }
  return h.toString(16).padStart(16, '0');
}
