'use client';

import { useState } from 'react';

const VERDICTS: { id: string; label: string }[] = [
  { id: 'valid', label: 'válido' },
  { id: 'ambiguous', label: 'ambiguo' },
  { id: 'too_easy', label: 'demasiado fácil' },
  { id: 'too_hard', label: 'demasiado difícil' },
  { id: 'bad_distractor', label: 'distractor malo' },
  { id: 'logic_error', label: 'error lógico' },
  { id: 'visual_defect', label: 'defecto visual' },
];

export default function ReviewButtons({ exerciseId }: { exerciseId: string }) {
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(verdict: string): Promise<void> {
    setBusy(true);
    await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ exerciseId, verdict }),
    });
    setSent(verdict);
    setBusy(false);
  }

  return (
    <div className="row" style={{ marginTop: 8 }}>
      {VERDICTS.map((v) => (
        <button
          key={v.id}
          className={`ghost ${sent === v.id ? 'on' : ''}`}
          disabled={busy || sent !== null}
          onClick={() => { void send(v.id); }}
        >
          {v.label}
        </button>
      ))}
      {sent !== null && (
        <span className="small" style={{ marginLeft: 6 }}>
          registrado{['ambiguous', 'logic_error', 'visual_defect'].includes(sent) ? ' · ítem en cuarentena' : ''}
        </span>
      )}
    </div>
  );
}
