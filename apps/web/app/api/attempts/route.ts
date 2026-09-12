/**
 * POST /api/attempts
 *
 * Registra un intento con TODO su contexto (habilidad y dificultad del momento,
 * versión del motor, dudas, latencia) y devuelve la corrección con la explicación.
 *
 * La corrección ocurre aquí, en el servidor: el cliente nunca tuvo la respuesta.
 */

import { NextResponse } from 'next/server';
import { ENGINE_VERSION } from '@are/engine';
import { getDb, recordAttempt } from '@are/persistence';
import { errorLabelOf, reveal } from '../../../lib/bank.js';
import { boundedInt, LIMITS, opaqueId } from '../../../lib/input.js';

export const dynamic = 'force-dynamic';

/** Tope del formato EPSO. El cliente no decide cuántas opciones hay. */
const MAX_OPTIONS = 5;

/** Lo que el navegador dice haber hecho. Nada de esto se cree sin comprobar. */
interface Body {
  userKey?: unknown;
  sessionId?: unknown;
  exerciseId?: unknown;
  chosenIdx?: unknown;
  latencyMs?: unknown;
  nChanges?: unknown;
  abandoned?: unknown;
  positionInSet?: unknown;
}

export async function POST(req: Request): Promise<NextResponse> {
  let b: Body;
  try {
    b = (await req.json()) as Body;
  } catch {
    // El error es del cliente: 400. Sin capturarlo, un cuerpo malformado salía
    // como 500 y parecía un fallo del servidor.
    return NextResponse.json({ error: 'cuerpo JSON inválido' }, { status: 400 });
  }

  // `exerciseId` pasa por el mismo saneador que los demás identificadores. Era el
  // ÚNICO que no lo hacía, y justamente el que indexa la base: el resto del cuerpo
  // estaba acotado y éste podía traer una cadena de cualquier tamaño. No había
  // riesgo de inyección —todas las consultas son preparadas— pero sí de guardar lo
  // que el cliente quiera, y la incoherencia invitaba a copiarla.
  const exerciseId = opaqueId(b.exerciseId, '');
  if (exerciseId === '') {
    return NextResponse.json({ error: 'exerciseId requerido' }, { status: 400 });
  }

  const raw = typeof b.chosenIdx === 'number' ? b.chosenIdx : null;
  // El índice viene del cliente: fuera de rango corrompería `optionCounts` en las
  // estadísticas del ítem, que es la señal de diagnóstico de los distractores.
  const chosenIdx = raw !== null && Number.isInteger(raw) && raw >= 0 && raw < MAX_OPTIONS ? raw : null;
  const abandoned = b.abandoned === true || chosenIdx === null;

  const r = reveal(exerciseId, chosenIdx ?? -1, 0, 0);
  if (r === null) return NextResponse.json({ error: 'ejercicio desconocido' }, { status: 404 });

  const errorLabel = r.correct || chosenIdx === null ? null : errorLabelOf(exerciseId, chosenIdx);

  const { theta, expected } = recordAttempt(getDb(), {
    userKey: opaqueId(b.userKey, 'anon'),
    sessionId: opaqueId(b.sessionId, 'sess'),
    exerciseId,
    chosenIdx,
    isCorrect: abandoned ? null : r.correct,
    latencyMs: boundedInt(b.latencyMs, LIMITS.latencyMs),
    nChanges: boundedInt(b.nChanges, LIMITS.nChanges) ?? 0,
    abandoned,
    errorLabel,
    positionInSet: boundedInt(b.positionInSet, LIMITS.positionInSet),
    engineVersion: ENGINE_VERSION,
  });

  // ABANDONAR NO ES CONTESTAR.
  //
  // `reveal` trae la clave y la derivación completa. Devolverlas en un abandono
  // convertía la promesa de `lib/bank.ts` —«la respuesta correcta nunca sale hacia
  // el cliente antes de que el usuario conteste»— en papel mojado: bastaba un POST
  // con `abandoned: true` para obtener el `keyIndex` y las razones sin coste de Elo
  // y de forma repetible, lo justo para volcar el banco entero.
  //
  // Se devuelve sólo lo que el cliente necesita para seguir: su habilidad. Quien
  // abandona puede volver a intentar el ejercicio, que es el comportamiento
  // deseable.
  if (abandoned) {
    return NextResponse.json({
      abandoned: true,
      theta: Math.round(theta),
      expected: Number(expected.toFixed(3)),
    });
  }

  return NextResponse.json({ ...r, theta: Math.round(theta), expected: Number(expected.toFixed(3)) });
}
