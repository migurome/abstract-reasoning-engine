/**
 * El ADN de un ejercicio, en frases legibles.
 *
 * Lo escribían por su cuenta la página de Revisión y la de Laboratorio, y las dos
 * con el mismo `switch` de dos ramas: `ternary` o `bindings`. Un programa de
 * INSTRUCCIÓN o de INTRUSO no tiene ni una cosa ni la otra —su lógica vive en
 * `marker` y en `invariant`— así que caía en la rama de los bindings, que está
 * vacía, y las dos páginas mostraban **el ADN en blanco**.
 *
 * Justo en las dos pantallas donde el ADN es el contenido principal, y justo para
 * las dos familias más nuevas y más difíciles de juzgar a ojo. Un revisor veía el
 * tablero y un panel vacío donde debería estar la lógica que tiene que validar.
 *
 * Es la quinta vez que una clase de programa nueva se queda sin cablear en un
 * sitio (el descriptor del archivo, el mutador, el anti-pistas, el almacenamiento
 * y ahora la interfaz). Por eso esto vive en UNA función compartida y pregunta por
 * las cuatro clases de forma exhaustiva.
 */

import {
  CELL_FEATURES, describeMarker, getOperator, getTernary, programKindOf,
  type Locale, type RuleProgram,
} from '@are/engine';

function paramText(p: Record<string, unknown>): string {
  const bits: string[] = [];
  if (typeof p['delta'] === 'number') bits.push(`Δ=${p['delta']}`);
  if (typeof p['delta0'] === 'number') bits.push(`Δ₀=${p['delta0']}`);
  if (Array.isArray(p['values'])) bits.push(`[${(p['values'] as number[]).join(',')}]`);
  if (typeof p['accel'] === 'number') bits.push(`acel=${p['accel']}`);
  if (typeof p['boundary'] === 'string') bits.push(String(p['boundary']));
  return bits.join(' ');
}

/**
 * Una línea por lógica. Siempre al menos una: un ejercicio sin lógicas no existe,
 * así que una lista vacía aquí sería siempre un fallo de esta función.
 */
export function dnaLines(program: RuleProgram, L: Locale = 'es'): string[] {
  switch (programKindOf(program)) {
    case 'ternary': {
      const t = program.ternary!;
      return [`${t.op} @${t.axis} — ${getTernary(t.op).text[L]}`];
    }

    case 'marker': {
      const m = program.marker!;
      return [
        `MARKER_OP @${m.axis} · señal ${m.signal} → ${m.target}, ${m.states.length} órdenes`,
        describeMarker(m)[L],
      ];
    }

    case 'invariant': {
      const inv = program.invariant!;
      const f = CELL_FEATURES.find((x) => x.id === inv.feature);
      return [
        `INVARIANT · rasgo «${inv.feature}» (coste ${f?.cost ?? '?'})`,
        'Cuatro celdas lo cumplen y una lo viola: la que sobra es la respuesta.',
      ];
    }

    case 'serial':
      return program.bindings.map((b) => {
        const op = getOperator(b.op);
        return `${b.op}(${String(b.channel)}) @${b.axis} ${paramText(b.params as Record<string, unknown>)}`
          + ` — ${op.describe(b.params, b.channel, b.selector)[L]}`;
      });
  }
}
