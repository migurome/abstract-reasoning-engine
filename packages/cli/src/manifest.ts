/**
 * Descripción de la herramienta legible por máquina.
 *
 * Existe para que otro agente pueda usar este proyecto SIN leer su código: una
 * llamada a `manifest` le dice qué órdenes hay, qué opciones admite cada una, qué
 * devuelve y qué significa cada código de salida.
 *
 * Y no es sólo documentación: `run.ts` construye su analizador de argumentos A
 * PARTIR DE ESTE OBJETO. Una opción que aparezca aquí es una opción que se
 * acepta, y una que no aparezca se rechaza. Si el manifiesto y el analizador
 * fueran dos listas, el manifiesto podría mentir, que es lo único que un
 * manifiesto no puede permitirse.
 */

import { ENGINE_VERSION } from '@are/engine';

import { DEFAULT_EXPORT, DEFAULT_FIGURE_SIZE } from './bank.js';
import { FORMAT_VERSION, LETTER_SHARE_LIMIT } from './contract.js';

export interface OptionSpec {
  readonly name: string;
  /** `value`: --nombre valor · `boolean`: --nombre · `positional`: argumento suelto. */
  readonly kind: 'value' | 'boolean' | 'positional';
  readonly required: boolean;
  readonly default?: string | number | boolean;
  readonly description: string;
}

export interface CommandSpec {
  readonly name: string;
  readonly summary: string;
  readonly options: readonly OptionSpec[];
  readonly output: string;
  readonly example: string;
}

const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'manifest',
    summary: 'Describe la herramienta: órdenes, opciones, salidas y códigos de salida.',
    options: [],
    output: 'Este mismo objeto.',
    example: 'npm run -s are -- manifest',
  },
  {
    name: 'families',
    summary: 'Lista las familias de ejercicios que sabe generar el motor.',
    options: [],
    output: '{ ok, families: [{ id, label{es,en}, prompt{es,en}, questionKind, programKind, optionCount }] }',
    example: 'npm run -s are -- families',
  },
  {
    name: 'generate',
    summary: 'Genera y valida UN ejercicio y lo devuelve con la forma de pregunta del banco. '
      + 'Rechazar una seed es lo normal (50–70 %): prueba otra.',
    options: [
      { name: 'family', kind: 'value', required: true, description: 'Id de familia (ver `families`).' },
      { name: 'seed', kind: 'value', required: true, description: 'Cualquier cadena. La misma seed da el mismo ejercicio.' },
      { name: 'difficulty', kind: 'value', required: false, default: 5, description: 'Dificultad objetivo, entero 1–10.' },
      { name: 'strictness', kind: 'value', required: false, default: 'exam', description: 'draft | normal | exam.' },
      { name: 'figure-size', kind: 'value', required: false, default: DEFAULT_FIGURE_SIZE, description: 'Tamaño en píxeles de casillas y figuras.' },
    ],
    output: '{ ok: true, question } · o, si el motor rechaza la seed, { ok: false, rejected: { reason, detail } } con salida 3.',
    example: 'npm run -s are -- generate --family grid3x3 --seed prueba:1 --strictness normal',
  },
  {
    name: 'export',
    summary: 'Genera el banco completo por iluminación, lo valida y lo escribe. Se niega a escribir '
      + 'si el árbol del motor tiene cambios sin commitear, salvo --allow-dirty.',
    options: [
      { name: 'out', kind: 'value', required: true, description: 'Fichero .json, o directorio (se escribe epso-bank.json dentro). Relativo a donde se lanzó npm.' },
      { name: 'seed', kind: 'value', required: false, default: DEFAULT_EXPORT.seed, description: 'Semilla base. Mismos argumentos + mismo commit = mismos bytes.' },
      { name: 'per-family', kind: 'value', required: false, default: DEFAULT_EXPORT.perFamily, description: 'Preguntas por familia. Si una familia no llega, el informe lo dice (shortfall); no se baja el rigor.' },
      { name: 'families', kind: 'value', required: false, default: 'todas', description: 'Lista separada por comas.' },
      { name: 'strictness', kind: 'value', required: false, default: DEFAULT_EXPORT.strictness, description: 'draft | normal | exam.' },
      { name: 'budget', kind: 'value', required: false, default: DEFAULT_EXPORT.budget, description: 'Evaluaciones por familia. Es el coste: setgrid tarda ~25 s con 300.' },
      { name: 'figure-size', kind: 'value', required: false, default: DEFAULT_EXPORT.figureSize, description: 'Tamaño en píxeles de casillas y figuras.' },
      { name: 'allow-dirty', kind: 'boolean', required: false, default: false, description: 'Escribir aunque el árbol tenga cambios: el banco no será reproducible desde su commit.' },
    ],
    output: '{ ok: true, file, bytes, engine, report: { questions, families[{family, evaluated, archive, selected, shortfall, cappedBySignature}], letters, difficulty } }. El progreso va por stderr.',
    example: 'npm run -s are -- export --out ../EPSO_Test/platform/src/data/abstract-generated',
  },
  {
    name: 'validate',
    summary: 'Comprueba un banco contra el contrato (lo que exige la plataforma EPSO). Con --deep, '
      + 'regenera cada pregunta desde su procedencia y exige igualdad exacta.',
    options: [
      { name: 'file', kind: 'positional', required: true, description: 'Ruta del banco JSON.' },
      { name: 'deep', kind: 'boolean', required: false, default: false, description: 'Verificación profunda: detecta ediciones a mano y cambios del motor.' },
    ],
    output: '{ ok, file, questions, deep, issues: [{ where, problem }] }. Salida 1 si hay incidencias.',
    example: 'npm run -s are -- validate out/epso-bank.json --deep',
  },
];

export const MANIFEST = {
  tool: 'abstract-reasoning-engine',
  purpose: 'Generador procedimental de ejercicios de razonamiento abstracto (formato EPSO) con '
    + 'validación formal de respuesta única. Produce bancos de preguntas para la plataforma EPSO.',
  invocation: 'npm run -s are -- <orden> [opciones]   (desde la raíz de este repositorio)',
  direct: 'npx vite-node packages/cli/src/main.ts <orden> [opciones]',
  conventions: [
    'stdout lleva SIEMPRE un único documento JSON, también en los errores: { ok: false, error: { code, message } }.',
    'stderr lleva sólo progreso legible por humanos; se puede ignorar.',
    'Las opciones desconocidas son un error (salida 2), no se ignoran.',
    'Todo es determinista: no hay marcas de tiempo ni azar sin semilla.',
    "Los textos visibles van en español e inglés ({ es, en }); nunca uno copiado en el otro.",
  ],
  exitCodes: {
    0: 'correcto',
    1: 'incumple el contrato: validación con incidencias, texto incompleto, o árbol sucio al exportar',
    2: 'uso incorrecto: orden u opción desconocida, valor fuera de rango, fichero ilegible',
    3: 'el motor rechazó la seed (sólo generate): es lo normal, prueba otra',
    4: 'error interno inesperado',
  },
  formatVersion: FORMAT_VERSION,
  engineVersion: ENGINE_VERSION,
  letterShareLimit: LETTER_SHARE_LIMIT,
  contract: 'packages/cli/src/contract.ts',
  docs: 'docs/14-herramienta-para-agentes.md',
  commands: COMMANDS,
} as const;
