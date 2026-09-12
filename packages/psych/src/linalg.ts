/**
 * Álgebra lineal mínima: lo justo para resolver sistemas pequeños y densos.
 *
 * Aquí caben decenas de parámetros, no miles, así que no hace falta nada de lo
 * que una biblioteca numérica aporta —descomposiciones dispersas, bloques,
 * BLAS—. Lo que sí hace falta es pivoteo, porque sin él una matriz perfectamente
 * resoluble puede dar basura por un cero en la diagonal.
 */

/** Resuelve `A·x = b` por eliminación gaussiana con pivoteo parcial. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i] as number]);

  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs((M[r] as number[])[col] as number) > Math.abs((M[piv] as number[])[col] as number)) piv = r;
    }
    const p = (M[piv] as number[])[col] as number;
    if (Math.abs(p) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv] as number[], M[col] as number[]];

    const pivotRow = M[col] as number[];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const row = M[r] as number[];
      const f = (row[col] as number) / (pivotRow[col] as number);
      if (f === 0) continue;
      for (let c = col; c <= n; c++) row[c] = (row[c] as number) - f * (pivotRow[c] as number);
    }
  }

  return Array.from({ length: n }, (_, i) => {
    const row = M[i] as number[];
    return (row[n] as number) / (row[i] as number);
  });
}

