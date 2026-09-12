import PracticeClient from './PracticeClient.js';

export const dynamic = 'force-dynamic';

export default function PracticePage() {
  return (
    <main className="wrap">
      <h1>Practicar</h1>
      <p className="sub">
        Ocho formatos distintos: series, series con hueco interior, matrices, analogías,
        matrices de conjuntos y de conteo, y el intruso. Siempre cinco opciones y una sola
        respuesta defendible. Cada enunciado dice qué se pregunta.
      </p>
      <PracticeClient />
    </main>
  );
}
