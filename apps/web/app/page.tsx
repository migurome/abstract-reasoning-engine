import { countExercises, generationSummary, getDb } from '@are/persistence';
import { ensureBank } from '../lib/bank.js';

export const dynamic = 'force-dynamic';

export default function Home() {
  ensureBank();
  const d = getDb();
  const total = countExercises(d);
  const gen = generationSummary(d);
  const reasons = Object.entries(gen.reasons).sort((a, b) => b[1] - a[1]);
  const rate = gen.attempted === 0 ? 0 : (gen.accepted / gen.attempted) * 100;

  return (
    <main className="wrap">
      <h1>Motor de razonamiento abstracto visual</h1>
      <p className="sub">
        Cada ejercicio nace de un programa de reglas, se valida contra cinco puertas y llega
        acompañado de una prueba de por qué su respuesta es la única correcta.
      </p>

      <div className="grid2">
        <div className="card">
          <h3>Banco</h3>
          <table className="metrics">
            <tbody>
              <tr><td>Ejercicios publicados</td><td><b>{total}</b></td></tr>
              <tr><td>Intentos de generación</td><td>{gen.attempted}</td></tr>
              <tr><td>Aceptados</td><td>{gen.accepted}</td></tr>
              <tr><td>Tasa de aceptación</td><td>{rate.toFixed(1)} %</td></tr>
            </tbody>
          </table>
          <p className="small" style={{ marginTop: 10 }}>
            Una tasa de aceptación muy alta sería mala señal: significaría que alguna puerta de
            validación no está haciendo su trabajo.
          </p>
          <p style={{ marginTop: 16 }}>
            <a className="primary" href="/practice"
               style={{ display: 'inline-block', textDecoration: 'none', background: 'var(--accent)', color: '#fff', padding: '9px 18px', borderRadius: 9 }}>
              Empezar a practicar
            </a>
          </p>
        </div>

        <div className="card">
          <h3>Por qué se rechazan los ejercicios</h3>
          {reasons.length === 0 ? (
            <p className="small">Todavía sin datos.</p>
          ) : (
            <table className="metrics">
              <tbody>
                {reasons.map(([k, n]) => (
                  <tr key={k}><td className="mono">{k}</td><td>{n}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="small" style={{ marginTop: 10 }}>
            Este histograma es el principal instrumento de diagnóstico del generador: dice qué
            operador está mal parametrizado sin tener que inspeccionar ítems uno a uno.
          </p>
        </div>
      </div>
    </main>
  );
}
