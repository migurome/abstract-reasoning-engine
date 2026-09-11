/**
 * Cola de revisión humana (doc 12, fase 4).
 *
 * Se ordena por calidad ASCENDENTE: lo primero que ve el revisor es lo más
 * sospechoso. Revisar por orden de llegada desperdiciaría el recurso más caro del
 * sistema, que es la atención de una persona.
 */

import { renderScene } from '@are/render';
import type { Scene } from '@are/engine';
import { getDb, itemStats, listForReview, reviewsFor } from '@are/persistence';
import { cellSizeFor, renderBoardRows } from '../../lib/board.js';
import { ensureBank } from '../../lib/bank.js';
import ReviewButtons from './ReviewButtons.js';

export const dynamic = 'force-dynamic';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

type StoredOption = { scene: Scene; isKey: boolean; errorLabel: string | null };
type StoredDerivation = {
  reasons: { text: string; eliminates: number[] }[];
  whyNot: { option: number; label: string | null; text: string }[];
};
type Binding = { op: string; channel: string; axis: string; params: Record<string, unknown> };
type Ternary = { op: string; axis: string };

function paramText(p: Record<string, unknown>): string {
  const bits: string[] = [];
  if (typeof p['delta'] === 'number') bits.push(`Δ=${p['delta']}`);
  if (Array.isArray(p['values'])) bits.push(`[${(p['values'] as number[]).join(',')}]`);
  if (typeof p['accel'] === 'number') bits.push(`acel=${p['accel']}`);
  if (typeof p['boundary'] === 'string') bits.push(String(p['boundary']));
  return bits.join(' ');
}

export default function AdminPage() {
  ensureBank();
  const d = getDb();
  const items = listForReview(d, 20);

  return (
    <main className="wrap">
      <h1>Revisión</h1>
      <p className="sub">
        Ordenado por calidad ascendente: lo más sospechoso primero. Un veredicto de ambigüedad,
        error lógico o defecto visual pone el ítem en cuarentena al instante.
      </p>

      {items.map((x) => {
        const cells = x.board as Scene[];
        const options = x.options as StoredOption[];
        const rows = x.visualRows as number[][];
        const der = x.derivation as StoredDerivation;
        const prog = x.program as { bindings: Binding[]; ternary?: Ternary };
        // Un programa conjuntista tiene los bindings vacíos y su lógica en `ternary`.
        const dna: { text: string }[] = prog.ternary !== undefined
          ? [{ text: `${prog.ternary.op} @${prog.ternary.axis} (posiciones ocupadas)` }]
          : prog.bindings.map((b) => ({ text: `${b.op}(${b.channel}) @${b.axis} ${paramText(b.params)}` }));
        const stats = itemStats(d, x.id, options.length);
        // `rPbis === null` significa «todavía no se puede saber» (pocos intentos, o
        // todos los que respondieron tenían la misma habilidad). No es lo mismo que
        // discriminación baja, y confundirlos manda al revisor a buscar un defecto
        // que no existe.
        const lowDiscrimination = stats.n >= 5 && stats.rPbis !== null && stats.rPbis < 0.1;
        const revs = reviewsFor(d, x.id);

        return (
          <article className="card" key={x.id}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <div className="tags">
                <span className={`t ${x.difficultyPrior >= 8 ? 'hard' : x.difficultyPrior <= 3 ? 'easy' : ''}`}>
                  dificultad {x.difficultyPrior}/10
                </span>
                <span className="t">calidad {x.qualityScore}</span>
                <span className="t">ambigüedad {x.ambiguityScore}</span>
                <span className="t">Elo {Math.round(x.elo)} · n={x.eloN}</span>
                <span className="t">{x.familyId}</span>
                {x.status !== 'published' && <span className="t hard">{x.status}</span>}
              </div>
              <span className="mono small">{x.seed}</span>
            </div>

            <p className="small" style={{ margin: '0 0 10px' }}>{x.prompt}</p>

            <div className="boardRows">
              {renderBoardRows(cells, rows, x.unknownIndex, cellSizeFor(rows, 92)).map((row, r) => (
                <div className="board" key={r}>
                  {row.map((cell, c) => (
                    <div key={c} dangerouslySetInnerHTML={{ __html: cell.svg }} />
                  ))}
                </div>
              ))}
            </div>

            <div className="options">
              {options.map((o, i) => (
                <div key={i} style={{ position: 'relative' }}>
                  <div
                    style={{
                      border: `2px solid ${o.isKey ? 'var(--ok)' : 'var(--line)'}`,
                      borderRadius: 10, lineHeight: 0,
                    }}
                    dangerouslySetInnerHTML={{ __html: renderScene(o.scene, { size: 84 }) }}
                  />
                  <div className="small" style={{ marginTop: 3 }}>
                    <b>{LETTERS[i]}</b>{' '}
                    {o.isKey ? <span style={{ color: 'var(--ok)' }}>clave</span> : <span className="mono">{o.errorLabel}</span>}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid2" style={{ marginTop: 18 }}>
              <div>
                <h3>ADN</h3>
                <ul className="clean mono" style={{ fontSize: 12 }}>
                  {dna.map((d, i) => (<li key={i}>{d.text}</li>))}
                </ul>

                <h3>Derivación</h3>
                <ul className="clean reasons">
                  {der.reasons.map((r, i) => (
                    <li key={i}>
                      {r.text}{' '}
                      <em>descarta {r.eliminates.filter((k) => k !== x.keyIndex).map((k) => LETTERS[k]).join(', ') || '—'}</em>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3>Métricas</h3>
                <table className="metrics">
                  <tbody>
                    <tr><td>Reglas del generador</td><td>{x.mdlIntendedRules.toFixed(1)}</td></tr>
                    <tr>
                      <td>Reglas de la lectura más simple</td>
                      <td style={{ color: x.mdlActiveMin < x.mdlIntendedRules - 0.01 ? 'var(--warn)' : undefined }}>
                        {x.mdlActiveMin.toFixed(1)}
                      </td>
                    </tr>
                    <tr><td className="small">MDL total, fondo incluido (solver · generador)</td><td className="small">{x.mdlMin.toFixed(1)} · {x.mdlIntended.toFixed(1)}</td></tr>
                    <tr><td>Complejidad visual</td><td>{x.visualComplexity.toFixed(1)}</td></tr>
                    <tr><td>Firma de reglas</td><td className="mono">{x.ruleSignature}</td></tr>
                    <tr><td>Intentos registrados</td><td>{stats.n}</td></tr>
                    <tr><td>Aciertos</td><td>{stats.n === 0 ? '—' : `${(stats.pCorrect * 100).toFixed(0)} %`}</td></tr>
                    <tr>
                      <td>Discriminación (r con habilidad)</td>
                      <td style={{ color: lowDiscrimination ? 'var(--bad)' : undefined }}>
                        {stats.rPbis === null ? '—' : stats.rPbis.toFixed(2)}
                      </td>
                    </tr>
                    <tr><td>Reparto de respuestas</td><td className="mono">{stats.optionCounts.join('·')}</td></tr>
                    <tr><td>Tiempo mediano</td><td>{stats.n === 0 ? '—' : `${(stats.medianMs / 1000).toFixed(1)} s`}</td></tr>
                    <tr><td>Tasa de abandono</td><td>{stats.n === 0 ? '—' : `${(stats.abandonRate * 100).toFixed(0)} %`}</td></tr>
                  </tbody>
                </table>
                {x.mdlActiveMin < x.mdlIntendedRules - 0.01 && (
                  <p className="small" style={{ color: 'var(--warn)', marginTop: 8 }}>
                    Existe una lectura más simple que la que se construyó: el ítem se resuelve con
                    menos lógica de la prevista. No es un error —la clave sigue siendo única— pero
                    su dificultad real es menor que la que sugiere el ADN.
                  </p>
                )}
                {lowDiscrimination && (
                  <p className="small" style={{ color: 'var(--bad)', marginTop: 8 }}>
                    Discriminación baja: los usuarios fuertes no aciertan más que los débiles. Es la
                    firma empírica de un ítem con doble solución o con una pista superficial.
                  </p>
                )}
                {revs.length > 0 && (
                  <p className="small" style={{ marginTop: 8 }}>
                    Revisiones previas: {revs.map((r) => r.verdict).join(', ')}
                  </p>
                )}
              </div>
            </div>

            <ReviewButtons exerciseId={x.id} />
          </article>
        );
      })}
    </main>
  );
}
