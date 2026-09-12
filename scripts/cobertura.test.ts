/**
 * Diagnóstico del catálogo de reglas (doc 10.3, fase 14).
 *
 * Ejecutar con:  npm run cobertura
 *                npm run cobertura -- 1200      (más presupuesto)
 *
 * Ilumina cada familia y pregunta lo que el doc 10.3 prometió que se podría
 * preguntar: **¿qué no sabe construir el catálogo actual?** Un hueco en la
 * cuadrícula dificultad × complejidad visual no es un fallo del generador: es una
 * afirmación sobre los operadores que hay, y el informe la acompaña de la cuenta
 * de cuánto falta.
 *
 * El presupuesto importa y por eso es un argumento. Con poco, casi todos los
 * huecos salen «sin explorar» y el informe no dice nada — que es la respuesta
 * correcta, porque con poco presupuesto no se sabe nada. Subirlo hasta que las
 * familias saturen es lo que convierte los huecos en información.
 */

import { it } from 'vitest';

import { DEFAULT_CONFIG } from '../packages/engine/src/generate/generator.js';
import { illuminate } from '../packages/engine/src/generate/illuminate.js';
import { catalogueCeiling, coverageOf, VISUAL_BANDS } from '../packages/engine/src/generate/coverage.js';
import { allFamilies } from '../packages/engine/src/families/registry.js';

/**
 * Presupuesto de evaluaciones por familia.
 *
 * Por variable de entorno y no por argumento: `npm run x -- 2000` no llega intacto
 * hasta aquí —vitest se queda el positional como filtro de nombre de test— y el
 * guion se ejecutaba con el valor por defecto sin avisar de nada. Un parámetro que
 * se ignora en silencio es peor que no tenerlo.
 *
 *   COV_BUDGET=2000 npm run cobertura
 */
const BUDGET = Number(process.env['COV_BUDGET'] ?? 600);

it('diagnostica el catálogo de reglas', () => {
  console.log(`\n  ${'='.repeat(76)}`);
  console.log(`  COBERTURA DEL CATÁLOGO · 3 pasadas de ${BUDGET} por familia, semillas distintas`);
  console.log(`  Operador más caro del catálogo: coste ${catalogueCeiling()}`);
  console.log(`  ${'='.repeat(76)}`);

  const inalcanzables: string[] = [];
  const interiores: string[] = [];
  const sinExplorar: string[] = [];

  for (const f of allFamilies()) {
    // TRES pasadas con semillas INDEPENDIENTES, y hacen falta las tres: con una
    // sola, una curva que se aplana un rato y luego sigue se lee como saturación;
    // con dos de presupuesto creciente tampoco basta, porque lo que domina es la
    // semilla —una decía que `odd_one_out` llegaba a dificultad 4 en la banda baja
    // y otra que llegaba a 8—. Una celda sólo se declara inalcanzable si las tres
    // la dejan vacía, y el techo se estima sobre la unión.
    const pasadas = ['a', 'b', 'c'].map((sem) =>
      illuminate(`cov-${sem}-${f.id}`, BUDGET, { ...DEFAULT_CONFIG, family: f.id }));
    const rep = coverageOf(pasadas, f.id, { maxItems: DEFAULT_CONFIG.maxItems });

    console.log(`\n  ── ${f.id} ──`);
    console.log(`    ${rep.reached}/${rep.total} celdas alcanzadas`
      + ` · ${rep.saturated ? 'SATURADO' : 'aún descubriendo'}`
      + ` (última celda nueva en la evaluación ${rep.lastDiscoveryAt} de ${rep.evaluated})`
      + ` · pasadas ${rep.budgets.join(' y ')}`);

    // La cuadrícula, tal cual: filas de complejidad, columnas de dificultad.
    console.log(`         ${Array.from({ length: 10 }, (_, k) => String(k + 1).padStart(4)).join('')}`);
    for (const v of VISUAL_BANDS) {
      const fila = Array.from({ length: 10 }, (_, k) => {
        const c = rep.cells.find((x) => x.difficulty === k + 1 && x.visual === v);
        return (c === undefined || c.count === 0 ? '·' : String(c.count)).padStart(4);
      }).join('');
      console.log(`    ${v.padEnd(6)}${fila}`);
    }

    for (const n of rep.notes) console.log(`    · ${n}`);

    for (const g of rep.gaps) {
      const linea = `    ${f.id}: ${g.text}`;
      if (g.verdict === 'inalcanzable') inalcanzables.push(linea);
      else if (g.verdict === 'hueco interior') interiores.push(linea);
      else sinExplorar.push(linea);
    }
  }

  console.log(`\n  ${'='.repeat(76)}`);
  console.log(`  LO QUE EL CATÁLOGO NO SABE CONSTRUIR (${inalcanzables.length})`);
  console.log(`  ${'='.repeat(76)}`);
  if (inalcanzables.length === 0) {
    console.log('    Ninguna familia saturada ha dejado huecos por encima de su techo.');
  }
  for (const l of inalcanzables) console.log(l);

  console.log(`\n  ${'='.repeat(76)}`);
  console.log(`  NIVELES QUE LAS FAMILIAS SALTAN (${interiores.length})`);
  console.log('  No piden un operador mas caro: piden palancas con mas pasos.');
  console.log(`  ${'='.repeat(76)}`);
  if (interiores.length === 0) console.log('    Ninguno.');
  for (const l of interiores) console.log(l);

  console.log(`\n  Huecos sin veredicto por falta de presupuesto: ${sinExplorar.length}`);
  console.log('    (subir el presupuesto hasta que las familias saturen; con poco');
  console.log('     presupuesto un hueco no significa nada y el informe no lo finge)');
  for (const l of sinExplorar.slice(0, 8)) console.log(l);
});
