'use client';

/**
 * Laboratorio: generación EN EL NAVEGADOR.
 *
 * Esta página importa el mismo motor que usan las rutas de API y lo ejecuta en el
 * cliente. No es un truco: es la demostración del argumento que decidió el stack
 * (doc 01.3). Con el motor en Python haría falta un viaje al servidor por cada
 * cambio de seed, o duplicar la lógica. Aquí, mover un control regenera y revalida
 * un ejercicio completo en milisegundos, sin red.
 *
 * También hace visible el rechazo: si el generador descarta la seed, se ve el
 * MOTIVO, que es justo lo que se quiere inspeccionar en un laboratorio.
 */

import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_CONFIG, allFamilies, generate, type FamilyId, type RejectReason } from '@are/engine';
import { renderScene } from '@are/render';
import { cellSizeFor, renderBoardRows } from '../../lib/board.js';
import { dnaLines } from '../../lib/dna.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** Se lee del registro, no de una lista a mano: añadir una familia la publica aquí. */
const FAMILIES = allFamilies().map((f) => f.id);

/**
 * Tipado como `Record<RejectReason, ...>` a propósito: si el motor añade un motivo
 * de rechazo y aquí no se explica, el compilador lo dice. Un laboratorio que
 * muestra «motivo sin descripción» no sirve para diagnosticar.
 */
const REJECT_TEXT: Record<RejectReason, string> = {
  NO_PROGRAM_FOUND: 'el muestreo no halló un programa con el presupuesto de complejidad',
  SEED_SCENE_UNSAT: 'las precondiciones de las reglas son incompatibles entre sí',
  RULE_FAILED: 'una regla desbordó su retículo',
  DEGENERATE_BOARD: 'dos casillas salían idénticas, o una lógica se repetía con periodo corto',
  TOO_COMPLEX: 'demasiados elementos o solape excesivo en la escena',
  OCCLUDED: 'una figura tapaba a otra por encima del umbral admisible',
  RULE_DOES_NOT_EXPLAIN: 'el programa no explica todas las transiciones (G1)',
  KEY_MISMATCH: 'la clave no satisface el programa (G2)',
  DISTRACTOR_ALSO_CORRECT: 'un distractor satisfacía todas las lógicas: doble solución (G3)',
  RULE_ELIMINATES_NOTHING: 'una lógica no descartaba ninguna opción: era decorativa (G3)',
  DUPLICATE_OPTIONS: 'dos opciones eran indistinguibles (G4)',
  AMBIGUOUS: 'otra lectura igual de simple predice otra opción (G5)',
  UNSOLVABLE: 'el solver no encontró ninguna lectura que explicara el tablero (G5)',
  KEY_NOT_SIMPLEST: 'la lectura más simple no era la clave (G5)',
  NOT_ENOUGH_DISTRACTORS: 'no había distractores suficientes que cumplieran las restricciones',
  SINGLETON_KEY: 'la clave destacaba por un rasgo superficial: se adivinaría sin razonar',
  LOW_QUALITY: 'la puntuación de calidad quedó por debajo del umbral',
  DIFFICULTY_OFF_TARGET: 'la dificultad medida se alejó demasiado de la pedida',
};

export default function StudioClient() {
  const [seed, setSeed] = useState('lab:1');
  const [family, setFamily] = useState<FamilyId>('series');
  const [difficulty, setDifficulty] = useState(6);
  const [strictness, setStrictness] = useState<'draft' | 'normal' | 'exam'>('normal');

  const result = useMemo(() => {
    const t0 = performance.now();
    const r = generate(seed, { ...DEFAULT_CONFIG, family, targetDifficulty: difficulty, strictness });
    return { r, ms: performance.now() - t0 };
  }, [seed, family, difficulty, strictness]);

  const { r, ms } = result;

  // La cifra de milisegundos NO puede salir en el HTML del servidor. Esta página se
  // pre-renderiza allí, así que `generate()` corre dos veces: una en Node y otra al
  // hidratar. El ejercicio sale idéntico —la seed lo garantiza—, pero el CRONÓMETRO
  // no: son dos máquinas distintas. React compara los dos textos, encuentra «63,9»
  // donde el cliente midió «23,0» y descarta el árbol hidratado.
  //
  // Publicar la medida del servidor tampoco sería honesto: la frase promete el
  // tiempo del navegador, y ésa es justo la que no se está midiendo. Se pinta
  // después de montar, cuando `ms` ya vale lo que dice valer.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { setHydrated(true); }, []);

  return (
    <>
      <div className="card">
        <div className="grid2">
          <div>
            <label className="field">
              Seed
              <input value={seed} onChange={(e) => { setSeed(e.target.value); }} />
            </label>
            <div className="row">
              <button className="ghost" onClick={() => { setSeed(`lab:${Math.floor(Math.random() * 1e6)}`); }}>
                Seed aleatoria
              </button>
              <button className="ghost" onClick={() => {
                const m = /^(.*?)(\d+)$/.exec(seed);
                setSeed(m === null ? `${seed}:1` : `${m[1]}${Number(m[2]) + 1}`);
              }}>
                Siguiente
              </button>
            </div>
          </div>
          <div>
            <label className="field">
              Familia
              <select value={family} onChange={(e) => { setFamily(e.target.value as FamilyId); }}>
                {FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
            <label className="field">
              Dificultad objetivo: <b>{difficulty}</b>
              <input type="range" min={1} max={10} value={difficulty}
                     onChange={(e) => { setDifficulty(Number(e.target.value)); }} />
            </label>
            <label className="field">
              Rigor
              <select value={strictness} onChange={(e) => { setStrictness(e.target.value as typeof strictness); }}>
                <option value="draft">draft — calidad ≥ 45, ambigüedad ≤ 40</option>
                <option value="normal">normal — calidad ≥ 65, ambigüedad ≤ 15</option>
                <option value="exam">exam — calidad ≥ 80, ambigüedad = 0</option>
              </select>
            </label>
          </div>
        </div>
        <p className="small" style={{ margin: 0 }}>
          {hydrated
            ? `Generado y validado en el navegador en ${ms.toFixed(1)} ms — mismo motor que usa el servidor.`
            : 'Generado y validado en el navegador — mismo motor que usa el servidor.'}
        </p>
      </div>

      {!r.ok ? (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Seed rechazada</h2>
          <p>
            <span className="mono" style={{ color: 'var(--bad)' }}>{r.reason}</span>
            {' — '}
            {REJECT_TEXT[r.reason]}
          </p>
          {r.detail !== undefined && <p className="small mono">{r.detail}</p>}
          <p className="small">
            Rechazar es el comportamiento normal: entre el 50 y el 70 % de las seeds no superan las
            puertas. Generar cuesta microsegundos; publicar un ítem ambiguo cuesta la confianza en
            el producto.
          </p>
        </div>
      ) : (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <div className="tags">
              <span className={`t ${r.value.quality.difficulty >= 8 ? 'hard' : r.value.quality.difficulty <= 3 ? 'easy' : ''}`}>
                dificultad {r.value.quality.difficulty}/10
              </span>
              <span className="t">calidad {r.value.quality.quality}</span>
              <span className="t">ambigüedad {r.value.quality.ambiguity}</span>
              <span className="t">{r.value.solve.verdict}</span>
              <span className="t">{r.value.familyId}</span>
            </div>
            <span className="mono small">hash {r.value.contentHash}</span>
          </div>

          <p className="small" style={{ margin: '0 0 10px' }}>{r.value.prompt}</p>

          <div className="boardRows">
            {renderBoardRows(r.value.cells, r.value.visualRows, r.value.unknownIndex, cellSizeFor(r.value.visualRows, 96))
              .map((row, ri) => (
                <div className="board" key={ri}>
                  {row.map((cell, ci) => (
                    <div key={ci} dangerouslySetInnerHTML={{ __html: cell.svg }} />
                  ))}
                </div>
              ))}
          </div>

          <div className="options">
            {r.value.options.map((o, i) => (
              <div key={i}>
                <div
                  style={{ border: `2px solid ${o.isKey ? 'var(--ok)' : 'var(--line)'}`, borderRadius: 10, lineHeight: 0 }}
                  dangerouslySetInnerHTML={{ __html: renderScene(o.scene, { size: 88 }) }}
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
                {dnaLines(r.value.program).map((linea, i) => <li key={i}>{linea}</li>)}
              </ul>
              <h3>Derivación</h3>
              <ul className="clean reasons">
                {r.value.derivation.reasons.map((x, i) => (
                  <li key={i}>
                    {x.text}{' '}
                    <em>descarta {x.eliminates.filter((k) => k !== r.value.keyIndex).map((k) => LETTERS[k]).join(', ') || '—'}</em>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3>Validación</h3>
              <table className="metrics">
                <tbody>
                  <tr><td>Veredicto de unicidad</td><td>{r.value.solve.verdict}</td></tr>
                  <tr><td>Opciones defendibles</td><td>{r.value.solve.defensible.length}</td></tr>
                  <tr><td>Reglas del generador</td><td>{r.value.mdlIntendedRules.toFixed(1)}</td></tr>
                  <tr><td>Reglas de la lectura más simple</td><td>{r.value.solve.mdlActiveMin.toFixed(1)}</td></tr>
                  <tr><td className="small">MDL total, fondo incluido (solver · generador)</td><td className="small">{r.value.solve.mdlMin.toFixed(1)} · {r.value.mdlIntended.toFixed(1)}</td></tr>
                  <tr><td>Coste de cada opción</td><td className="mono">{r.value.solve.costs.map((c) => (Number.isFinite(c) ? c.toFixed(0) : '∞')).join(' · ')}</td></tr>
                  <tr><td>Correspondencia ambigua</td><td>{r.value.solve.perceptuallyAmbiguous ? 'sí' : 'no'}</td></tr>
                  <tr><td>Lógicas efectivas</td><td>{r.value.quality.effectiveRules}</td></tr>
                  <tr><td>Canales con variación</td><td>{r.value.quality.varyingChannels}</td></tr>
                  <tr><td>Distancia media a distractores</td><td>{r.value.quality.meanDistractorDistance.toFixed(1)}</td></tr>
                </tbody>
              </table>
              {r.value.quality.penalties.length > 0 ? (
                <>
                  <h3>Penalizaciones</h3>
                  <ul className="clean small">
                    {r.value.quality.penalties.map((p, i) => <li key={i}>{p.reason}: −{p.amount}</li>)}
                  </ul>
                </>
              ) : (
                <p className="small" style={{ color: 'var(--ok)', marginTop: 10 }}>Sin penalizaciones.</p>
              )}
              <p className="small" style={{ marginTop: 10 }}>
                «Coste de cada opción» es la longitud de descripción de la lectura más simple que
                justificaría esa opción. La clave debe ser estrictamente la más barata; si otra
                queda dentro del margen, el ejercicio se rechaza por ambiguo.
              </p>
              <p className="small">
                Las dos primeras filas son comparables entre sí: ambas miden sólo las reglas. El MDL
                total incluye además los ~8 canales constantes que forman el fondo, idénticos en
                todos los ítems, y por eso sus dos cifras no se comparan con las de arriba.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
