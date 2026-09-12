'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

interface CellDTO { svg: string; isUnknown: boolean }

interface PracticeDTO {
  id: string;
  family: string;
  prompt: string;
  /** El tablero ya viene por filas: series, matriz y analogía usan el mismo render. */
  rows: CellDTO[][];
  options: string[];
  difficulty: number;
  nRules: number;
  elo: number;
}

interface RevealDTO {
  correct: boolean;
  keyIndex: number;
  reasons: { text: string; eliminates: number[] }[];
  whyNot: { option: number; label: string | null; text: string }[];
  theta: number;
  expected: number;
}

/** Identidad anónima estable por navegador: basta para acumular habilidad. */
function userKey(): string {
  if (typeof window === 'undefined') return 'anon';
  let k = window.localStorage.getItem('are.userKey');
  if (k === null) {
    k = `u-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem('are.userKey', k);
  }
  return k;
}

export default function PracticeClient() {
  const [ex, setEx] = useState<PracticeDTO | null>(null);
  const [reveal, setReveal] = useState<RevealDTO | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [theta, setTheta] = useState(1200);
  const [seen, setSeen] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const startedAt = useRef<number>(Date.now());
  const changes = useRef(0);
  const sessionId = useRef(`s-${Math.random().toString(36).slice(2, 10)}`);

  const load = useCallback(async (exclude: string[]) => {
    setReveal(null);
    setChosen(null);
    changes.current = 0;
    const r = await fetch(`/api/exercises?userKey=${userKey()}&exclude=${exclude.join(',')}`);
    const data = (await r.json()) as { done: boolean; theta: number; exercise?: PracticeDTO };
    setTheta(data.theta ?? 1200);
    if (data.done || data.exercise === undefined) { setDone(true); return; }
    setEx(data.exercise);
    startedAt.current = Date.now();
    setElapsed(0);
  }, []);

  useEffect(() => { void load([]); }, [load]);

  // Cronómetro: el formato EPSO da 1 minuto por ítem, y el tiempo es parte del reto.
  useEffect(() => {
    if (reveal !== null || ex === null) return;
    const t = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt.current) / 1000));
    }, 250);
    return () => { window.clearInterval(t); };
  }, [reveal, ex]);

  async function answer(idx: number): Promise<void> {
    if (ex === null || reveal !== null) return;
    setChosen(idx);
    const r = await fetch('/api/attempts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userKey: userKey(),
        sessionId: sessionId.current,
        exerciseId: ex.id,
        chosenIdx: idx,
        latencyMs: Date.now() - startedAt.current,
        nChanges: changes.current,
        positionInSet: seen.length,
      }),
    });
    const data = (await r.json()) as RevealDTO;
    setReveal(data);
    setTheta(data.theta);
    setSeen((s) => [...s, ex.id]);
  }

  if (done) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Se acabó el banco</h2>
        <p className="sub">
          Has resuelto todos los ejercicios disponibles. Habilidad estimada: <b>{theta}</b>.
        </p>
        <p className="small">
          El banco es ampliable sin límite: cada seed nueva produce un ejercicio nuevo y validado.
          Genera más desde el <a href="/studio">laboratorio</a>.
        </p>
      </div>
    );
  }

  if (ex === null) return <div className="card">Cargando…</div>;

  const diffClass = ex.difficulty >= 8 ? 'hard' : ex.difficulty <= 3 ? 'easy' : '';

  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <div className="tags">
            <span className={`t ${diffClass}`}>dificultad {ex.difficulty}/10</span>
            <span className="t">{ex.family}</span>
            <span className="t">{ex.nRules} {ex.nRules === 1 ? 'lógica' : 'lógicas'}</span>
            <span className="t">Elo del ítem {ex.elo}</span>
          </div>
          <div className="tags">
            <span className="t">tu habilidad {theta}</span>
            <span className={`t ${elapsed > 60 ? 'hard' : ''}`}>{elapsed}s</span>
            <span className="t">resueltos {seen.length}</span>
          </div>
        </div>

        <p className="sub" style={{ marginBottom: 12 }}>{ex.prompt}</p>

        {/* El intruso no tiene tablero: sus cinco celdas SON las cinco opciones,
            así que pintarlas arriba sería repetir la pregunta. La vista no
            pregunta de qué familia se trata; le basta con que no vengan filas. */}
        {ex.rows.length > 0 && (
          <div className="boardRows">
            {ex.rows.map((row, r) => (
              <div className="board" key={r}>
                {row.map((cell, c) => (
                  <div key={c} dangerouslySetInnerHTML={{ __html: cell.svg }} />
                ))}
              </div>
            ))}
          </div>
        )}

        <div className="options">
          {ex.options.map((svg, i) => {
            let cls = 'opt';
            if (reveal !== null) {
              if (i === reveal.keyIndex) cls += ' right';
              else if (i === chosen) cls += ' wrong';
            }
            return (
              <button
                key={i}
                className={cls}
                disabled={reveal !== null}
                onMouseEnter={() => { if (reveal === null) changes.current += 1; }}
                onClick={() => { void answer(i); }}
              >
                <span dangerouslySetInnerHTML={{ __html: svg }} />
                <span className="lab">{LETTERS[i]}</span>
              </button>
            );
          })}
        </div>

        {reveal !== null && (
          <>
            <p className={`verdict ${reveal.correct ? 'ok' : 'no'}`}>
              {reveal.correct
                ? 'Correcto.'
                : `Incorrecto. La respuesta es ${LETTERS[reveal.keyIndex]}.`}
              <span className="small" style={{ fontWeight: 400, marginLeft: 10 }}>
                probabilidad estimada de acierto antes de responder: {(reveal.expected * 100).toFixed(0)} %
              </span>
            </p>

            <h3>Por qué ésa es la respuesta</h3>
            <ul className="clean reasons">
              {reveal.reasons.map((r, i) => (
                <li key={i}>
                  {r.text}{' '}
                  <em>
                    descarta {r.eliminates.filter((x) => x !== reveal.keyIndex).map((x) => LETTERS[x]).join(', ') || '—'}
                  </em>
                </li>
              ))}
            </ul>

            <h3>Por qué cada opción es falsa</h3>
            <ul className="clean">
              {reveal.whyNot.map((w) => (
                <li key={w.option}>
                  <b>{LETTERS[w.option]}</b> — {w.text}
                </li>
              ))}
            </ul>

            <p style={{ marginTop: 18 }}>
              <button className="primary" onClick={() => { void load([...seen, ex.id]); }}>
                Siguiente ejercicio
              </button>
            </p>
          </>
        )}
      </div>

      <p className="small">
        Los ejercicios se sirven por proximidad de Elo: el más informativo es el de dificultad más
        cercana a tu habilidad estimada. La respuesta correcta no viaja al navegador hasta que
        contestas.
      </p>
    </>
  );
}
