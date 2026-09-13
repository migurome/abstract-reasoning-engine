/**
 * ¿Es XML bien formado? Comprobación estricta y sin dependencias.
 *
 * Existe porque un SVG que no es XML bien formado no se pinta como imagen en
 * ningún navegador, y hasta que la plataforma EPSO lo cazó nada aquí lo comprobaba.
 * El renderizador emitía dos `fill` en `arrow`, `cross` y `arc`: 30 de las 790
 * figuras del primer banco salían en blanco. El test que decía «produce SVG bien
 * formado» contaba `<` y `>`, que es algo que un atributo repetido no altera.
 *
 * Cubre las reglas de buena formación que un generador puede romper:
 *
 *   · un solo elemento raíz, y nada más que espacio fuera de él
 *   · etiquetas equilibradas, cada cierre con su apertura
 *   · atributos separados por espacio, con valor entre comillas y SIN REPETIRSE
 *   · ni `<` dentro de un valor ni `&` que no abra una entidad
 *
 * Y es deliberadamente más estricto que XML en dos cosas que un SVG pintado aquí
 * no necesita: nombres sólo ASCII, y ni DOCTYPE ni CDATA. Un DOCTYPE puede
 * declarar entidades que se expanden al parsear, y eso no debe llegar dentro de
 * un banco que otro sistema va a mostrar.
 */

const NAME = /[A-Za-z_:][-A-Za-z0-9_.:]*/y;
const ENTITY = /&(?:amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);/y;

function isSpace(c: string | undefined): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r';
}

function nameAt(xml: string, at: number): string | null {
  NAME.lastIndex = at;
  return NAME.exec(xml)?.[0] ?? null;
}

function entityProblem(text: string, where: string): string | null {
  for (let k = text.indexOf('&'); k >= 0; k = text.indexOf('&', k + 1)) {
    ENTITY.lastIndex = k;
    if (!ENTITY.test(text)) return `${where}: «&» que no inicia una entidad válida`;
  }
  return null;
}

/** Lista de problemas de buena formación; vacía si el documento es XML bien formado. */
export function xmlProblems(xml: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  let roots = 0;
  let i = 0;

  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const text = lt < 0 ? xml.slice(i) : xml.slice(i, lt);
    if (text.length > 0) {
      if (stack.length === 0) {
        if (text.trim() !== '') out.push('texto fuera del elemento raíz');
      } else {
        const p = entityProblem(text, `texto dentro de <${stack[stack.length - 1]}>`);
        if (p !== null) out.push(p);
      }
    }
    if (lt < 0) break;

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end < 0) { out.push('comentario sin cerrar'); break; }
      i = end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end < 0) { out.push('instrucción de procesamiento sin cerrar'); break; }
      i = end + 2;
      continue;
    }

    if (xml.startsWith('</', lt)) {
      const name = nameAt(xml, lt + 2);
      if (name === null) { out.push(`etiqueta de cierre sin nombre en la posición ${lt}`); break; }
      let j = lt + 2 + name.length;
      while (isSpace(xml[j])) j++;
      if (xml[j] !== '>') { out.push(`</${name}> mal cerrada`); break; }
      const open = stack.pop();
      if (open !== name) {
        out.push(open === undefined ? `</${name}> sin apertura` : `</${name}> cierra <${open}>`);
        break;
      }
      i = j + 1;
      continue;
    }

    // Etiqueta de apertura o vacía.
    const name = nameAt(xml, lt + 1);
    if (name === null) { out.push(`«<» que no abre ninguna etiqueta en la posición ${lt}`); break; }
    if (stack.length === 0) {
      roots += 1;
      if (roots > 1) { out.push('más de un elemento raíz'); break; }
    }

    let j = lt + 1 + name.length;
    const seen = new Set<string>();
    let closed: 'open' | 'empty' | null = null;
    let broken = false;
    while (j < xml.length) {
      const spaced = isSpace(xml[j]);
      while (isSpace(xml[j])) j++;
      if (xml.startsWith('/>', j)) { closed = 'empty'; j += 2; break; }
      if (xml[j] === '>') { closed = 'open'; j += 1; break; }
      if (!spaced) { out.push(`<${name}>: falta espacio antes de un atributo`); broken = true; break; }

      const attr = nameAt(xml, j);
      if (attr === null) { out.push(`<${name}>: atributo mal formado en la posición ${j}`); broken = true; break; }
      j += attr.length;
      while (isSpace(xml[j])) j++;
      if (xml[j] !== '=') { out.push(`<${name}>: el atributo ${attr} no tiene valor`); broken = true; break; }
      j++;
      while (isSpace(xml[j])) j++;
      const quote = xml[j];
      if (quote !== '"' && quote !== "'") {
        out.push(`<${name}>: el valor de ${attr} no va entre comillas`);
        broken = true;
        break;
      }
      const end = xml.indexOf(quote, j + 1);
      if (end < 0) { out.push(`<${name}>: el valor de ${attr} no se cierra`); broken = true; break; }

      const value = xml.slice(j + 1, end);
      if (value.includes('<')) out.push(`<${name}>: «<» dentro del valor de ${attr}`);
      const p = entityProblem(value, `<${name} ${attr}>`);
      if (p !== null) out.push(p);
      if (seen.has(attr)) out.push(`<${name}>: atributo ${attr} duplicado`);
      seen.add(attr);
      j = end + 1;
    }

    if (broken) break;
    if (closed === null) { out.push(`<${name}> sin cerrar`); break; }
    if (closed === 'open') stack.push(name);
    i = j;
  }

  if (out.length === 0 && stack.length > 0) out.push(`sin cerrar: ${stack.map((s) => `<${s}>`).join(' ')}`);
  if (out.length === 0 && roots === 0) out.push('sin elemento raíz');
  return out;
}
