import StudioClient from './StudioClient.js';

export default function StudioPage() {
  return (
    <main className="wrap">
      <h1>Laboratorio</h1>
      <p className="sub">
        Fija una seed y observa el ejercicio que produce, con su ADN, su derivación y el
        informe completo de validación. Si la seed se rechaza, se ve el motivo.
      </p>
      <StudioClient />
    </main>
  );
}
