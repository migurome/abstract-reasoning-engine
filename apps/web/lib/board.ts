/**
 * Render de tableros por filas, compartido por las tres vistas.
 *
 * Una serie es una fila de seis, una matriz 3x3 son tres filas de tres y una
 * analogía son dos filas de dos. La diferencia vive entera en `visualRows`, que
 * es lo que declara la familia; aquí solo se traduce a SVG. Ninguna vista debe
 * volver a saber qué forma tiene cada familia.
 *
 * Sin `server-only` a propósito: el laboratorio genera y pinta en el navegador.
 */

import { renderScene, renderUnknown } from '@are/render';
import type { Scene } from '@are/engine';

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
