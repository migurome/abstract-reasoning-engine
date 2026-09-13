/**
 * Renderizador SVG determinista (doc 12, fase 3).
 *
 * Una escena estructurada entra, una cadena SVG sale. Sin librerías de dibujo:
 * el marcado es trivial y una librería sólo añadiría no-determinismo y peso.
 *
 * Es el ÚNICO lugar del sistema donde aparecen números en coma flotante. Los
 * índices de retículo se convierten aquí en coordenadas, y nunca vuelven al motor
 * (principio P1).
 */

import {
  FILL, SIZE, STROKE, TONE, ROT_DEG, isFillableKind, slotCount,
  type Glyph, type Item, type Layout, type Scene,
} from '@are/engine';

const VIEW = 100;
const CX = VIEW / 2;
const CY = VIEW / 2;

export interface RenderOptions {
  readonly size?: number;          // píxeles del lado
  readonly showGuides?: boolean;   // corona y radios en layouts `ring`
  readonly frame?: boolean;
}

/** Colores de la paleta EPSO: sólo negro, gris y blanco (doc 00.7). */
const TONE_HEX: Record<string, string> = { white: '#ffffff', gray: '#9aa3ad', black: '#1a1d21' };
const INK = '#1a1d21';

/** Densidad de relleno: mezcla el tono con el blanco del fondo. */
const DENSITY: Record<string, number> = { none: 0, light: 0.25, mid: 0.5, dark: 0.75, solid: 1 };

function mixWithWhite(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const m = (c: number): number => Math.round(255 + (c - 255) * alpha);
  return `#${[m(r), m(g), m(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function fillOf(item: Item): string {
  const fillName = FILL[item.attrs.fill] ?? 'none';
  if (fillName === 'none') return 'none';
  const tone = TONE_HEX[TONE[item.attrs.tone] ?? 'black'] ?? INK;
  return mixWithWhite(tone, DENSITY[fillName] ?? 1);
}

/** Centro del slot dentro del layout, en coordenadas del viewBox. */
function slotCenter(layout: Layout, slot: number): { x: number; y: number } {
  switch (layout.kind) {
    case 'ring': {
      const a = (-90 + (360 / layout.n) * slot) * (Math.PI / 180);
      return { x: CX + 30 * Math.cos(a), y: CY + 30 * Math.sin(a) };
    }
    case 'row':
      return { x: (VIEW / layout.n) * (slot + 0.5), y: CY };
    case 'grid': {
      const r = Math.floor(slot / layout.cols);
      const c = slot % layout.cols;
      return { x: (VIEW / layout.cols) * (c + 0.5), y: (VIEW / layout.rows) * (r + 0.5) };
    }
    case 'free':
      return { x: (VIEW / 12) * ((slot % 12) + 0.5), y: (VIEW / 12) * (Math.floor(slot / 12) + 0.5) };
    case 'stack':
      return { x: CX, y: CY };
  }
}

/**
 * Radio máximo que un layout admite sin que nada se salga del lienzo.
 *
 * Antes el radio era `SIZE[i] * 46`, una constante ajena al layout. Pero en una
 * fila de cinco huecos los centros caen en x = 10 y x = 90, así que un elemento
 * centrado ahí no puede pasar de radio 10 sin salirse: el código dibujaba hasta
 * 34. Medido sobre 4.104 escenas, **el 10,7 % se salía del lienzo** y el
 * navegador las recortaba — el 51 % en layout `row`. La invariante I32 lo
 * prohibía desde el doc 11 y no había ningún test que la comprobara.
 *
 * Todos los glifos caben en el círculo de radio `r` centrado en su hueco, y ni la
 * rotación ni la reflexión cambian eso, así que acotar por el círculo es exacto y
 * no conservador.
 *
 * Se calcula por LAYOUT y no por escena a propósito: si dependiera de los
 * elementos presentes, dos puntos que se acercan al avanzar por la serie
 * encogerían, y eso sería una pista visual falsa que el motor no controla.
 */
const MAX_STROKE = Math.max(...STROKE);

function baseRadius(layout: Layout): number {
  let minEdge = Infinity;
  const n = slotCount(layout);
  for (let s = 0; s < n; s++) {
    const { x, y } = slotCenter(layout, s);
    minEdge = Math.min(minEdge, x, y, VIEW - x, VIEW - y);
  }
  // El trazo se pinta centrado sobre el contorno, así que sobresale sw/2.
  return Math.max(2, Math.min(46, minEdge - MAX_STROKE / 2 - 1));
}

/**
 * Radio de un elemento dentro del margen que el layout permite.
 *
 * El retículo `SIZE` se remapea a la banda [0,30 · base, base] en vez de escalarse
 * desde cero. Escalar desde cero dejaría el tamaño más pequeño en radio 1,4 sobre
 * una fila de cinco huecos: invisible. La banda conserva el ORDEN del canal, que
 * es lo único que el motor necesita que se vea, con una razón de 3,3x entre el
 * mayor y el menor — de sobra para distinguirlos.
 */
const SIZE_FLOOR = 0.30;
const SIZE_MAX = SIZE[SIZE.length - 1] as number;

function radiusOf(item: Item, base: number): number {
  const t = (SIZE[item.attrs.size] ?? SIZE[2] ?? 0.32) / SIZE_MAX;
  return base * (SIZE_FLOOR + (1 - SIZE_FLOOR) * t);
}

function regularPolygon(cx: number, cy: number, r: number, n: number, offsetDeg = -90): string {
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = (offsetDeg + (360 / n) * i) * (Math.PI / 180);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function starPoints(cx: number, cy: number, r: number, n: number): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = (-90 + (360 / (n * 2)) * i) * (Math.PI / 180);
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function glyphMarkup(glyph: Glyph, x: number, y: number, r: number, attrs: string): string {
  const f = (v: number): string => v.toFixed(2);
  switch (glyph.kind) {
    case 'dot':
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.5)}" ${attrs}/>`;
    case 'circle':
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" ${attrs}/>`;
    case 'square': {
      // Medio lado = r/√2, para que la DIAGONAL mida exactamente r. Con 0,8·r la
      // media diagonal salía 1,131·r y un cuadrado girado 45° se comía el margen
      // que `baseRadius` reserva: todos los demás glifos caben en el círculo de
      // radio r, y éste era la excepción silenciosa.
      const h = r * Math.SQRT1_2;
      return `<rect x="${f(x - h)}" y="${f(y - h)}" width="${f(h * 2)}" height="${f(h * 2)}" ${attrs}/>`;
    }
    case 'triangle':
      return `<polygon points="${regularPolygon(x, y, r, 3)}" ${attrs}/>`;
    case 'polygon':
      return `<polygon points="${regularPolygon(x, y, r, glyph.n ?? 5)}" ${attrs}/>`;
    case 'star':
      return `<polygon points="${starPoints(x, y, r, glyph.n ?? 5)}" ${attrs}/>`;
    case 'line':
      return `<line x1="${f(x - r)}" y1="${f(y)}" x2="${f(x + r)}" y2="${f(y)}" ${attrs}/>`;
    case 'arrow':
      return `<path d="M ${f(x - r)} ${f(y)} L ${f(x + r * 0.5)} ${f(y)} M ${f(x + r * 0.5)} ${f(y - r * 0.4)} L ${f(x + r)} ${f(y)} L ${f(x + r * 0.5)} ${f(y + r * 0.4)}" ${attrs}/>`;
    case 'cross':
      return `<path d="M ${f(x - r)} ${f(y)} L ${f(x + r)} ${f(y)} M ${f(x)} ${f(y - r)} L ${f(x)} ${f(y + r)}" ${attrs}/>`;
    case 'arc':
      return `<path d="M ${f(x - r)} ${f(y)} A ${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)}" ${attrs}/>`;
  }
}

function itemMarkup(item: Item, layout: Layout, base: number): string {
  const { x, y } = slotCenter(layout, item.slot);
  const r = radiusOf(item, base);
  const sw = STROKE[item.attrs.stroke] ?? 1;

  const transforms: string[] = [];
  const deg = item.attrs.rot * ROT_DEG;
  if (deg !== 0) transforms.push(`rotate(${deg.toFixed(1)} ${x.toFixed(2)} ${y.toFixed(2)})`);
  if (item.attrs.flip === 1) transforms.push(`translate(${(2 * x).toFixed(2)} 0) scale(-1 1)`);

  // El relleno se decide AQUÍ y una sola vez, con la misma lista de glifos
  // rellenables que usa el modelo canónico. Antes `arrow`, `cross` y `arc`
  // recibían este `fill` y además añadían su propio `fill="none"`: dos atributos
  // con el mismo nombre, que no es XML. Como imagen, ningún navegador pinta ese
  // SVG; como HTML (la web interna) gana el PRIMERO, y un arco con relleno salía
  // relleno, justo lo que el modelo canónico declara invisible.
  const fill = isFillableKind(item.glyph.kind) ? fillOf(item) : 'none';
  const attrs = [
    `fill="${fill}"`,
    `stroke="${INK}"`,
    `stroke-width="${sw}"`,
    'stroke-linecap="round"',
    'stroke-linejoin="round"',
    transforms.length > 0 ? `transform="${transforms.join(' ')}"` : '',
  ].filter(Boolean).join(' ');

  return glyphMarkup(item.glyph, x, y, r, attrs);
}

/** Guías de la corona: el círculo y los radios que aparecen en el material real. */
function guides(layout: Layout): string {
  if (layout.kind !== 'ring') return '';
  const spokes: string[] = [];
  for (let i = 0; i < layout.n; i++) {
    const a = (-90 + (360 / layout.n) * i) * (Math.PI / 180);
    spokes.push(
      `<line x1="${CX}" y1="${CY}" x2="${(CX + 42 * Math.cos(a)).toFixed(2)}" y2="${(CY + 42 * Math.sin(a)).toFixed(2)}"/>`,
    );
  }
  return `<g stroke="#c8ced6" stroke-width="0.9" fill="none">` +
    `<circle cx="${CX}" cy="${CY}" r="42"/>${spokes.join('')}</g>`;
}

/** Escena -> SVG. Determinista: misma escena, misma cadena, byte a byte. */
export function renderScene(scene: Scene, opts: RenderOptions = {}): string {
  const size = opts.size ?? 120;
  const showGuides = opts.showGuides ?? true;
  const frame = opts.frame ?? true;

  // Orden de pintado estable: por slot. Sin esto, dos escenas iguales podrían
  // producir cadenas distintas y romper los golden tests.
  const items = [...scene.items].sort((a, b) => a.slot - b.slot || a.id.localeCompare(b.id));

  const base = baseRadius(scene.layout);
  const body = items.map((it) => itemMarkup(it, scene.layout, base)).join('');
  const border = frame
    ? `<rect x="1" y="1" width="${VIEW - 2}" height="${VIEW - 2}" fill="none" stroke="#2f3742" stroke-width="1.4"/>`
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" ` +
    `width="${size}" height="${size}" role="img">` +
    `<rect width="${VIEW}" height="${VIEW}" fill="#ffffff"/>` +
    (showGuides ? guides(scene.layout) : '') +
    body + border +
    `</svg>`
  );
}

/** Caja de la incógnita. */
export function renderUnknown(size = 120): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" width="${size}" height="${size}" role="img">` +
    `<rect width="${VIEW}" height="${VIEW}" fill="#f4f6f8"/>` +
    `<text x="${CX}" y="${CY + 12}" text-anchor="middle" font-size="38" fill="#8b949e" font-family="system-ui, sans-serif">?</text>` +
    `<rect x="1" y="1" width="${VIEW - 2}" height="${VIEW - 2}" fill="none" stroke="#2f3742" stroke-width="1.4" stroke-dasharray="4 3"/>` +
    `</svg>`
  );
}
