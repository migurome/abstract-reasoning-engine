/**
 * La herramienta, vista desde quien la usa: otro agente que sólo conoce el
 * manifiesto y el contrato.
 *
 * Lo que se fija aquí no es «que el código haga lo que hace» sino las promesas
 * que se le han hecho al consumidor (la plataforma EPSO) y que ya condicionan su
 * importador: el contrato se cumple, la verificación profunda caza cualquier
 * manipulación, el reparto de letras está garantizado, la salida es determinista
 * y los errores salen como JSON con el código de salida anunciado.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { allFamilies } from '@are/engine';

import { buildBank, DEFAULT_EXPORT, type ExportOptions, type ExportReport } from '../src/bank.js';
import { difficultyBand, OPTION_IDS, type Bank, type BankEngine } from '../src/contract.js';
import { MANIFEST } from '../src/manifest.js';
import { EXIT, run, type Io } from '../src/run.js';
import { svgIssues, validateBank } from '../src/validate.js';

const CLEAN: BankEngine = { version: 'test', commit: 'abc123', dirty: false };
const FAMILIES = allFamilies().map((f) => f.id);

/** Un banco pequeño que cubre TODAS las familias: las promesas valen para cada una. */
const SMALL: ExportOptions = {
  ...DEFAULT_EXPORT, seed: 'test', perFamily: 3, budget: 60, strictness: 'normal', families: FAMILIES,
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };
const copy = (b: Bank): Mutable<Bank> => JSON.parse(JSON.stringify(b)) as Mutable<Bank>;

let bank: Bank;
let report: ExportReport;

beforeAll(() => {
  ({ bank, report } = buildBank(SMALL, CLEAN));
});

/** Una E/S en memoria: la CLI entera sin disco ni procesos. */
function memoryIo(engine: BankEngine = CLEAN): Io & { stdout: string[]; files: Map<string, string> } {
  const stdout: string[] = [];
  const files = new Map<string, string>();
  return {
    stdout,
    files,
    out: (t) => { stdout.push(t); },
    err: () => {},
    resolvePath: (p) => `/mem/${p}`,
    readFile: (p) => {
      const f = files.get(p);
      if (f === undefined) throw new Error('no existe');
      return f;
    },
    writeFile: (p, d) => { files.set(p, d); },
    engine: () => engine,
  };
}

function json(io: { stdout: string[] }): Record<string, unknown> {
  expect(io.stdout, 'stdout debe llevar exactamente un documento').toHaveLength(1);
  return JSON.parse(io.stdout[0] as string) as Record<string, unknown>;
}

describe('el banco', () => {
  it('C1 · recién exportado cumple el contrato que exige la plataforma', () => {
    expect(validateBank(copy(bank)).issues).toEqual([]);
    expect(new Set(bank.questions.map((q) => q.provenance.family)), 'falta alguna familia').toEqual(new Set(FAMILIES));
  });

  it('C2 · cada pregunta se regenera IDÉNTICA desde su procedencia, en todas las familias', () => {
    // Lo que hace posible `--deep`, y no estaba garantizado: la iluminación saca
    // ejercicios de programas MUTADOS, y el programa viaja serializado en JSON.
    expect(validateBank(copy(bank), { deep: true }).issues).toEqual([]);
  });

  it('C3 · la misma orden da los mismos bytes', () => {
    const opts: ExportOptions = { ...SMALL, families: ['series', 'odd_one_out'], budget: 40 };
    const a = JSON.stringify(buildBank(opts, CLEAN).bank);
    const b = JSON.stringify(buildBank(opts, CLEAN).bank);
    expect(a === b, 'dos exports iguales dieron ficheros distintos').toBe(true);
  });

  it('C4 · la letra correcta está repartida: difieren como mucho en una, en el banco y en cada familia', () => {
    const spread = (qs: Bank['questions']): number => {
      const n = OPTION_IDS.map((_, j) => qs.filter((q) => q.options[j]?.isCorrect).length);
      return Math.max(...n) - Math.min(...n);
    };
    expect(spread(bank.questions)).toBeLessThanOrEqual(1);
    for (const f of FAMILIES) {
      const own = bank.questions.filter((q) => q.provenance.family === f);
      // Con menos preguntas que letras la diferencia mínima posible ya es 1.
      expect(spread(own), `familia ${f}`).toBeLessThanOrEqual(1);
    }
    expect(Object.values(report.letters).reduce((a, b) => a + b, 0)).toBe(bank.questions.length);
  });

  it('C5 · la banda de dificultad corta en 3 y 7', () => {
    expect([1, 3, 4, 7, 8, 10].map(difficultyBand)).toEqual(['easy', 'easy', 'medium', 'medium', 'hard', 'hard']);
  });

  it('C6 · el informe declara el déficit en vez de rellenar', () => {
    for (const f of report.families) {
      expect(f.selected + f.shortfall, f.family).toBe(SMALL.perFamily);
      expect(bank.questions.filter((q) => q.provenance.family === f.family)).toHaveLength(f.selected);
    }
  });
});

describe('la verificación caza la manipulación', () => {
  const first = (): Mutable<Bank> => copy(bank);

  it('M1 · cambiar cuál es la correcta: la forma es válida, la verificación profunda no', () => {
    const b = first();
    const q = b.questions[0]!;
    const k = q.options.findIndex((o) => o.isCorrect);
    const other = (k + 1) % OPTION_IDS.length;
    q.options[k]!.isCorrect = false;
    q.options[other]!.isCorrect = true;
    expect(validateBank(b).issues.filter((i) => i.where.startsWith('pregunta 0'))).toEqual([]);
    const deep = validateBank(b, { deep: true }).issues;
    expect(deep.some((i) => i.where.startsWith('pregunta 0'))).toBe(true);
  });

  it('M2 · retocar una explicación: la verificación profunda dice dónde', () => {
    const b = first();
    b.questions[1]!.options[2]!.explanation = { es: 'Otra cosa.', en: 'Something else.' };
    const deep = validateBank(b, { deep: true }).issues;
    expect(deep.map((i) => i.problem).join(' ')).toContain('options[2].explanation');
  });

  it('M3 · un SVG con contenido activo no pasa ni la forma', () => {
    const b = first();
    b.questions[0]!.options[0]!.figure = b.questions[0]!.options[0]!.figure.replace('<svg', '<svg onload="x()"');
    expect(validateBank(b).issues.some((i) => i.problem.includes('on*'))).toBe(true);
  });

  it('M4 · un idioma vacío no pasa', () => {
    const b = first();
    b.questions[0]!.prompt = { es: b.questions[0]!.prompt.es, en: ' ' };
    expect(validateBank(b).issues.some((i) => i.problem.includes("vacío en 'en'"))).toBe(true);
  });

  it('M5 · una pregunta duplicada no pasa', () => {
    const b = first();
    b.questions.push(b.questions[0]!);
    expect(validateBank(b).issues.some((i) => i.problem.includes('id repetido'))).toBe(true);
  });

  it('M6 · la correcta siempre en la A no pasa', () => {
    const b = first();
    for (const q of b.questions) q.options.forEach((o, j) => { o.isCorrect = j === 0; });
    const problems = validateBank(b).issues.map((i) => i.problem);
    expect(problems.some((p) => p.includes('la letra A es la correcta'))).toBe(true);
    expect(problems.some((p) => p.includes('la letra B nunca es la correcta'))).toBe(true);
  });

  it('M8 · un SVG que no es XML bien formado no pasa, aunque no tenga nada peligroso', () => {
    // El defecto que cazó la plataforma: un atributo repetido. El SVG no llevaba
    // script ni referencias externas, y aun así ningún navegador lo pintaba.
    const b = first();
    const q = b.questions[0]!;
    q.options[1]!.figure = q.options[1]!.figure.replace('<rect ', '<rect fill="#000000" ');
    expect(validateBank(b).issues.some((i) => i.problem.includes('atributo fill duplicado'))).toBe(true);
  });

  it('M7 · lo que pinta el motor es SVG admisible; lo peligroso, no', () => {
    const figures = bank.questions.flatMap((q) => [
      ...q.options.map((o) => o.figure),
      ...q.board.rows.flat().filter((c): c is string => c !== null),
    ]);
    expect(figures.flatMap(svgIssues)).toEqual([]);
    expect(svgIssues('<svg viewBox="0 0 1 1"><script>x</script></svg>')).toContain('contiene <script>');
    expect(svgIssues('<svg viewBox="0 0 1 1"><image href="http://x/y.png"/></svg>').join()).toContain('referencia externa');
    expect(svgIssues('<svg width="10"></svg>')).toContain('sin viewBox');
  });
});

describe('la CLI', () => {
  it('L1 · el manifiesto describe exactamente las órdenes que existen', () => {
    const io = memoryIo();
    expect(run(['manifest'], io)).toBe(EXIT.OK);
    const m = json(io);
    expect((m['commands'] as { name: string }[]).map((c) => c.name))
      .toEqual(['manifest', 'families', 'generate', 'export', 'validate']);
  });

  it('L2 · families lista el registro, con los dos idiomas', () => {
    const io = memoryIo();
    expect(run(['families'], io)).toBe(EXIT.OK);
    const fams = json(io)['families'] as { id: string; label: { es: string; en: string }; prompt: { es: string; en: string } }[];
    expect(fams.map((f) => f.id)).toEqual(FAMILIES);
    for (const f of fams) {
      for (const t of [f.label, f.prompt]) expect(t.es.trim() && t.en.trim(), f.id).toBeTruthy();
    }
  });

  it('L3 · generate devuelve una pregunta válida, o un rechazo con salida 3', () => {
    let accepted = 0;
    for (let i = 0; i < 12 && accepted === 0; i++) {
      const io = memoryIo();
      const code = run(['generate', '--family', 'grid2x2', '--seed', `cli:${i}`, '--strictness', 'normal'], io);
      const body = json(io);
      expect([EXIT.OK, EXIT.REJECTED]).toContain(code);
      if (code === EXIT.REJECTED) {
        expect((body['rejected'] as { reason: string }).reason).toBeTruthy();
        continue;
      }
      accepted += 1;
      const single = { ...copy(bank), questions: [body['question']] };
      expect(validateBank(single, { deep: true }).issues).toEqual([]);
    }
    expect(accepted, 'ninguna de 12 seeds dio un ejercicio').toBeGreaterThan(0);
  });

  it('L4 · los errores de uso salen como JSON con salida 2, y no se adivina nada', () => {
    const cases: string[][] = [
      [],
      ['nope'],
      ['generate', '--family', 'series'],                       // falta --seed
      ['generate', '--family', 'nope', '--seed', 'x'],          // familia desconocida
      ['generate', '--family', 'series', '--seed', 'x', '--difficulty', '11'],
      ['generate', '--family', 'series', '--seed', 'x', '--sed', 'y'], // errata
      ['export', '--out', 'x', '--strictness', 'extreme'],
      ['validate'],
      ['validate', 'a.json', 'b.json'],
      ['families', '--deep'],
    ];
    for (const argv of cases) {
      const io = memoryIo();
      expect(run(argv, io), argv.join(' ')).toBe(EXIT.USAGE);
      expect((json(io)['error'] as { code: string }).code, argv.join(' ')).toBe('USAGE');
    }
  });

  it('L5 · export se niega a escribir con el árbol sucio', () => {
    const io = memoryIo({ ...CLEAN, dirty: true });
    expect(run(['export', '--out', 'banco', '--families', 'odd_one_out', '--budget', '20'], io)).toBe(EXIT.CONTRACT);
    expect((json(io)['error'] as { code: string }).code).toBe('DIRTY_TREE');
    expect(io.files.size).toBe(0);
  });

  it('L6 · export escribe un fichero que validate --deep da por bueno', () => {
    const io = memoryIo();
    const argv = ['export', '--out', 'banco', '--families', 'odd_one_out,series', '--per-family', '2',
      '--budget', '40', '--strictness', 'normal'];
    expect(run(argv, io)).toBe(EXIT.OK);
    const body = json(io);
    expect(body['file']).toBe('/mem/banco/epso-bank.json');
    expect(io.files.has('/mem/banco/epso-bank.json')).toBe(true);

    const check = memoryIo();
    for (const [k, v] of io.files) check.files.set(k, v);
    expect(run(['validate', 'banco/epso-bank.json', '--deep'], check)).toBe(EXIT.OK);
    expect(json(check)['issues']).toEqual([]);
  });

  it('L7 · validate de un fichero manipulado sale con 1 y lista las incidencias', () => {
    const io = memoryIo();
    const b = copy(bank);
    b.questions[0]!.options[0]!.text = { es: '', en: 'Figure A' };
    io.files.set('/mem/b.json', JSON.stringify(b));
    expect(run(['validate', 'b.json'], io)).toBe(EXIT.CONTRACT);
    expect((json(io)['issues'] as unknown[]).length).toBeGreaterThan(0);
  });
});

it('el manifiesto no anuncia valores por defecto distintos de los reales', () => {
  const exp = MANIFEST.commands.find((c) => c.name === 'export')!;
  const def = (n: string): unknown => exp.options.find((o) => o.name === n)?.default;
  expect(def('per-family')).toBe(DEFAULT_EXPORT.perFamily);
  expect(def('budget')).toBe(DEFAULT_EXPORT.budget);
  expect(def('strictness')).toBe(DEFAULT_EXPORT.strictness);
  expect(def('seed')).toBe(DEFAULT_EXPORT.seed);
});
