/**
 * Render de tableros por filas.
 *
 * Una serie es una fila de seis, una matriz 3x3 son tres filas de tres y una
 * analogía son dos filas de dos. La diferencia vive entera en `visualRows`, que
 * es lo que declara la familia; aquí solo se traduce a SVG. Ningún consumidor
 * debe volver a saber qué forma tiene cada familia.
 *
 * Vivía en la web. Se trajo aquí cuando apareció un segundo consumidor —el
 * exportador del banco para la plataforma EPSO—, que no puede depender de una
 * aplicación Next para pintar un tablero. Dos copias habrían divergido, y lo que
 * vería el candidato en EPSO dejaría de ser lo que se revisó en la web.
 *
 * Sin dependencias de navegador ni de servidor: el laboratorio genera y pinta en
 * el cliente, y el exportador en Node.
 */

import type { Scene } from '@are/engine';
import { renderScene, renderUnknown } from './svg.js';

export interface CellDTO {
  svg: string;
  isUnknown: boolean;
}

/** Las matrices necesitan casillas algo menores para caber a lo ancho. */
export function cellSizeFor(rows: readonly (readonly number[])[], base = 104): number {
  return rows.length > 1 ? Math.round(base * 0.88) : base;
}

export function renderBoardRows(
  cells: readonly Scene[],
  visualRows: readonly (readonly number[])[],
  unknownIndex: number,
  size: number,
): CellDTO[][] {
  return visualRows.map((row) =>
    row.map((i) =>
      i === unknownIndex
        ? { svg: renderUnknown(size), isUnknown: true }
        : { svg: renderScene(cells[i] as Scene, { size }), isUnknown: false },
    ),
  );
}
