/**
 * POST /api/reviews — guarda el veredicto de un revisor humano.
 *
 * Un veredicto descalificatorio (ambiguo, error lógico, defecto visual) pone el
 * ítem en cuarentena de inmediato: el feedback humano no es una encuesta, es una
 * palanca de control (doc 09).
 */

import { NextResponse } from 'next/server';
import { getDb, saveReview } from '@are/persistence';

export const dynamic = 'force-dynamic';

const VERDICTS = new Set([
  'valid', 'ambiguous', 'too_easy', 'too_hard', 'bad_distractor', 'logic_error', 'visual_defect',
]);

export async function POST(req: Request): Promise<NextResponse> {
  const b = (await req.json()) as { exerciseId?: string; verdict?: string; notes?: string; reviewer?: string };
  if (typeof b.exerciseId !== 'string' || typeof b.verdict !== 'string' || !VERDICTS.has(b.verdict)) {
    return NextResponse.json({ error: 'exerciseId y verdict válidos requeridos' }, { status: 400 });
  }
  saveReview(getDb(), b.exerciseId, b.reviewer ?? 'revisor', b.verdict, b.notes ?? null);
  return NextResponse.json({ ok: true });
}
