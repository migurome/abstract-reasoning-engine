/**
 * Saneado de lo que llega del navegador.
 *
 * Estos campos no son telemetría decorativa: `latencyMs` y `nChanges` son
 * exactamente las variables que alimentarán el IRT y el modelo de arranque en frío
 * (doc 08, fases C y D). Un valor negativo, infinito o absurdamente grande no
 * produce un error visible — se guarda, contamina la mediana, y el modelo que salga
 * de ahí será peor sin que nada avise. Es el tipo de dato corrupto más caro: el que
 * parece bueno.
 *
 * Lo que NO se puede arreglar aquí, y conviene tenerlo escrito: `userKey` llega sin
 * autenticar, así que cualquiera puede enviar la de otro y envenenar su habilidad
 * estimada. Se valida la FORMA para que sea un identificador opaco y acotado, pero
 * la identidad real exige autenticación, que el MVP deja fuera a propósito
 * (doc 12.4). Hasta entonces, los datos sirven para calibrar el banco, no para
 * certificar a nadie.
 */

export const LIMITS = {
  /** Media hora: por encima, el usuario se fue a hacer otra cosa. */
  latencyMs: 30 * 60 * 1000,
  /** Cambiar de idea doscientas veces no es un dato, es un script. */
  nChanges: 200,
  positionInSet: 1000,
  idLength: 64,
  /** Tope de la lista de exclusión: entra en un `NOT IN` y construye la consulta. */
  excludeCount: 500,
} as const;

/** Entero dentro de rango, o `null` si el valor no es utilizable. */
export function boundedInt(v: unknown, max: number): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.round(v);
  return n < 0 || n > max ? null : n;
}

/** Identificador opaco: se acepta la forma, nunca se interpreta el contenido. */
export function opaqueId(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const t = v.trim();
  if (t.length === 0 || t.length > LIMITS.idLength) return fallback;
  return /^[A-Za-z0-9._:-]+$/.test(t) ? t : fallback;
}

/**
 * Texto libre acotado. Para lo que una persona escribe y nadie interpreta.
 *
 * Se recorta en vez de rechazarse: perder el final de una nota larga es mejor que
 * perder la nota. Lo que no se admite es que el cliente decida cuánto ocupa una
 * fila de la base.
 */
export function boundedText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length === 0 ? null : t.slice(0, max);
}

/** Lista de identificadores acotada en número y en forma. */
export function opaqueIdList(raw: string | null): string[] {
  if (raw === null || raw.length === 0) return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    if (out.length >= LIMITS.excludeCount) break;
    const id = opaqueId(part, '');
    if (id !== '') out.push(id);
  }
  return out;
}
