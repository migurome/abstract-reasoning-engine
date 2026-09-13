/**
 * La CLI como función pura de (argumentos, entorno) → código de salida.
 *
 * Todo el efecto —escribir en stdout, leer y escribir ficheros, preguntar a git—
 * entra por `Io`. Así los tests ejercitan la CLI entera, incluidos los errores de
 * uso y la negativa a exportar con el árbol sucio, sin tocar el disco ni lanzar
 * procesos. `main.ts` sólo conecta `Io` con Node.
 */

import {
  allFamilies, DEFAULT_CONFIG, generate, type FamilyId, type GenConfig,
} from '@are/engine';

import {
  buildBank, ContractError, DEFAULT_EXPORT, DEFAULT_FIGURE_SIZE, toBankQuestion, type ExportOptions,
} from './bank.js';
import type { BankEngine, Strictness } from './contract.js';
import { MANIFEST } from './manifest.js';
import { validateBank } from './validate.js';

export interface Io {
  out(text: string): void;
  err(line: string): void;
  /** Resuelve una ruta relativa desde donde el usuario lanzó la orden. */
  resolvePath(path: string): string;
  readFile(path: string): string;
  /** Escribe creando los directorios que falten. */
  writeFile(path: string, data: string): void;
  engine(): BankEngine;
}

export const EXIT = { OK: 0, CONTRACT: 1, USAGE: 2, REJECTED: 3, INTERNAL: 4 } as const;

interface Outcome {
  readonly exit: number;
  readonly body: unknown;
}

class UsageError extends Error {}

interface Parsed {
  readonly positional: readonly string[];
  readonly values: ReadonlyMap<string, string>;
  readonly booleans: ReadonlySet<string>;
}

/** El analizador sale del manifiesto: lo que el manifiesto anuncia es exactamente lo que se acepta. */
function parse(command: string, args: readonly string[]): Parsed {
  const spec = MANIFEST.commands.find((c) => c.name === command);
  if (spec === undefined) {
    throw new UsageError(`orden desconocida «${command}». Órdenes: ${MANIFEST.commands.map((c) => c.name).join(', ')}`);
  }
  const byKind = (k: string): string[] => spec.options.filter((o) => o.kind === k).map((o) => o.name);
  const valueNames = byKind('value');
  const booleanNames = byKind('boolean');
  const positionalNames = byKind('positional');

  const positional: string[] = [];
  const values = new Map<string, string>();
  const booleans = new Set<string>();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const eq = arg.indexOf('=');
    const name = eq < 0 ? arg.slice(2) : arg.slice(2, eq);
    if (booleanNames.includes(name)) {
      if (eq >= 0) throw new UsageError(`--${name} no admite valor`);
      booleans.add(name);
      continue;
    }
    if (!valueNames.includes(name)) throw new UsageError(`opción desconocida --${name} para «${command}»`);
    const value = eq >= 0 ? arg.slice(eq + 1) : args[i + 1];
    if (value === undefined || (eq < 0 && value.startsWith('--'))) throw new UsageError(`--${name} necesita un valor`);
    if (eq < 0) i += 1;
    values.set(name, value);
  }

  if (positional.length > positionalNames.length) {
    throw new UsageError(`«${command}» no admite el argumento «${positional[positionalNames.length]}»`);
  }
  for (const o of spec.options) {
    if (!o.required) continue;
    const present = o.kind === 'positional'
      ? positional.length > positionalNames.indexOf(o.name)
      : o.kind === 'value' ? values.has(o.name) : booleans.has(o.name);
    if (!present) throw new UsageError(`falta ${o.kind === 'positional' ? `el argumento <${o.name}>` : `--${o.name}`} en «${command}»`);
  }
  return { positional, values, booleans };
}

function int(p: Parsed, name: string, fallback: number, min: number, max: number): number {
  const raw = p.values.get(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new UsageError(`--${name} debe ser un entero entre ${min} y ${max}, no «${raw}»`);
  }
  return n;
}

function family(raw: string): FamilyId {
  const ids = allFamilies().map((f) => f.id);
  if (!(ids as readonly string[]).includes(raw)) {
    throw new UsageError(`familia desconocida «${raw}». Familias: ${ids.join(', ')}`);
  }
  return raw as FamilyId;
}

function strictness(p: Parsed, fallback: Strictness): Strictness {
  const raw = p.values.get('strictness') ?? fallback;
  if (raw !== 'draft' && raw !== 'normal' && raw !== 'exam') {
    throw new UsageError(`--strictness debe ser draft, normal o exam, no «${raw}»`);
  }
  return raw;
}

function failure(exit: number, code: string, message: string, extra: object = {}): Outcome {
  return { exit, body: { ok: false, error: { code, message }, ...extra } };
}

// ─── Órdenes ────────────────────────────────────────────────────────────────

function cmdFamilies(): Outcome {
  return {
    exit: EXIT.OK,
    body: {
      ok: true,
      families: allFamilies().map((f) => ({
        id: f.id,
        label: f.label,
        prompt: f.prompt(),
        questionKind: f.questionKind ?? 'complete',
        programKind: f.programKind ?? 'serial',
        optionCount: f.optionCount,
      })),
    },
  };
}

function cmdGenerate(p: Parsed): Outcome {
  const config: GenConfig = {
    ...DEFAULT_CONFIG,
    family: family(p.values.get('family') as string),
    targetDifficulty: int(p, 'difficulty', 5, 1, 10),
    strictness: strictness(p, 'exam'),
  };
  const size = int(p, 'figure-size', DEFAULT_FIGURE_SIZE, 16, 1024);
  const r = generate(p.values.get('seed') as string, config);
  if (!r.ok) {
    return {
      exit: EXIT.REJECTED,
      body: { ok: false, rejected: { reason: r.reason, detail: r.detail ?? null } },
    };
  }
  // Un ejercicio suelto conserva la posición de clave que eligió el motor: el
  // cupo de letras sólo tiene sentido sobre un banco.
  return { exit: EXIT.OK, body: { ok: true, question: toBankQuestion(r.value, r.value.keyIndex, size) } };
}

function cmdExport(p: Parsed, io: Io): Outcome {
  const listed = p.values.get('families');
  const opts: ExportOptions = {
    seed: p.values.get('seed') ?? DEFAULT_EXPORT.seed,
    perFamily: int(p, 'per-family', DEFAULT_EXPORT.perFamily, 1, 500),
    families: listed === undefined
      ? DEFAULT_EXPORT.families
      : [...new Set(listed.split(',').map((s) => family(s.trim())))],
    strictness: strictness(p, DEFAULT_EXPORT.strictness),
    budget: int(p, 'budget', DEFAULT_EXPORT.budget, 10, 1_000_000),
    figureSize: int(p, 'figure-size', DEFAULT_EXPORT.figureSize, 16, 1024),
  };

  const engine = io.engine();
  if (engine.dirty && !p.booleans.has('allow-dirty')) {
    return failure(EXIT.CONTRACT, 'DIRTY_TREE',
      'El árbol del motor tiene cambios sin commitear: el banco no se podría reproducir desde su commit. '
      + 'Commitea, o repite con --allow-dirty si es sólo una prueba.', { engine });
  }

  const { bank, report } = buildBank(opts, engine, (line) => { io.err(line); });

  // Se valida lo que se va a ESCRIBIR, releído como JSON, no el objeto en memoria.
  const { issues } = validateBank(JSON.parse(JSON.stringify(bank)));
  if (issues.length > 0) {
    return failure(EXIT.CONTRACT, 'CONTRACT', 'El banco generado incumple el contrato; no se escribe.', { issues, report });
  }

  const out = p.values.get('out') as string;
  const target = /\.json$/i.test(out) ? out : `${out.replace(/[\\/]+$/, '')}/epso-bank.json`;
  const file = io.resolvePath(target);
  const data = `${JSON.stringify(bank, null, 2)}\n`;
  io.writeFile(file, data);
  return {
    exit: EXIT.OK,
    body: { ok: true, file, bytes: new TextEncoder().encode(data).length, engine, report },
  };
}

function cmdValidate(p: Parsed, io: Io): Outcome {
  const file = io.resolvePath(p.positional[0] as string);
  let text: string;
  try {
    text = io.readFile(file);
  } catch (err) {
    return failure(EXIT.USAGE, 'READ', `no se puede leer ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return failure(EXIT.CONTRACT, 'INVALID_JSON', `${file} no es JSON válido: ${err instanceof Error ? err.message : String(err)}`);
  }
  const deep = p.booleans.has('deep');
  const { issues, questions } = validateBank(data, { deep });
  return {
    exit: issues.length === 0 ? EXIT.OK : EXIT.CONTRACT,
    body: { ok: issues.length === 0, file, questions, deep, issues },
  };
}

// ─── Entrada ────────────────────────────────────────────────────────────────

export function run(argv: readonly string[], io: Io): number {
  const [command, ...rest] = argv;
  let outcome: Outcome;
  try {
    if (command === undefined) {
      throw new UsageError('falta la orden. Usa «manifest» para ver cuáles hay.');
    } else if (command === 'help' || command === '--help' || command === 'manifest') {
      if (command === 'manifest') parse(command, rest);
      outcome = { exit: EXIT.OK, body: MANIFEST };
    } else {
      const p = parse(command, rest);
      switch (command) {
        case 'families': outcome = cmdFamilies(); break;
        case 'generate': outcome = cmdGenerate(p); break;
        case 'export': outcome = cmdExport(p, io); break;
        case 'validate': outcome = cmdValidate(p, io); break;
        default: throw new UsageError(`orden sin implementar «${command}»`);
      }
    }
  } catch (err) {
    if (err instanceof UsageError) {
      outcome = failure(EXIT.USAGE, 'USAGE', err.message, { hint: 'npm run -s are -- manifest' });
    } else if (err instanceof ContractError) {
      outcome = failure(EXIT.CONTRACT, 'CONTRACT', err.message);
    } else {
      throw err;
    }
  }
  io.out(`${JSON.stringify(outcome.body, null, 2)}\n`);
  return outcome.exit;
}
