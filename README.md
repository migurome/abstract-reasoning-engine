# Motor de razonamiento abstracto visual

Sistema para **generar, validar, explicar y calibrar** ejercicios de razonamiento
abstracto visual al estilo de las pruebas EPSO.

No es un banco de imágenes: es un compilador de problemas. Cada ejercicio nace de un
programa de reglas (su *ADN*), se renderiza a SVG y va acompañado de una **prueba** de
que la respuesta marcada es correcta y de que ninguna otra lo es.

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 0 | PRNG determinista, retículos, escena, canonicalización, correspondencia | ✅ |
| 1 | Lenguaje de reglas: 6 operadores, ~25 reglas concretas | ✅ |
| 2 | Generador, solver, 5 puertas de validación, distractores, calidad | ✅ |
| 3 | Renderizador SVG | ✅ |
| 4 | Aplicación web (Next.js): práctica, revisión, laboratorio | ✅ |
| 5 | Persistencia (SQLite), intentos con contexto, Elo adaptativo | ✅ |
| 6+ | Familias `grid`/`analogy`, MAP-Elites, IRT 2PL, ML | pendiente |

54 tests en verde: propiedades, gauntlet de generación y renderizado.
Correlación entre dificultad objetivo y dificultad estimada: **r = 0,87**.

## Uso

```bash
npm install
npm run dev                # aplicación web en http://localhost:3000
npm test                   # suite del motor (54 tests)
npm run build              # build de producción

npx vitest run scripts/demo.test.ts      # genera out/demo.html (banco estático)
npx vitest run scripts/inspect.test.ts   # vuelca ejercicios en texto
npx vitest run scripts/calib.test.ts     # mide el control de la dificultad
```

La aplicación tiene tres vistas:

| Ruta | Qué hace |
|---|---|
| `/practice` | Resolver, con cronómetro y explicación al responder. Los ejercicios se sirven por proximidad de Elo. |
| `/admin` | Cola de revisión ordenada por calidad ascendente: lo más sospechoso primero. ADN, derivación, estadísticos de ítem y veredicto humano. |
| `/studio` | Laboratorio: fija una seed y ve el ejercicio, su validación completa y, si se rechaza, el motivo. **Genera en el navegador**, con el mismo motor que el servidor. |

La base de datos se crea sola en `data/are.db` y el banco se siembra en el primer arranque.

## Arquitectura

```
apps/web            Next.js 15: /practice, /admin, /studio y rutas de API
packages/persistence  node:sqlite, SQL explícito, sin ORM
packages/engine     TypeScript puro, CERO dependencias, determinista
  core/     rng · lattices · scene · canonical · channels · matching
  rules/    operadores (apply / infer / holds / step / perturb / cost / describe)
  solve/    trazas sin identificadores · explicación por opción · unicidad MDL
  distract/ mutaciones del programa · selección con restricciones
  quality/  matriz de eliminación · anti-pistas · métricas · puntuaciones
  generate/ muestreo de programas · orquestación
packages/render     escena -> SVG (única capa con coma flotante)
```

## Las tres ideas que sostienen el diseño

1. **La unicidad es relativa a un espacio de hipótesis declarado.** Ninguna serie
   finita tiene una única continuación en términos absolutos. El sistema define `H`
   explícitamente y comprueba que ninguna lectura de complejidad comparable (MDL)
   predice otra opción. Ver `docs/00-vision-y-analisis.md`.
2. **Todos los atributos viven en retículos discretos.** Nada de floats en el motor:
   la aritmética es exacta, la igualdad es exacta, `H` es finito y la unicidad es
   *decidible*, no estimada.
3. **El validador tiene prohibido usar los identificadores de elemento.** Reconstruye
   la correspondencia entre celdas por coste mínimo, como el ojo. Si demostrara la
   unicidad mirando el ADN, estaría demostrando que el ejercicio es resoluble por el
   generador, no por una persona.

## Documentación de diseño

`docs/00` visión, riesgos y frontera determinista/IA · `01` arquitectura y stack ·
`02` modelo de figura · `03` lenguaje de reglas y catálogo · `04` familias ·
`05` generación y seeds · `06` solver y validación · `07` distractores ·
`08` calidad y dificultad · `09` modelo de datos · `10` dónde tiene sentido la IA ·
`11` estrategia de tests · `12` MVP y hoja de ruta.
