/**
 * Rasterizador mínimo para los tests del renderer (doc 11.6).
 *
 * POR QUÉ EXISTE. Las invariantes I33 e I34 son la unión entre el mundo simbólico
 * y el visual: «misma clave canónica → misma imagen» y «claves distintas →
 * imágenes distinguibles». Se comprobaban comparando las CADENAS del SVG, y para
 * I34 eso es estrictamente más débil que comparar imágenes, justo en la dirección
 * peligrosa: dos cadenas distintas pueden pintar lo mismo. La invariante que
 * protege al usuario de ver dos opciones idénticas no se estaba comprobando.
 *
 * QUÉ MIDE. Una rejilla de GRISES, no de ocupación. La primera versión sólo
 * marcaba «hay tinta aquí», y eso daba IoU = 1,000 entre dos opciones que difieren
 * únicamente en el relleno y el tono: misma geometría, distinto gris, y a la vista
 * clarísimamente distintas. Con una rejilla de ocupación, I34 habría acusado al
 * producto de un defecto que no tenía.
 *
 * ALCANCE, dicho por delante. Esto no es un motor SVG. Cubre exactamente las
 * primitivas que `render/src/svg.ts` emite —círculos, polígonos y segmentos— y
 * aplica las transformaciones que usa (rotación y reflexión sobre el centro del
 * elemento). Los arcos se aproximan por su polilínea. Si el renderer empezara a
 * emitir algo más, este fichero dejaría de ser fiel: por eso `cobertura` falla
 * ruidosamente ante una primitiva que no conoce, en vez de ignorarla en silencio.
 */

/**
 * Resolución de la rejilla. 128x128 y no 64: a 64, una celda mide 1,56 unidades y
 * la tolerancia del trazo se comía el interior de las figuras pequeñas, de modo
 * que una estrella rellena y otra hueca salían idénticas. No era un defecto del
 * producto —a tamaño real el hueco ocupa un tercio de la figura y se ve— sino del
 * instrumento, que es peor: un instrumento que no distingue acusa al producto.
 */
const N = 128;

/** Media celda de muestreo: la holgura mínima honesta para el borde del trazo. */
const HALF_CELL = 100 / (2 * N);

interface Shape {
  kind: 'circle' | 'polygon' | 'segments';
  cx?: number; cy?: number; r?: number;
  pts?: [number, number][];
  filled: boolean;
  width: number;
  /** Luminancia 0-255 del relleno y del trazo. 255 = blanco (indistinguible del fondo). */
  fillLum: number;
  strokeLum: number;
}

const WHITE = 255;

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return WHITE;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return Math.round(0.299 * r + 0.587 * g + 0.114 * b);
}

type Matrix = readonly [number, number, number, number, number, number];
const ID: Matrix = [1, 0, 0, 1, 0, 0];

function mul(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseTransform(t: string): Matrix {
  let m = ID;
  for (const g of t.matchAll(/(rotate|translate|scale)\(([^)]*)\)/g)) {
    const n = (g[2] as string).trim().split(/[\s,]+/).map(Number);
    if (g[1] === 'rotate') {
      const [deg, cx = 0, cy = 0] = n as [number, number?, number?];
      const a = (deg * Math.PI) / 180;
      const c = Math.cos(a), s = Math.sin(a);
      m = mul(m, [1, 0, 0, 1, cx, cy]);
      m = mul(m, [c, s, -s, c, 0, 0]);
      m = mul(m, [1, 0, 0, 1, -cx, -cy]);
    } else if (g[1] === 'translate') {
      m = mul(m, [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0]);
    } else {
      m = mul(m, [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0]);
    }
  }
  return m;
}

/** Puntos de una `d` de path limitada a los comandos que el renderer emite. */
function pathPoints(d: string): [number, number][][] {
  const runs: [number, number][][] = [];
  let cur: [number, number][] = [];
  const tokens = d.trim().split(/\s+/);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;
    if (t === 'M') {
      if (cur.length > 0) runs.push(cur);
      cur = [[Number(tokens[++i]), Number(tokens[++i])]];
    } else if (t === 'L') {
      cur.push([Number(tokens[++i]), Number(tokens[++i])]);
    } else if (t === 'A') {
      // "A rx ry rot arc sweep x y": se aproxima el semicírculo por su cuerda
      // muestreada. Basta para distinguir, que es lo que I34 pregunta.
      const rx = Number(tokens[++i]); i += 4;
      const ex = Number(tokens[i]), ey = Number(tokens[++i]);
      const [sx, sy] = cur[cur.length - 1] ?? [ex, ey];
      const mx = (sx + ex) / 2, my = (sy + ey) / 2;
      for (let k = 1; k <= 8; k++) {
        const a = Math.PI * (k / 8);
        cur.push([mx - rx * Math.cos(a), my - rx * Math.sin(a)]);
      }
    } else if (!Number.isNaN(Number(t))) {
      continue;
    }
  }
  if (cur.length > 0) runs.push(cur);
  return runs;
}

function parse(svg: string): Shape[] {
  const out: Shape[] = [];
  // Del lienzo se descartan SÓLO el fondo (un rect sin `x`) y el marco (el único
  // con ese trazo). Los demás rect son figuras: el glifo `square` se emite así, y
  // descartarlos todos dejaba los cuadrados invisibles — justo el fallo que este
  // rasterizador destapó en el test I32 recién escrito, que tenía el mismo punto
  // ciego.
  const body = svg
    .replace(/<rect(?![^>]*\bx=)[^>]*\/>/g, '')
    .replace(/<rect[^>]*stroke="#2f3742"[^>]*\/>/g, '')
    .replace(/<g stroke="#c8ced6"[\s\S]*?<\/g>/g, '');

  const known = /<(circle|rect|polygon|polyline|line|path)\b/g;
  const seen = [...body.matchAll(known)].length;
  let handled = 0;

  const attrOf = (tag: string, name: string): string =>
    new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

  for (const m of body.matchAll(/<(circle|rect|polygon|polyline|line|path)\b([^>]*)>/g)) {
    const tag = m[2] as string;
    const mat = attrOf(tag, 'transform') === '' ? ID : parseTransform(attrOf(tag, 'transform'));
    const filled = attrOf(tag, 'fill') !== 'none' && attrOf(tag, 'fill') !== '';
    const width = Number(attrOf(tag, 'stroke-width') || 1);
    const fillLum = filled ? luminance(attrOf(tag, 'fill')) : WHITE;
    const strokeLum = luminance(attrOf(tag, 'stroke'));
    handled += 1;

    if (m[1] === 'circle') {
      const [cx, cy] = apply(mat, Number(attrOf(tag, 'cx')), Number(attrOf(tag, 'cy')));
      out.push({ kind: 'circle', cx, cy, r: Number(attrOf(tag, 'r')), filled, width, fillLum, strokeLum });
    } else if (m[1] === 'rect') {
      const x0 = Number(attrOf(tag, 'x')), y0 = Number(attrOf(tag, 'y'));
      const w = Number(attrOf(tag, 'width')), h = Number(attrOf(tag, 'height'));
      const pts = ([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]] as [number, number][])
        .map(([px, py]) => apply(mat, px, py));
      out.push({ kind: 'polygon', pts, filled, width, fillLum, strokeLum });
    } else if (m[1] === 'polygon' || m[1] === 'polyline') {
      const pts = attrOf(tag, 'points').trim().split(/\s+/)
        .map((p) => { const [x, y] = p.split(',').map(Number); return apply(mat, x as number, y as number); });
      out.push({ kind: 'polygon', pts, filled, width, fillLum, strokeLum });
    } else if (m[1] === 'line') {
      const a = apply(mat, Number(attrOf(tag, 'x1')), Number(attrOf(tag, 'y1')));
      const b = apply(mat, Number(attrOf(tag, 'x2')), Number(attrOf(tag, 'y2')));
      out.push({ kind: 'segments', pts: [a, b], filled: false, width, fillLum, strokeLum });
    } else {
      for (const run of pathPoints(attrOf(tag, 'd'))) {
        out.push({ kind: 'segments', pts: run.map(([x, y]) => apply(mat, x, y)), filled: false, width, fillLum, strokeLum });
      }
    }
  }

  if (handled !== seen) throw new Error('primitiva SVG no reconocida por el rasterizador');
  return out;
}

function insidePolygon(pts: readonly [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i] as [number, number];
    const [xj, yj] = pts[j] as [number, number];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToSegment(x: number, y: number, a: readonly number[], b: readonly number[]): number {
  const [ax, ay] = a as [number, number];
  const [bx, by] = b as [number, number];
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/**
 * Rejilla NxN de GRISES de una escena ya renderizada. 255 = fondo.
 *
 * El trazo se pinta por encima del relleno, así que cuando un punto cae en ambos
 * manda el trazo: es lo que se ve.
 */
export function coverage(svg: string): Uint8Array {
  const shapes = parse(svg);
  const grid = new Uint8Array(N * N).fill(WHITE);

  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const x = ((gx + 0.5) / N) * 100;
      const y = ((gy + 0.5) / N) * 100;

      for (const s of shapes) {
        const onStroke = hitsStroke(s, x, y);
        const inside = !onStroke && s.filled && hitsFill(s, x, y);
        if (!onStroke && !inside) continue;
        grid[gy * N + gx] = onStroke ? s.strokeLum : s.fillLum;
        break;
      }
    }
  }
  return grid;
}

function hitsFill(s: Shape, x: number, y: number): boolean {
  if (s.kind === 'circle') return Math.hypot(x - (s.cx as number), y - (s.cy as number)) <= (s.r as number);
  if (s.kind === 'polygon') return insidePolygon(s.pts as [number, number][], x, y);
  return false;
}

function hitsStroke(s: Shape, x: number, y: number): boolean {
  const tol = s.width / 2 + HALF_CELL;
  if (s.kind === 'circle') {
    return Math.abs(Math.hypot(x - (s.cx as number), y - (s.cy as number)) - (s.r as number)) <= tol;
  }
  const pts = s.pts as [number, number][];
  const closed = s.kind === 'polygon';
  const last = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < last; i++) {
    const a = pts[i] as number[];
    const b = pts[(i + 1) % pts.length] as number[];
    if (distToSegment(x, y, a, b) <= tol) return true;
  }
  return false;
}

/**
 * Intersección sobre unión, generalizada a grises.
 *
 *   |celdas con tinta en AMBAS y con el mismo gris|  /  |celdas con tinta en ALGUNA|
 *
 * El denominador excluye el fondo compartido a propósito. Medir «fracción de
 * celdas que coinciden» sobre la rejilla entera daba 0,99 entre figuras
 * claramente distintas, porque dos figuras pequeñas sobre un lienzo casi todo
 * blanco comparten el 95 % de las celdas sin que eso signifique nada. Es el
 * motivo exacto por el que el doc 11 pedía IoU y no un porcentaje de acierto.
 *
 * La tolerancia de gris es 12 sobre 255: la escala de relleno del motor produce
 * niveles separados unos 56, así que absorbe el ruido del muestreo sin confundir
 * dos rellenos contiguos.
 */
export function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number, y = b[i] as number;
    const ax = x !== WHITE, by = y !== WHITE;
    if (ax || by) union += 1;
    if (ax && by && Math.abs(x - y) <= 12) inter += 1;
  }
  return union === 0 ? 1 : inter / union;
}

/** Celdas con tinta: detecta figuras que salen en blanco. */
export function inkOf(g: Uint8Array): number {
  let n = 0;
  for (const v of g) if (v !== WHITE) n += 1;
  return n;
}
