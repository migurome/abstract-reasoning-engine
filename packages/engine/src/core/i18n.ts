/**
 * Texto en los dos idiomas de la plataforma.
 *
 * No es una preparación especulativa por si algún día hace falta traducir. El
 * consumidor de este motor —la plataforma EPSO— comprueba cada pregunta contra
 * un invariante que RECHAZA el contenido con un idioma vacío, y tiene razón en
 * hacerlo: un hueco en blanco en la interfaz inglesa es una pregunta que el
 * candidato no puede responder, y las pruebas EPSO se hacen en inglés tanto
 * como en español.
 *
 * Vive en el MOTOR y no en el exportador a propósito. La alternativa era que el
 * exportador reconstruyese el inglés a partir del programa, lo que significa
 * una segunda implementación de cada `describe()` — capaz de divergir en
 * silencio de la primera justo donde nadie mira, porque nada obliga a las dos a
 * decir lo mismo. Aquí el tipo obliga: un operador nuevo sin su inglés no
 * compila.
 */

export type Locale = 'es' | 'en';

export const LOCALES = ['es', 'en'] as const;

export interface LocalizedText {
  readonly es: string;
  readonly en: string;
}

/** Elige la variante del idioma que se está construyendo ahora mismo. */
export type Pick = (es: string, en: string) => string;

/**
 * Construye las dos versiones llamando a `f` una vez por idioma.
 *
 * Casi todas las frases del motor tienen la misma ESTRUCTURA en los dos idiomas
 * («el tamaño de todos los elementos no cambia» · «the size of all the elements
 * does not change»), así que una sola plantilla con `t(…)` en los huecos basta y
 * las dos versiones no pueden desincronizarse al editarlas. Cuando el orden de
 * las palabras no coincide, `f` recibe también el idioma y puede ramificar.
 */
export function localized(f: (t: Pick, L: Locale) => string): LocalizedText {
  return {
    es: f((es) => es, 'es'),
    en: f((_es, en) => en, 'en'),
  };
}

/** Texto idéntico en los dos idiomas: cifras, símbolos, identificadores. */
export function sameInBoth(text: string): LocalizedText {
  return { es: text, en: text };
}

/** Transforma las dos versiones a la vez. */
export function mapLocalized(x: LocalizedText, f: (s: string, L: Locale) => string): LocalizedText {
  return { es: f(x.es, 'es'), en: f(x.en, 'en') };
}

/** Une varias frases en un párrafo, idioma a idioma. */
export function joinLocalized(parts: readonly LocalizedText[], sep = ' '): LocalizedText {
  return {
    es: parts.map((p) => p.es).join(sep),
    en: parts.map((p) => p.en).join(sep),
  };
}

/** ¿Tiene texto en los dos idiomas? Lo que el consumidor exige de cada campo. */
export function isComplete(x: LocalizedText): boolean {
  return x.es.trim().length > 0 && x.en.trim().length > 0;
}
