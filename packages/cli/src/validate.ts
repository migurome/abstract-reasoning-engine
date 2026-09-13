/**
 * El contrato ejecutable del banco.
 *
 * Comprueba lo mismo que exige la plataforma EPSO al importar —para que nada que
 * pase aquí se rechace allí— y, con `deep`, algo que allí no se puede comprobar:
 * que cada pregunta es EXACTAMENTE la que el motor genera desde su procedencia.
 * Eso cubre a la vez un fichero editado a mano, un SVG retocado, una explicación
 * cambiada y un motor que ya no aceptaría el ítem.
 *
 * Nunca lanza por un banco mal formado: devuelve incidencias. Un consumidor
 * automático necesita la lista completa de lo que falla, no la primera excepción.
 */

import {
  canonicalJson, ENGINE_VERSION, generateFrom, type GenConfig, type RuleProgram,
} from '@are/engine';
import { xmlProblems } from '@are/render';

import { ContractError, toBankQuestion } from './bank.js';
import {
  difficultyBand, FORMAT_VERSION, LETTER_SHARE_LIMIT, OPTION_IDS, type BankQuestion,
} from './contract.js';

export interface Issue {
  readonly where: string;
  readonly problem: string;
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function textIssues(v: unknown, where: string): Issue[] {
  if (!isObj(v) || typeof v['es'] !== 'string' || typeof v['en'] !== 'string') {
    return [{ where, problem: 'no es un texto {es, en}' }];
  }
  return (['es', 'en'] as const)
    .filter((L) => (v[L] as string).trim().length === 0)
    .map((L) => ({ where, problem: `vacío en '${L}'` }));
}

/**
 * Lo que la plataforma rechaza de un SVG: se pinta como `<img>` de datos, aislado,
 * pero no por eso se acepta contenido activo ni referencias externas.
 */
export function svgIssues(svg: unknown): string[] {
  if (typeof svg !== 'string') return ['no es una cadena'];
  // Lo primero: que sea XML bien formado. Un SVG con un atributo repetido pasaba
  // todas las demás comprobaciones —y también `--deep`, que regeneraba los mismos
  // bytes rotos— y ningún navegador lo pintaba como imagen.
  const problems: string[] = xmlProblems(svg).map((p) => `XML mal formado: ${p}`);
  if (!/^\s*<svg[\s>]/i.test(svg)) problems.push('no empieza por <svg>');
  if (!/<svg\b[^>]*\sviewBox\s*=/i.test(svg)) problems.push('sin viewBox');
  if (/<script\b/i.test(svg)) problems.push('contiene <script>');
  if (/<foreignObject\b/i.test(svg)) problems.push('contiene <foreignObject>');
  if (/\son[a-z]+\s*=/i.test(svg)) problems.push('contiene un atributo de evento on*');
  for (const m of svg.matchAll(/\s(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) {
    if (!(m[1] ?? '').startsWith('#')) problems.push(`referencia externa «${m[1] ?? ''}»`);
  }
  return problems;
}

/** Primera ruta en la que difieren dos valores JSON, para decir QUÉ se tocó. */
function firstDifference(a: unknown, b: unknown, path = ''): string | null {
  if (canonicalJson(a) === canonicalJson(b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path} (longitud ${b.length}, se esperaba ${a.length})`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (d !== null) return d;
    }
  }
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDifference(a[k], b[k], path === '' ? k : `${path}.${k}`);
      if (d !== null) return d;
    }
  }
  return path === '' ? '(raíz)' : path;
}

function questionIssues(q: unknown, at: string): { issues: Issue[]; correct: number | null } {
  const issues: Issue[] = [];
  const push = (where: string, problem: string): void => { issues.push({ where, problem }); };
  if (!isObj(q)) return { issues: [{ where: at, problem: 'no es un objeto' }], correct: null };

  if (typeof q['id'] !== 'string' || !/^abs-gen-[0-9a-f]+$/.test(q['id'])) push(at, 'id con forma distinta de abs-gen-<hash>');
  if (q['phase'] !== 'reasoning') push(at, `phase «${String(q['phase'])}», se esperaba 'reasoning'`);
  if (q['skill'] !== 'abstract') push(at, `skill «${String(q['skill'])}», se esperaba 'abstract'`);
  if (q['figureOnly'] !== true) push(at, 'figureOnly debe ser true');
  issues.push(...textIssues(q['prompt'], `${at} · enunciado`));

  // Tablero.
  const board = q['board'];
  let cellSize = 0;
  if (!isObj(board)) {
    push(`${at} · tablero`, 'falta el tablero');
  } else {
    cellSize = Number(board['cellSize']);
    if (!Number.isInteger(cellSize) || cellSize <= 0) push(`${at} · tablero`, 'cellSize no es un entero positivo');
    const rows = board['rows'];
    if (!Array.isArray(rows)) {
      push(`${at} · tablero`, 'rows no es una lista');
    } else {
      rows.forEach((row, r) => {
        if (!Array.isArray(row)) { push(`${at} · fila ${r}`, 'no es una lista'); return; }
        row.forEach((cell, c) => {
          if (cell === null) return;
          for (const p of svgIssues(cell)) push(`${at} · casilla ${r},${c}`, p);
        });
      });
      // Un tablero tiene UNA incógnita; el intruso no tiene tablero. Es también
      // una comprobación de la plataforma: lo que pase aquí no debe fallar allí.
      const unknowns = (rows as unknown[][]).flat().filter((cell) => cell === null).length;
      if (rows.length > 0 && unknowns !== 1) {
        push(`${at} · tablero`, `${unknowns} incógnitas; se espera exactamente una (o rows [] en el intruso)`);
      }
    }
  }

  // Opciones.
  let correct: number | null = null;
  const options = q['options'];
  if (!Array.isArray(options) || options.length !== OPTION_IDS.length) {
    push(at, `se esperaban ${OPTION_IDS.length} opciones`);
  } else {
    const flagged: number[] = [];
    options.forEach((o, j) => {
      const where = `${at} · opción ${OPTION_IDS[j] ?? j}`;
      if (!isObj(o)) { push(where, 'no es un objeto'); return; }
      if (o['id'] !== OPTION_IDS[j]) push(where, `id «${String(o['id'])}», se esperaba '${OPTION_IDS[j]}'`);
      if (typeof o['isCorrect'] !== 'boolean') push(where, 'isCorrect no es booleano');
      if (o['isCorrect'] === true) flagged.push(j);
      issues.push(...textIssues(o['text'], `${where} · rótulo`));
      issues.push(...textIssues(o['explanation'], `${where} · explicación`));
      for (const p of svgIssues(o['figure'])) push(`${where} · figura`, p);
    });
    if (flagged.length !== 1) push(at, `${flagged.length} opciones correctas, se espera exactamente 1`);
    else correct = flagged[0] as number;
  }

  // Procedencia y lo que depende de ella.
  const prov = q['provenance'];
  if (!isObj(prov)) {
    push(`${at} · procedencia`, 'falta la procedencia');
  } else {
    if (typeof prov['contentHash'] !== 'string' || q['id'] !== `abs-gen-${prov['contentHash']}`) {
      push(`${at} · procedencia`, 'el id no corresponde a contentHash');
    }
    const d = prov['difficulty'];
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 10) {
      push(`${at} · procedencia`, 'difficulty no es un entero 1–10');
    } else if (q['difficulty'] !== difficultyBand(d)) {
      push(at, `difficulty «${String(q['difficulty'])}» no es la banda de ${d} («${difficultyBand(d)}»)`);
    }
    for (const k of ['family', 'seed', 'engineVersion'] as const) {
      if (typeof prov[k] !== 'string') push(`${at} · procedencia`, `${k} no es una cadena`);
    }
    for (const k of ['config', 'program'] as const) {
      if (!isObj(prov[k])) push(`${at} · procedencia`, `${k} no es un objeto`);
    }
    const tags = q['tags'];
    if (!Array.isArray(tags) || !tags.includes('engine') || !tags.includes(prov['family'])) {
      push(at, "tags debe incluir 'engine' y la familia");
    }
  }

  return { issues, correct };
}

/**
 * Verificación profunda: regenerar la pregunta y exigir que sea idéntica.
 * Sólo se intenta sobre preguntas bien formadas; si no, no hay nada que comparar.
 */
function deepIssues(q: Obj, correct: number, at: string): Issue[] {
  const prov = q['provenance'] as Obj;
  const board = q['board'] as Obj;
  if (prov['engineVersion'] !== ENGINE_VERSION) {
    return [{
      where: at,
      problem: `generada con el motor ${String(prov['engineVersion'])} y éste es ${ENGINE_VERSION}: `
        + 'no se puede verificar, hay que volver a exportar',
    }];
  }

  const r = generateFrom(prov['program'] as unknown as RuleProgram, prov['config'] as unknown as GenConfig, String(prov['seed']));
  if (!r.ok) {
    return [{ where: at, problem: `el motor ya no acepta este ejercicio: ${r.reason}${r.detail === undefined ? '' : ` (${r.detail})`}` }];
  }
  if (r.value.contentHash !== prov['contentHash']) {
    return [{ where: at, problem: `regenerado da contentHash ${r.value.contentHash}, no ${String(prov['contentHash'])}` }];
  }

  let rebuilt: BankQuestion;
  try {
    rebuilt = toBankQuestion(r.value, correct, Number(board['cellSize']));
  } catch (err) {
    return [{ where: at, problem: err instanceof ContractError ? err.message : String(err) }];
  }
  const diff = firstDifference(rebuilt, q);
  return diff === null ? [] : [{ where: at, problem: `no coincide con lo que genera el motor; difiere en ${diff}` }];
}

export function validateBank(input: unknown, opts: { deep?: boolean } = {}): { issues: Issue[]; questions: number } {
  const issues: Issue[] = [];
  if (!isObj(input)) return { issues: [{ where: 'banco', problem: 'no es un objeto JSON' }], questions: 0 };

  if (input['format'] !== FORMAT_VERSION) {
    issues.push({ where: 'banco', problem: `format «${String(input['format'])}», este validador entiende ${FORMAT_VERSION}` });
  }
  const engine = input['engine'];
  if (!isObj(engine) || typeof engine['version'] !== 'string' || typeof engine['dirty'] !== 'boolean') {
    issues.push({ where: 'banco · engine', problem: 'se esperaba {version, commit, dirty}' });
  }
  if (!isObj(input['export'])) issues.push({ where: 'banco · export', problem: 'faltan los argumentos del export' });

  const questions = input['questions'];
  if (!Array.isArray(questions)) {
    issues.push({ where: 'banco', problem: 'questions no es una lista' });
    return { issues, questions: 0 };
  }

  const ids = new Map<string, number>();
  const letters = OPTION_IDS.map(() => 0);
  questions.forEach((q, i) => {
    const id = isObj(q) && typeof q['id'] === 'string' ? q['id'] : `#${i}`;
    const at = `pregunta ${i} (${id})`;
    const prev = ids.get(id);
    if (prev !== undefined) issues.push({ where: at, problem: `id repetido: también es la pregunta ${prev}` });
    else ids.set(id, i);

    const { issues: own, correct } = questionIssues(q, at);
    issues.push(...own);
    if (correct !== null) letters[correct] = (letters[correct] ?? 0) + 1;
    if (opts.deep === true && own.length === 0 && correct !== null) {
      issues.push(...deepIssues(q as Obj, correct, at));
    }
  });

  // Reparto de la letra correcta, sobre el banco entero.
  const total = letters.reduce((a, b) => a + b, 0);
  if (total >= OPTION_IDS.length) {
    letters.forEach((n, j) => {
      const letter = OPTION_IDS[j] as string;
      if (n === 0) issues.push({ where: 'banco', problem: `la letra ${letter} nunca es la correcta` });
      if (n / total >= LETTER_SHARE_LIMIT) {
        issues.push({ where: 'banco', problem: `la letra ${letter} es la correcta en ${n} de ${total} (≥ ${LETTER_SHARE_LIMIT * 100} %)` });
      }
    });
  }

  return { issues, questions: questions.length };
}
