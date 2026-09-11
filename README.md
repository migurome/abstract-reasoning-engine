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
| 4 | Aplicación web (Next.js): práctica, admin, laboratorio | pendiente |
| 5 | Persistencia (Postgres + Prisma), intentos, Elo | pendiente |
| 6+ | Familias `grid`/`analogy`, MAP-Elites, IRT 2PL, ML | pendiente |

54 tests en verde: propiedades, gauntlet de generación y renderizado.

## Uso

```bash
npm install
npm test                                  # suite del motor (54 tests)
npx vitest run scripts/demo.test.ts       # genera out/demo.html
npx vitest run scripts/inspect.test.ts    # vuelca ejercicios en texto
npm run typecheck
```

Abre `out/demo.html` en el navegador: es a la vez interfaz de práctica y ficha de
revisión (ADN, derivación, métricas, penalizaciones y marcado).

## Arquitectura

```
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
