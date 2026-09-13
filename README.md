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
| 1 | Lenguaje de reglas: 7 operadores seriales + 4 conjuntistas | ✅ |
| 2 | Generador, solver, 5 puertas de validación, distractores, calidad | ✅ |
| 3 | Renderizador SVG | ✅ |
| 4 | Aplicación web (Next.js): práctica, revisión, laboratorio | ✅ |
| 5 | Persistencia (SQLite), intentos con contexto, Elo adaptativo | ✅ |
| 6 | Familias `grid 2×2`, `grid 3×3` y `analogy`; carriles; canales biaxiales | ✅ |
| 7 | Operadores conjuntistas (`∪ ∩ △ ∖`) y familia `setgrid` | ✅ |
| — | Auditoría: 13 defectos corregidos (recorte, fuga de la clave, capas, R9) | ✅ |
| 8 | Lectura de conjunto: `H` reconoce el movimiento del conjunto, no sólo el de cada elemento | ✅ |
| — | Techo y variedad de las matrices: 4 canales biaxiales, 5ª lógica, rejillas conjuntistas | ✅ |
| — | Hash de contenido de 64 bits con deduplicación real; saneado de la entrada del cliente | ✅ |
| 9 | Operadores aritméticos (`+`, `−`) y familia `countgrid` | ✅ |
| 10 | Búsqueda por iluminación (MAP-Elites) en vez de muestreo con rechazo | ✅ |
| 11 | Calibración IRT en lote y selección por información de Fisher | ✅ |
| 12 | Arranque en frío, logit de elección de distractor y diagnóstico | ✅ |
| 13 | Familias `missing_middle` y `odd_one_out`; `MARKER_OP`, un símbolo que da órdenes | ✅ |
| 14 | Cobertura del catálogo: las celdas vacías del archivo como diagnóstico | ✅ |
| — | Auditoría de QA (doc 13): diez hallazgos con la suite en verde | ✅ |
| 15 | El motor como herramienta: textos bilingües, CLI con salida JSON y banco para la plataforma EPSO (doc 14) | ✅ |
| — | Correspondencia más allá del coste mínimo | pendiente |

182 tests en verde: propiedades, gauntlet de generación, arquitectura, renderizado y contrato del banco —
estos últimos comparando **imágenes**, no cadenas de SVG.

Calibración medida sobre 400 ejercicios por familia — `r` es la correlación entre la dificultad
pedida y la estimada:

| Familia | Aceptación | r | Rango de dificultad |
|---|---|---|---|
| `series` | 37,7 % | 0,77 | 1–10 |
| `grid 2×2` | 46,3 % | 0,71 | 2–10 |
| `grid 3×3` | 44,6 % | 0,78 | 3–10 |
| `analogy` | 39,9 % | 0,89 | 2–10 |
| `setgrid` | 87,0 % | 0,85 | 6–9 |
| `countgrid` | 33,8 % | 0,60 | 6–8 |

Ninguna familia cubre la escala entera, y no es un defecto de calibración sino de formato. Una
matriz sin regla de columna repite la primera columna en todas las filas, así que dos lógicas son
su mínimo estructural: no puede ser un ejercicio de dificultad 1. Un ítem conjuntista exige
calcular una relación entre dos conjuntos, que tampoco es una tarea fácil por mucho que se
simplifique. La escala se mantiene global a propósito —un 6 significa lo mismo en todas las
familias— porque es lo que necesitan el Elo y la selección adaptativa, que eligen el siguiente
ítem del banco entero.

El 87 % de `setgrid` está muy por encima de la banda sana (20-70 %), y que una tasa demasiado alta
sea tan mala señal como una demasiado baja no es una frase hecha. Medido por motivo de rechazo,
resultó que en esa familia **G1 a G5 no descartan nada**: sólo rechazan el anti-pistas y los
distractores. Eso admite dos explicaciones —muestreador constructivo o puerta rota— y la diferencia
no se resuelve razonando, así que hay un fichero de tests que rompe tableros a propósito para
comprobar que las puertas siguen cazándolos. Lo están.

## Uso

```bash
npm install
npm run dev                # aplicación web en http://localhost:3000
npm test                   # motor · psicometría · persistencia · web · cli (182 tests)
npm run typecheck          # los cinco paquetes
npm run build              # build de producción

npm run -s are -- manifest # la herramienta: órdenes, opciones y salidas, en JSON
npm run -s are -- export --out out/epso-bank.json      # banco para la plataforma EPSO
npm run -s are -- validate out/epso-bank.json --deep   # regenera y compara cada pregunta

npm run demo               # genera out/demo.html: banco estático de las 6 familias,
                           # sembrado por iluminación igual que la aplicación
npm run calib              # mide el control de la dificultad, por familia
npm run inspect            # vuelca ejercicios en texto

npm run irt                # calibra el banco real por IRT (informe; `-- apply` escribe)
npm run cohorte            # simula una cohorte y recorre el ciclo entero: selección
                           # adaptativa, intentos, Elo, calibración, cuarentena,
                           # arranque en frío, logit de elección y diagnóstico
```

La aplicación tiene tres vistas:

| Ruta | Qué hace |
|---|---|
| `/practice` | Resolver, con cronómetro y explicación al responder. Los ejercicios se sirven por máxima información de Fisher, con una fracción reservada a explorar lo menos servido. |
| `/admin` | Cola de revisión ordenada por calidad ascendente: lo más sospechoso primero. ADN, derivación, estadísticos de ítem y veredicto humano. |
| `/studio` | Laboratorio: fija una seed y ve el ejercicio, su validación completa y, si se rechaza, el motivo. **Genera en el navegador**, con el mismo motor que el servidor. |

La base de datos se crea sola en `data/are.db` y el banco se siembra en el primer arranque.

## Como herramienta

Este motor alimenta la plataforma de preparación EPSO. Otro agente puede usarlo sin leer el
código: `npm run -s are -- manifest` describe en JSON cada orden, sus opciones, su salida y sus
códigos de salida. El banco que exporta cumple un contrato congelado
(`packages/cli/src/contract.ts`), y `validate --deep` demuestra que cada pregunta es exactamente
la que genera el motor. La guía para agentes está en `CLAUDE.md`, y el diseño y sus razones en
`docs/14`.

## Arquitectura

```
apps/web            Next.js 15: /practice, /admin, /studio y rutas de API
packages/persistence  node:sqlite, SQL explícito, sin ORM
packages/engine     TypeScript puro, CERO dependencias, determinista
  core/     rng · lattices · scene · canonical · channels · matching
  rules/    operadores seriales (apply/infer/holds/step/perturb/cost) y conjuntistas
  solve/    trazas sin identificadores · explicación por opción · unicidad MDL
  distract/ mutaciones del programa · selección con restricciones
  quality/  matriz de eliminación · anti-pistas · métricas · puntuaciones
  families/ carriles, geometría del tablero y construcción por familia
  generate/ muestreo · mutación · iluminación (MAP-Elites) · orquestación
packages/psych      psicometría, CERO dependencias
  model       IRT 2PL con suelo de azar fijo · el puente exacto con la escala Elo
  calibrate   máxima verosimilitud marginal (EM de Bock-Aitkin)
  surveillance  r_pbis, atractores, suelo empírico · cuarentena por puntuación z
  select      máxima información de Fisher + exploración de lo poco servido
  regress     cresta y árboles impulsados; la validación cruzada elige, y puede
              concluir que el modelo no aporta nada sobre la fórmula que ya hay
  choice      logit condicional de elección de error, condicionado a haber fallado
  diagnose    en qué se equivoca un usuario más de lo que su habilidad predice
packages/render     escena -> SVG y tableros por filas (única capa con coma flotante)
packages/cli        la herramienta: contrato del banco EPSO, export, validación, manifiesto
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
   la correspondencia entre celdas como el ojo. Si demostrara la unicidad mirando el
   ADN, estaría demostrando que el ejercicio es resoluble por el generador, no por
   una persona.

   Llevar esto en serio obligó a una corrección que resultó ser la más rentable del
   proyecto. Con elementos idénticos que se desplazan en círculo, el emparejamiento
   de menor movimiento los cruza, y el tablero se volvía irresoluble. La salida no
   era buscar mejores correspondencias: **ahí no hay ninguna que encontrar**, porque
   si los elementos son indistinguibles ninguna asignación es la verdadera, ni para
   el validador ni para una persona. Lo que se lee es el movimiento del conjunto.

Y una cuarta que emergió al añadir familias: **una familia es una lista de carriles.** Una serie
es un carril de seis; una matriz 3×3 son tres carriles de tres por filas más tres por columnas;
una analogía son dos carriles de dos. El solver, los distractores y el evaluador de calidad
trabajan contra carriles y no saben qué es una matriz. `analogy` se implementó sin tocar ninguno
de los tres.

Y algo que sólo se aprende midiendo: **una invariante que nadie comprueba no existe.** El doc
de tests declaraba desde el principio que ningún elemento se dibuja fuera del lienzo; al escribir
por fin ese test, el 10,7 % de las figuras se salía y el navegador las recortaba. Declaraba
también que dos escenas distintas producen imágenes distinguibles, y se comprobaba comparando
cadenas de SVG —más débil, y justo en la dirección peligrosa: dos cadenas distintas pueden pintar
lo mismo. Al compararlas de verdad aparecieron tres defectos que el modelo simbólico no podía ver,
entre ellos que el canal de relleno es invisible sobre una línea o un arco.

Con un límite que conviene decir: la abstracción cubre las reglas que se aplican **a lo largo** de
un carril. Los operadores conjuntistas no son de ésos —relacionan las tres celdas de un carril
entre sí— y por eso tienen interfaz propia, vía de construcción propia y rama propia en el solver,
en lugar de fingir que encajan. `H` contiene ahora dos clases de hipótesis que compiten en la misma
escala de MDL, que es lo que hace que la comprobación de unicidad siga significando algo.

## Documentación de diseño

`docs/00` visión, riesgos y frontera determinista/IA · `01` arquitectura y stack ·
`02` modelo de figura · `03` lenguaje de reglas y catálogo · `04` familias ·
`05` generación y seeds · `06` solver y validación · `07` distractores ·
`08` calidad y dificultad · `09` modelo de datos · `10` dónde tiene sentido la IA ·
`11` estrategia de tests · `12` MVP y hoja de ruta · `13` plan de QA y auditoría ·
`14` el motor como herramienta y el banco para la plataforma EPSO.
