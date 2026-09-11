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

  const chosenIdx = typeof b.chosenIdx === 'number' ? b.chosenIdx : null;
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

  return NextResponse.json({ ...r, theta: Math.round(theta), expected: Number(expected.toFixed(3)) });
}
