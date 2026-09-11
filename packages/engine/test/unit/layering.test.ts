/**
 * Tests de ARQUITECTURA (doc 04.4).
 *
 * El criterio de éxito de la capa de familias está escrito: «añadir una familia
 * nueva no toca el generador, ni el solver, ni los distractores, ni la calidad,
 * ni la base de datos». Un criterio que nadie comprueba se erosiona solo — de
 * hecho se erosionó: la fase 7 dejó a los distractores importando de
 * `families/defs/setgrid.js` y al generador ramificando sobre
 * `family.id === 'setgrid'`.
 *
 * Estos tests leen el código fuente porque la propiedad es sobre el código, no
 * sobre su comportamiento: no hay forma de observarla ejecutando nada.
 */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { allFamilies } from '../../src/families/registry.js';

const SRC = join(fileURLToPath(new URL('../../src', import.meta.url)));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

/** Código sin comentarios: un nombre citado en una explicación no es un acoplamiento. */
function codeOf(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('capas', () => {
  const outsideFamilies = sourceFiles(SRC).filter((f) => !f.includes(`${'families'}`));

  it('nada fuera de families/ importa una familia concreta', () => {
    const bad = outsideFamilies.filter((f) => /from\s+'[^']*families\/defs\//.test(codeOf(f)));
    expect(bad.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });

  it('nada fuera de families/ nombra una familia concreta', () => {
    const ids = allFamilies().map((f) => f.id);
    const bad: string[] = [];
    for (const f of outsideFamilies) {
      const code = codeOf(f);
      for (const id of ids) {
        // `DEFAULT_CONFIG` elige una familia por defecto: eso es configuración,
        // no lógica que dependa de la familia.
        if (new RegExp(`'${id}'`).test(code) && !/DEFAULT_CONFIG/.test(code)) {
          bad.push(`${f.slice(SRC.length + 1)} menciona '${id}'`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('el motor no toca el sistema de ficheros ni la red', () => {
    // El motor es puro y determinista (doc 01). Una sola lectura de disco lo
    // rompería para el laboratorio, que lo ejecuta en el navegador.
    const bad: string[] = [];
    for (const f of sourceFiles(SRC)) {
      const code = codeOf(f);
      if (/from\s+'node:(fs|net|http)/.test(code) || /\bfetch\s*\(/.test(code)) {
        bad.push(f.slice(SRC.length + 1));
      }
    }
    expect(bad).toEqual([]);
  });

  it('sólo el renderer usa coma flotante para coordenadas', () => {
    // Principio P1: en el motor todo atributo es un índice entero de retículo.
    const bad = sourceFiles(SRC).filter((f) => /Math\.(sin|cos|atan2)\(/.test(codeOf(f)));
    expect(bad.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });
});
