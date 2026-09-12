/**
 * POST /api/reviews — guarda el veredicto de un revisor humano.
 *
 * Un veredicto descalificatorio (ambiguo, error lógico, defecto visual) pone el
 * ítem en cuarentena de inmediato: el feedback humano no es una encuesta, es una
 * palanca de control (doc 09).
 *
 * ── LO QUE ESO EXPONE, DICHO POR DELANTE ────────────────────────────────────
 *
 * Si retirar un ítem es una palanca de control, esta ruta la ofrece **sin
 * autenticar**, y los identificadores son enumerables: `GET /api/exercises` los
 * devuelve y siguen un patrón previsible. Un script corto vacía el banco.
 *
 * El doc 12.4 deja la autenticación fuera del MVP y documenta una consecuencia —
 * que cualquiera puede enviar el `userKey` de otro y envenenar su habilidad—, pero
 * no ésta, que es más fuerte: envenenar la habilidad propia degrada un dato de un
 * usuario; retirar ítems degrada el producto para todos.
 *
 * Lo que se hace aquí, que es lo proporcionado sin inventarse un sistema de
 * identidad que el MVP no tiene:
 *
 *   · La reseña se guarda SIEMPRE. Recoger una opinión no tiene riesgo.
 *   · La RETIRADA exige el token de `ADMIN_TOKEN` **cuando esa variable está
 *     configurada**. Sin configurar, se comporta como antes para no romper el uso
 *     local, y eso es una decisión consciente y no un olvido: en un despliegue
 *     real hay que ponerla.
 *   · La retirada es reversible (`restoreExercise`), que es lo que de verdad baja
 *     la gravedad: un abuso pasa de destructivo a molesto.
 */

import { NextResponse } from 'next/server';
import { getDb, saveReview } from '@are/persistence';
import { boundedText, opaqueId } from '../../../lib/input.js';

export const dynamic = 'force-dynamic';

const VERDICTS = new Set([
  'valid', 'ambiguous', 'too_easy', 'too_hard', 'bad_distractor', 'logic_error', 'visual_defect',
]);

/** Veredictos que retiran el ítem de circulación. */
const DISQUALIFYING = new Set(['ambiguous', 'logic_error', 'visual_defect']);

export async function POST(req: Request): Promise<NextResponse> {
  let b: { exerciseId?: unknown; verdict?: unknown; notes?: unknown; reviewer?: unknown };
  try {
    b = (await req.json()) as typeof b;
  } catch {
    // Un cuerpo malformado es un 400, no un 500: el error es del cliente y la
    // excepción sin capturar convertía el fallo en uno del servidor.
    return NextResponse.json({ error: 'cuerpo JSON inválido' }, { status: 400 });
  }

  const exerciseId = opaqueId(b.exerciseId, '');
  const verdict = typeof b.verdict === 'string' ? b.verdict : '';
  if (exerciseId === '' || !VERDICTS.has(verdict)) {
    return NextResponse.json({ error: 'exerciseId y verdict válidos requeridos' }, { status: 400 });
  }

  // Las notas las escribe una persona y van a la base sin interpretarse, pero sin
  // tope el cliente decide cuánto ocupa una fila.
  const notes = boundedText(b.notes, 2000);
  const reviewer = opaqueId(b.reviewer, 'revisor');

  const required = process.env['ADMIN_TOKEN'] ?? '';
  const provided = req.headers.get('x-admin-token') ?? '';
  const mayQuarantine = required === '' || provided === required;

  saveReview(getDb(), exerciseId, reviewer, verdict, notes, { quarantine: mayQuarantine });

  return NextResponse.json({
    ok: true,
    quarantined: mayQuarantine && DISQUALIFYING.has(verdict),
    // Un `valid` sobre un ítem retirado lo devuelve a circulación: es la vuelta
    // atrás de la palanca, y la cola de revisión ya pone los retirados primero.
    restorable: mayQuarantine && verdict === 'valid',
    // Se dice cuándo NO se ha retirado, en vez de devolver `ok` y callar: un
    // revisor que marca «ambiguo» y ve que el ítem sigue publicado merece saberlo.
    note: mayQuarantine ? undefined : 'la reseña se ha guardado pero la retirada exige token de administración',
  });
}
