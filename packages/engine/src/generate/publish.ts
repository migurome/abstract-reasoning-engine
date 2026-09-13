/**
 * Política de publicación: cuánto de lo generado puede llegar a quien practica.
 *
 * Tope de sobreexposición (riesgo R9). Ninguna combinación de operadores debe
 * acaparar el banco de su familia. Medido antes de existir este tope: en
 * `grid3x3` una sola firma cubría el 30 % de los ítems. Quien practique veinte
 * matrices se encontraría la misma lógica en seis, y el banco pasaría a medir
 * memoria de patrones en vez de razonamiento.
 *
 * Aquí vive la POLÍTICA —la cuota y cómo se calcula el tope— porque la aplican
 * dos consumidores: la web, que siembra su base de práctica, y el exportador del
 * banco para la plataforma EPSO. Lo que no vive aquí es CONTAR, porque depende de
 * lo que ya se ha publicado, que es estado de cada consumidor y no una propiedad
 * del ejercicio. Cuando la cuota estaba escrita en la web, el exportador habría
 * tenido que copiarla, y las dos copias podían separarse sin que nada fallase.
 */

export const MAX_SIGNATURE_SHARE = 0.25;

/**
 * Cuántos ítems de una misma firma admite una familia con `perFamily` ítems.
 *
 * Se calcula sobre el OBJETIVO, no sobre lo ya publicado: si no, los primeros
 * ítems de una familia vacía agotarían el tope ellos solos. El mínimo de dos
 * evita que una familia pequeña quede con una sola lógica por firma.
 */
export function signatureCap(perFamily: number): number {
  return Math.max(2, Math.ceil(perFamily * MAX_SIGNATURE_SHARE));
}
