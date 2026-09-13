/**
 * Construye `out/demo.html`: un banco de ejercicios generado, renderizado y
 * anotado. Sirve a la vez de interfaz de práctica y de cola de revisión humana.
 *
 * Se ejecuta con:  npx vitest run scripts/demo.test.ts
 * (vitest actúa de runner de TypeScript; no es un test de la suite del motor,
 *  que vive bajo packages/engine).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';

import { DEFAULT_CONFIG } from '../packages/engine/src/generate/generator.js';
import { archiveExercises, describe as describeExercise, illuminate } from '../packages/engine/src/generate/illuminate.js';
import { allFamilies } from '../packages/engine/src/families/registry.js';
import { getTernary } from '../packages/engine/src/rules/ternary.js';
import type { Exercise } from '../packages/engine/src/generate/generator.js';
import type { FamilyId } from '../packages/engine/src/families/types.js';
import { renderScene, renderUnknown } from '../packages/render/src/svg.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** El tablero se pinta por filas: la familia declara la forma en `visualRows`. */
function boardHtml(e: Exercise): string {
  const size = e.visualRows.length > 1 ? 92 : 104;
  return e.visualRows
    .map((row) => {
      const cells = row
        .map((i) => i === e.unknownIndex
          ? `<div class="cell unknown">${renderUnknown(size)}</div>`
          : `<div class="cell">${renderScene(e.cells[i]!, { size })}</div>`)
        .join('');
      return `<div class="board">${cells}</div>`;
    })
    .join('');
}

function exerciseHtml(e: Exercise, n: number): string {
  const options = e.options.map((o, i) => `
    <button class="opt" data-key="${o.isKey ? 1 : 0}" data-i="${i}">
      ${renderScene(o.scene, { size: 96 })}
      <span class="lab">${LETTERS[i]}</span>
    </button>`).join('');

  const reasons = e.derivation.reasons.map((r) => `
    <li>${r.text.es}
      <em>descarta ${r.eliminates.filter((x) => x !== e.keyIndex).map((x) => LETTERS[x]).join(', ') || '—'}</em>
    </li>`).join('');

  const whyNot = e.derivation.whyNot.map((w) => `
    <li><b>${LETTERS[w.option]}</b> — ${w.text.es} <code>${w.label ?? ''}</code></li>`).join('');

  const dna = e.program.ternary !== undefined
    // Se usa el TEXTO del operador y no una glosa fija: la que había decia
    // «posiciones ocupadas» para todos, y eso es falso en los aritméticos, que
    // hablan de CUÁNTOS elementos hay y no de qué huecos ocupan.
    ? `${e.program.ternary.op}@${e.program.ternary.axis} — ${getTernary(e.program.ternary.op).text.es}`
    : e.program.bindings
      .map((b) => `${b.op}(${String(b.channel)}@${b.axis}${b.params['delta'] !== undefined ? `, Δ=${b.params['delta']}` : ''}${b.params['values'] !== undefined ? `, [${String(b.params['values'])}]` : ''})`)
      .join(' + ');

  return `
<article class="ex" id="ex${n}">
  <header>
    <h2>Ejercicio ${n}</h2>
    <div class="tags">
      <span class="t d${e.quality.difficulty}">dificultad ${e.quality.difficulty}/10</span>
      <span class="t">calidad ${e.quality.quality}</span>
      <span class="t">ambigüedad ${e.quality.ambiguity}</span>
      <span class="t">${e.familyId}</span>
      <span class="t mono">seed ${e.seed}</span>
    </div>
  </header>

  <p class="prompt">${e.prompt.es}</p>
  ${e.visualRows.length === 0 ? '' : `<div class="boardRows">${boardHtml(e)}</div>`}
  <div class="options">${options}</div>

  <div class="verdict" hidden></div>

  <details class="review">
    <summary>Ficha de revisión · ADN, derivación y métricas</summary>
    <div class="grid2">
      <div>
        <h3>Lógicas (ADN)</h3>
        <p class="mono small">${dna}</p>
        <ul class="reasons">${reasons}</ul>
        <h3>Por qué cada distractor es falso</h3>
        <ul class="whynot">${whyNot}</ul>
      </div>
      <div>
        <h3>Métricas</h3>
        <table class="metrics">
          <tr><td>Respuesta correcta</td><td><b>${LETTERS[e.keyIndex]}</b></td></tr>
          <tr><td>Veredicto del solver</td><td>${e.solve.verdict}</td></tr>
          <tr><td>MDL mínimo (L_min)</td><td>${e.solve.mdlMin.toFixed(1)}</td></tr>
          <tr><td>MDL del generador</td><td>${e.mdlIntended.toFixed(1)}</td></tr>
          <tr><td>Lógicas efectivas</td><td>${e.quality.effectiveRules}</td></tr>
          <tr><td>Canales con variación</td><td>${e.quality.varyingChannels}</td></tr>
          <tr><td>Complejidad visual</td><td>${e.quality.visualComplexity.toFixed(1)}</td></tr>
          <tr><td>Distancia media a distractores</td><td>${e.quality.meanDistractorDistance.toFixed(1)}</td></tr>
          <tr><td>Hash de contenido</td><td class="mono">${e.contentHash}</td></tr>
        </table>
        ${e.quality.penalties.length > 0 ? `<h3>Penalizaciones</h3><ul class="small">${e.quality.penalties.map((p) => `<li>${p.reason}: −${p.amount}</li>`).join('')}</ul>` : '<p class="small ok">Sin penalizaciones.</p>'}
        <h3>Marcar</h3>
        <div class="flags">
          ${['válido', 'ambiguo', 'demasiado fácil', 'demasiado difícil', 'distractor malo', 'error lógico', 'defecto visual']
            .map((f) => `<label><input type="checkbox" data-flag="${f}"> ${f}</label>`).join('')}
        </div>
      </div>
    </div>
  </details>
</article>`;
}

it('genera out/demo.html', () => {
  const all: Exercise[] = [];
  const stats: string[] = [];

  // Se pregunta al registro en vez de repetir la lista: el doc 04.4 dice que
  // añadir una familia no debe obligar a tocar nada fuera de `families/`, y una
  // copia escrita a mano lo incumple aunque el día que se escribió estuviera al
  // día. Ésta se quedó sin `missing_middle` y sin `odd_one_out`.
  const families: FamilyId[] = allFamilies().map((f) => f.id);

  // Se siembra por ILUMINACIÓN, igual que `ensureBank` (doc 05.5). El muestreo con
  // rechazo que había aquí enseñaba un banco que la aplicación ya no construye, y
  // una página cuyo propósito es la REVISIÓN HUMANA debe mostrar exactamente lo que
  // el usuario verá — incluida la variedad, que es lo que la fase 10 cambió.
  const BUDGET = 250;
  const PER_FAMILY = 10;

  for (const family of families) {
    const r = illuminate(`demo-${family}`, BUDGET, { ...DEFAULT_CONFIG, family });
    // El archivo sale en orden de ABANICO: los primeros N tocan N celdas distintas e
    // intercalan dificultades, así que recortar por arriba conserva la cobertura en
    // vez de dejar diez variantes del mismo ejercicio.
    const ex = archiveExercises(r).slice(0, PER_FAMILY);
    all.push(...ex);

    const dif = ex.map((e) => e.quality.difficulty);
    // La firma la calcula el motor: recalcularla aquí era una segunda
    // implementación de lo mismo, y ya divergió una vez — daba la cadena vacía
    // para toda clase de programa que no fuera serial o ternaria.
    const firmas = new Set(ex.map((e) => describeExercise(e).signature));
    stats.push(
      `${family}: ${ex.length} ejercicios de ${r.stats.cells} celdas iluminadas `
      + `(${r.stats.evaluated} evaluaciones · ${r.stats.fromMutation} colocados por mutación) `
      + `· dificultad ${Math.min(...dif)}-${Math.max(...dif)} · ${firmas.size} combinaciones distintas`,
    );
  }

  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Motor de razonamiento abstracto · banco generado</title>
<style>
  :root { --bg:#f6f7f9; --card:#fff; --ink:#1a1d21; --muted:#6b7280; --line:#dfe3e8;
          --ok:#0f7b41; --bad:#b42318; --accent:#2b5cd9; }
  * { box-sizing:border-box; }
  body { margin:0; padding:24px 16px 64px; background:var(--bg); color:var(--ink);
         font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
  .wrap { max-width:1000px; margin:0 auto; }
  h1 { font-size:24px; margin:0 0 4px; }
  .sub { color:var(--muted); margin:0 0 20px; }
  .runstats { background:#fff; border:1px solid var(--line); border-radius:10px;
              padding:12px 16px; margin-bottom:28px; font-size:13px; color:var(--muted); }
  .runstats code { color:var(--ink); }
  .ex { background:var(--card); border:1px solid var(--line); border-radius:14px;
        padding:20px; margin-bottom:22px; }
  .ex header { display:flex; flex-wrap:wrap; gap:8px; align-items:center;
               justify-content:space-between; margin-bottom:10px; }
  h2 { font-size:17px; margin:0; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; }
  .t { font-size:12px; background:#eef1f5; border-radius:999px; padding:3px 10px; color:#384150; }
  .t.d8,.t.d9,.t.d10 { background:#fde8e6; color:#9a2b20; }
  .t.d1,.t.d2,.t.d3 { background:#e5f5ec; color:#0f7b41; }
  .prompt { color:var(--muted); margin:0 0 10px; font-size:14px; }
  .board, .options { display:flex; flex-wrap:wrap; gap:8px; }
  .board { margin-bottom:16px; }
  .boardRows { display:flex; flex-direction:column; gap:8px; margin-bottom:16px; }
  .boardRows .board { margin-bottom:0; }
  .cell svg, .opt svg { display:block; border-radius:6px; }
  .options { margin-bottom:8px; }
  .opt { position:relative; padding:0; border:2px solid transparent; border-radius:10px;
         background:none; cursor:pointer; line-height:0; }
  .opt:hover { border-color:var(--accent); }
  .opt .lab { position:absolute; left:6px; bottom:4px; font:600 12px/1 system-ui;
              color:var(--muted); line-height:1; }
  .opt.right { border-color:var(--ok); }
  .opt.wrong { border-color:var(--bad); }
  .verdict { margin:10px 0 4px; font-weight:600; }
  .verdict.ok { color:var(--ok); } .verdict.no { color:var(--bad); }
  details.review { margin-top:12px; border-top:1px solid var(--line); padding-top:10px; }
  summary { cursor:pointer; color:var(--accent); font-size:14px; }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:22px; margin-top:12px; }
  @media (max-width:760px) { .grid2 { grid-template-columns:1fr; } }
  h3 { font-size:13px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted);
       margin:14px 0 6px; }
  ul { margin:0; padding-left:18px; } li { margin-bottom:5px; }
  .reasons em { color:var(--muted); font-size:12px; font-style:normal; }
  .whynot code { font-size:11px; color:var(--muted); }
  table.metrics { width:100%; border-collapse:collapse; font-size:13px; }
  table.metrics td { padding:3px 0; border-bottom:1px solid #eef1f5; }
  table.metrics td:last-child { text-align:right; }
  .mono { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
  .small { font-size:12px; color:var(--muted); }
  .ok { color:var(--ok); }
  .flags { display:flex; flex-wrap:wrap; gap:10px; font-size:13px; margin-top:4px; }
</style></head><body><div class="wrap">
<h1>Motor de razonamiento abstracto — banco generado</h1>
<p class="sub">${all.length} ejercicios generados proceduralmente, validados y explicados. Seis familias: serie, matriz 2×2, matriz 3×3, analogía, matriz conjuntista y matriz aritmética.</p>
<div class="runstats"><b>Telemetría de generación</b> — búsqueda por iluminación (MAP-Elites), una celda del mapa por combinación de dificultad, lógicas efectivas y reglas<br>${stats.map((s) => `<code>${s}</code>`).join('<br>')}</div>
${all.map((e, i) => exerciseHtml(e, i + 1)).join('')}
</div>
<script>
document.querySelectorAll('.ex').forEach(function (ex) {
  var done = false;
  ex.querySelectorAll('.opt').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (done) return;
      done = true;
      var right = btn.dataset.key === '1';
      ex.querySelectorAll('.opt').forEach(function (b) {
        if (b.dataset.key === '1') b.classList.add('right');
      });
      if (!right) btn.classList.add('wrong');
      var v = ex.querySelector('.verdict');
      v.hidden = false;
      v.className = 'verdict ' + (right ? 'ok' : 'no');
      v.textContent = right ? 'Correcto.' : 'Incorrecto. La respuesta correcta está marcada en verde.';
      ex.querySelector('details.review').open = true;
    });
  });
});
</script>
</body></html>`;

  mkdirSync('out', { recursive: true });
  writeFileSync('out/demo.html', html, 'utf8');
  console.log(`\n  out/demo.html escrito — ${all.length} ejercicios`);
  for (const s of stats) console.log('  ' + s);
});
