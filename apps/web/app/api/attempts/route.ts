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

export const dynamic = 'force-dynamic';

/** Tope del formato EPSO. El cliente no decide cuántas opciones hay. */
const MAX_OPTIONS = 5;

interface Body {
  userKey?: string;
  sessionId?: string;
  exerciseId?: string;
  chosenIdx?: number | null;
  latencyMs?: number;
  nChanges?: number;
  abandoned?: boolean;
  positionInSet?: number;
}

export async function POST(req: Request): Promise<NextResponse> {
  const b = (await req.json()) as Body;
  if (typeof b.exerciseId !== 'string') {
    return NextResponse.json({ error: 'exerciseId requerido' }, { status: 400 });
  }

  const raw = typeof b.chosenIdx === 'number' ? b.chosenIdx : null;
  // El índice viene del cliente: fuera de rango corrompería `optionCounts` en las
  // estadísticas del ítem, que es la señal de diagnóstico de los distractores.
  const chosenIdx = raw !== null && Number.isInteger(raw) && raw >= 0 && raw < MAX_OPTIONS ? raw : null;
  const abandoned = b.abandoned === true || chosenIdx === null;

  const r = reveal(b.exerciseId, chosenIdx ?? -1, 0, 0);
  if (r === null) return NextResponse.json({ error: 'ejercicio desconocido' }, { status: 404 });

  const errorLabel = r.correct || chosenIdx === null ? null : errorLabelOf(b.exerciseId, chosenIdx);

  const { theta, expected } = recordAttempt(getDb(), {
    userKey: b.userKey ?? 'anon',
    sessionId: b.sessionId ?? 'sess',
    exerciseId: b.exerciseId,
    chosenIdx,
    isCorrect: abandoned ? null : r.correct,
    latencyMs: b.latencyMs ?? null,
    nChanges: b.nChanges ?? 0,
    abandoned,
    errorLabel,
    positionInSet: b.positionInSet ?? null,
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
