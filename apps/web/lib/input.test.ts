/**
 * Saneado de la frontera cliente/servidor.
 *
 * Se prueba aquí y no en el motor porque es una preocupación de la capa web: el
 * motor es puro y no sabe que existe un navegador. Pero son los tests que protegen
 * los datos con los que se entrenarán el IRT y el modelo de arranque en frío, así
 * que valen tanto como los del núcleo.
 */

import { describe, expect, it } from 'vitest';
import { boundedInt, boundedText, LIMITS, opaqueId, opaqueIdList } from './input.js';

describe('entrada del cliente', () => {
  it('rechaza números que contaminarían las métricas sin dar error', () => {
    // Ninguno de estos produce un fallo visible: se guardan, sesgan la mediana y
    // el modelo que salga de ahí será peor sin que nada avise.
    for (const malo of [-1, -99999999, Infinity, -Infinity, NaN, 1e9, 1e308]) {
      expect(boundedInt(malo, LIMITS.latencyMs), `aceptó ${malo}`).toBeNull();
    }
    for (const noNumero of ['5', null, undefined, {}, [], true]) {
      expect(boundedInt(noNumero, 100)).toBeNull();
    }
  });

  it('acepta y redondea los valores utilizables', () => {
    expect(boundedInt(0, 100)).toBe(0);
    expect(boundedInt(42.6, 100)).toBe(43);
    expect(boundedInt(100, 100)).toBe(100);
    expect(boundedInt(101, 100)).toBeNull();
  });

  it('los identificadores son opacos y acotados', () => {
    expect(opaqueId('u-a1b2c3', 'anon')).toBe('u-a1b2c3');
    expect(opaqueId('0.3.0:bank-series-d2:0', 'x')).toBe('0.3.0:bank-series-d2:0');
    // Forma inválida -> se sustituye, nunca se interpreta ni se recorta a medias.
    expect(opaqueId('a"b; DROP TABLE', 'anon')).toBe('anon');
    expect(opaqueId('con espacio', 'anon')).toBe('anon');
    expect(opaqueId('A'.repeat(LIMITS.idLength + 1), 'anon')).toBe('anon');
    expect(opaqueId('', 'anon')).toBe('anon');
    expect(opaqueId(42, 'anon')).toBe('anon');
  });

  it('el texto libre se acota en vez de rechazarse', () => {
    // Va a una fila de la base sin interpretarse. Sin tope, el cliente decide
    // cuánto ocupa: las notas de revisión llegaban enteras y sin límite.
    expect(boundedText('  una nota  ', 100)).toBe('una nota');
    expect(boundedText('x'.repeat(5000), 10)).toHaveLength(10);
    expect(boundedText('', 100)).toBeNull();
    expect(boundedText('   ', 100)).toBeNull();
    for (const noTexto of [42, null, undefined, {}, []]) {
      expect(boundedText(noTexto, 100)).toBeNull();
    }
  });

  it('la lista de exclusión tiene tope: es el cliente quien construye el SQL', () => {
    // Entra en un `NOT IN` con un marcador por elemento, así que sin tope el
    // navegador decide el tamaño de la consulta que ejecuta el servidor.
    const enorme = Array.from({ length: 5000 }, (_, i) => `id${i}`).join(',');
    expect(opaqueIdList(enorme)).toHaveLength(LIMITS.excludeCount);

    expect(opaqueIdList(null)).toEqual([]);
    expect(opaqueIdList('')).toEqual([]);
    expect(opaqueIdList('a,,b')).toEqual(['a', 'b']);
    expect(opaqueIdList('ok,mal id,otro')).toEqual(['ok', 'otro']);
  });
});
