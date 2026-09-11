/**
 * GET /api/exercises?userKey=...&exclude=id1,id2
 *
 * Devuelve el siguiente ejercicio para el usuario, elegido por proximidad de Elo:
 * el ítem más informativo es el de dificultad más próxima a la habilidad estimada
 * (doc 10.2). Es una fórmula cerrada; no hace falta aprendizaje por refuerzo.
 */

import { NextResponse } from 'next/server';
import { getAbility, getDb, pickForAbility } from '@are/persistence';
import { ensureBank, toPracticeDTO } from '../../../lib/bank.js';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<NextResponse> {
  const url = new URL(req.url);
  const userKey = url.searchParams.get('userKey') ?? 'anon';
  const exclude = (url.searchParams.get('exclude') ?? '').split(',').filter(Boolean);

  ensureBank();
  const d = getDb();
  const { theta, n } = getAbility(d, userKey);

  const found = pickForAbility(d, theta, exclude, 1);
  if (found.length === 0) {
    return NextResponse.json({ done: true, theta, attempts: n });
  }

  return NextResponse.json({
    done: false,
    theta: Math.round(theta),
    attempts: n,
    exercise: toPracticeDTO(found[0]!),
  });
}
