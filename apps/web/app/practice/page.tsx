import PracticeClient from './PracticeClient.js';

export const dynamic = 'force-dynamic';

export default function PracticePage() {
  return (
    <main className="wrap">
      <h1>Practicar</h1>
      <p className="sub">
        Formato EPSO: cinco casillas y la incógnita, cinco opciones. Un minuto por ejercicio.
      </p>
      <PracticeClient />
    </main>
  );
}
