# 12 · MVP y hoja de ruta

## 12.1 Criterio de alcance del MVP

El MVP debe demostrar **la tesis del proyecto**, no su superficie. La tesis es:

> Podemos generar ejercicios ilimitados, saber con certeza la respuesta, demostrar que es única y
> explicar por qué cada distractor es falso.

Por tanto el MVP incluye el validador completo (que es lo difícil) y prescinde de todo lo
accesorio: cuentas de usuario, adaptatividad, ML, familias exóticas.

## 12.2 Fases

### Fase 0 · Cimientos (`packages/engine/src/core`)

- PRNG determinista y divisible (`xoshiro128**` + `SplitMix64`).
- Retículos de atributos con `clamp` / `wrap` / `fail`.
- Modelo `Scene` / `Item` / `Glyph` / `Attrs`, inmutable.
- Serialización canónica y hash FNV-1a.
- `canonicalKey` con normalización por grupo de simetría.
- Correspondencia entre escenas por coste mínimo (sin usar ids).
- **Entregable verificable**: I1–I10 y I19–I21 en verde.

### Fase 1 · Reglas y familia `series`

- Interfaz `RuleOperator` y registro extensible.
- Operadores: `CONST`, `ALTERNATE`, `CYCLE`, `PROGRESSION`, `ACCEL_PROG`, `ROTATE`, `SLOT_SHIFT`,
  `REFLECT`, `COUNT_DELTA` → cubren las 25 primeras reglas del catálogo.
- Familia `series` (5 + incógnita, 5 opciones).
- `apply`, `holds`, `infer`, `perturb`, `cost`, `describe` para cada operador.
- **Entregable**: I11–I18 en verde; se genera una serie válida con solución conocida.

### Fase 2 · Generador, solver y distractores

- Muestreo de programas con la invariante de independencia de canales.
- CSP de escena semilla.
- Solver con descomposición por canales, `infer` dirigido por datos y poda MDL.
- Las cinco puertas G1–G5.
- Mutaciones M1–M11 y selección con restricciones (cobertura + anti-singleton).
- **Entregable**: gauntlet de 20 000 ítems sin violaciones (I22–I30).

### Fase 3 · Renderizado

- `scene → SVG` determinista, paleta negro/gris/blanco, tramas.
- Layouts `free`, `grid`, `ring`, `row`, `stack`.
- Rasterizado para la puerta perceptual G4.
- **Entregable**: I31–I35 y golden tests.

### Fase 4 · Aplicación web

- `/practice`: resolver, cronómetro, explicación tras responder.
- `/admin`: cola de revisión con ADN, derivación, puntuaciones y etiquetado.
- `/studio`: laboratorio — fijar seed y config, ver el ítem y su validación al detalle.
- API: `POST /api/generate`, `POST /api/attempts`, `GET /api/exercises/:id`.
- **Entregable**: se puede resolver un test de 20 ítems y revisarlos.

### Fase 5 · Persistencia y aprendizaje básico

- Prisma + Postgres con el esquema del doc 09.
- Registro de intentos con contexto completo.
- Elo online para usuario e ítem.
- `item_stats` y alarma por `r_pbis`.
- **Entregable**: la dificultad de un ítem se mueve con los datos reales.

### Fase 6 · Familias · **hecha**

- Abstracción de **carriles** en `Family` (doc 04.1), que sustituye a `transitions()`.
- Familias `grid 2×2`, `grid 3×3` y `analogy`, registradas y servidas por las tres vistas web.
- Operador `DISTRIBUTE` para carriles cortos, donde «ciclo» no es afirmable con los datos.
- Elección de eje **por canal** en el solver: una matriz cuyo tono sigue las filas y cuyo tamaño
  sigue las columnas se resuelve sin lógica específica de matrices.
- Canales **biaxiales** en el generador, que es lo que hace bidimensional a una matriz.
- Corrección del coste activo: cuenta lo que varía, no lo que no se llama `CONST`.
- **Entregable**: cuatro familias, 54 tests en verde, r de 0,73 a 0,87 según familia.

Lo que **no** entró, y por qué: los operadores conjuntistas (`SET_OP`). Son ternarios y
posicionales —las dos primeras casillas libres, la tercera derivada— y eso no es una regla
distinta sino una vía de construcción y de validación distintas. Forzarlos dentro de
`inferSeries`/`holdsSeries` habría producido un operador que miente sobre su propia semántica
(doc 03.4). Pasan a la fase 7 con interfaz propia.

### Fase 7 · Operadores conjuntistas · **hecha**

- Interfaz `TernaryOperator` aparte de `RuleOperator`, con los cuatro operadores
  `SET_UNION`, `SET_INTERSECT`, `SET_XOR` y `SET_DIFF`.
- Familia `setgrid`: matriz 3×3 donde cada fila es un trío `(A, B, A ⊕ B)`.
- Rama conjuntista en el solver: `H` contiene ahora dos clases de hipótesis que compiten en la
  misma escala de MDL.
- Distractores propios (M12-M15): operador equivocado, operandos invertidos, copia de un operando,
  relación aplicada a la fila equivocada, y perturbaciones que **conservan el cardinal**.
- Condición de **solape propio** en el muestreador, que es lo que garantiza que la evidencia
  identifique cuál de las cuatro relaciones es la del ítem.
- Propiedad `independentLanes` en `Family`.
- **Entregable**: cinco familias, 61 tests en verde, `setgrid` con r = 0,83 en su banda 6-9.

Tres defectos que esta familia destapó en código que llevaba desde la fase 2, todos corregidos y
todos documentados donde corresponde:

| Defecto | Dónde | Efecto |
|---|---|---|
| «Ningún operador infiere» se leía como «el tablero es inexplicable» | `costForAxis` (doc 06.2) | Un elemento visto una sola vez volvía irresoluble el tablero entero, clave incluida |
| Una traza sin evidencia se «explicaba» a coste 1 | `costForAxis` (doc 06.2) | Bastaría inventar un elemento por casilla para justificar cualquier tablero |
| `effectiveRules` y `hasExpensiveRule` leían `program.bindings` | `quality/score.ts` (doc 08.4) | Números plausibles y sistemáticamente bajos, sin error visible |

Ninguno se habría encontrado leyendo el código: los tres aparecieron midiendo por familia.

### Auditoría posterior a la fase 7

Una revisión sistemática del sistema, verificando cada sospecha contra el código en vez de
afirmarla, encontró catorce problemas. Se corrigieron trece; el decimocuarto —modelar
`program.ternary` como unión discriminada en vez de campo opcional, hoy 23 ramas en 10
ficheros— se deja porque el rendimiento decrece y no afecta a ningún comportamiento.

Los tres graves, por orden de impacto sobre el usuario:

| # | Problema | Medida |
|---|---|---|
| 1 | Figuras recortadas por el lienzo | 10,7 % de las escenas, 51 % en layout `row`, hasta un 24 % del ancho cortado → **0 %** |
| 2 | La clave se obtenía sin contestar, con `abandoned: true`, sin coste de Elo y de forma repetible | cerrado; demostrado antes y después contra el servidor |
| 3 | Tres fallos de concordancia en los textos de derivación («todos los elementos **gira**», «de el elemento») | corregidos en un solo sitio, con tests |

Y los de diseño, todos con su corrección:

- **Dos roturas de capa** que invalidaban el criterio del doc 04.4: los distractores importaban de
  `families/defs/setgrid.js` y el generador ramificaba sobre `family.id === 'setgrid'`. Ahora la
  familia declara `programKind` y `sceneFromSlots` vive en el núcleo. Hay tests de arquitectura
  que lo vigilan: un criterio que nadie comprueba se erosiona solo, y éste se había erosionado.
- **`mdl_intended` y `mdl_min` en escalas distintas**, mostrados juntos en la interfaz. Se añade
  el par realmente comparable (`mdl_intended_rules` / `mdl_active_min`) y se etiqueta el resto.
- **R9 (sobreexposición) declarado y no mitigado**: `rule_signature` se escribía, se indexaba y no
  se consultaba nunca. Medido, una sola firma cubría el 30 % de `grid3x3`. Hay tope del 25 % por
  familia al sembrar; la firma mayor baja al 27 % con 15 ítems, que es el tope.
- **`ensureBank` no reponía por familia**: al añadir la quinta, el guardia global se cumplía con
  el banco viejo y no se sembraba nunca. Obligaba a borrar la base a mano.
- **Alarma falsa de discriminación**: `pearson` devolvía 0 con varianza nula, y el panel acusaba
  de «doble solución» a cualquier ítem respondido por cinco usuarios nuevos. Ahora devuelve
  `null`: no saber no es lo mismo que saber que no.
- **Exposición determinista**: `pickForAbility` sin desempate aleatorio servía siempre los mismos
  ítems, y uno que nunca se sirve nunca corrige su Elo inicial.
- **Cola de revisión ciega a una familia entera**: ordenada por calidad ascendente, los ítems
  conjuntistas (95 casi sin varianza) no aparecían jamás. Que una familia puntúe alto no prueba
  que esté bien, sólo que las penalizaciones no la discriminan.
- Tres nociones del tamaño del canal `count`, `freeCells` duplicando el tablero en el ADN (5,6x)
  y métricas calculadas sin mostrar.

Una nota sobre el método, porque se repitió tres veces: **de las catorce sospechas iniciales, dos
eran falsas** (el arranque en frío del Elo sí usa la dificultad a priori; `anticue.ok` sí se usa,
en `select.ts`) y dos mediciones intermedias fueron inválidas antes de dar un número fiable.
Verificar contra el código antes de afirmar no es una formalidad.

### Fase 8 · Lectura de conjunto · **hecha**

La limitación que el doc 06.3 documentaba desde la fase 6: con elementos idénticos
que se desplazan cíclicamente, el emparejamiento de coste mínimo los cruza y el
tablero se rechazaba con `UNSOLVABLE`.

La corrección no fue buscar mejores correspondencias sino reconocer que **ahí no hay
ninguna que encontrar**: con elementos indistinguibles, lo que se lee es el
movimiento del conjunto. `H` gana una hipótesis acotada —los `size` desplazamientos
uniformes posibles, verificados sobre el multiconjunto— que compite en la misma
escala de MDL que la lectura por trazas.

- `UNSOLVABLE` en `series`: del 10 % al 4,7 % de los intentos.
- Aceptación al alza en las cuatro familias no conjuntistas (`analogy` 26,5 → 40,4 %).
- `r` de `series` de **0,72 a 0,87**, el mayor salto del proyecto: la dificultad
  estaba mal medida en los tableros que sí se aceptaban.
- Las matrices pierden el tramo alto (3–10 → 3–8), y es correcto: si el tablero
  admite la lectura de conjunto, es más fácil de lo que se medía.

Queda pendiente de la fase 8 el operador `COMBINE` (`c = a ± b` sobre un canal
numérico). Es ternario como los conjuntistas, y la interfaz `TernaryOperator` ya
sirve; lo que falta es decidir qué significa «sumar tamaños» sin desbordar el
retículo, que es una decisión de diseño y no de implementación.

### Techo y variedad de las matrices

Una revisión del estado tras la fase 8 encontró dos huecos que ninguna prueba señalaba porque
ninguna los medía:

- Las matrices **no producían ni un solo ejercicio de dificultad 9 o 10**: cero de 75 en 2×2 y en
  3×3. No era una verdad sobre las matrices —el material real las tiene durísimas— sino el límite
  del repertorio: sólo `slot` y `rot` podían gobernar los dos ejes.
- La variedad era pobre y desigual. 7 y 8 combinaciones de reglas distintas en 75 ítems, con una
  sola cubriendo el 30 % del banco; `setgrid`, sólo **2**.

Ambas se corrigieron ampliando lo que el motor sabe hacer, no la fórmula que lo mide:

| | antes | después |
|---|---|---|
| Canales biaxiales | `slot`, `rot` | + `tone`, `fill` |
| Lógicas máximas en una matriz | 4 | 5 (sólo familias multieje) |
| Formas de rejilla en `setgrid` | 2 | 4 (2×2, 2×3, 3×2, 3×3) |
| Firma R9 de un conjuntista | el operador | operador × rejilla |

Resultado medido: las matrices pasan del 0 % al 19 % y 12 % de ejercicios de dificultad ≥ 9 y
recuperan el rango 2–10 y 3–10; sus combinaciones distintas suben de 7-8 a 23-27; `setgrid` pasa de
2 a 13 y su aceptación baja de 71,6 % a 67,2 %, entrando por fin en la banda sana.

En el banco sembrado, `grid 3×3` tiene ahora **quince firmas distintas en quince ejercicios**.

De paso, el test I34 —que compara imágenes— encontró un tercer caso de atributo invisible, hermano
de los dos anteriores: **mezclar blanco con blanco es blanco a cualquier densidad**, así que con el
tono en blanco los cinco niveles de relleno se pintan idénticos. Dos opciones que sólo diferían en
el relleno eran iguales en pantalla. Corregido en `canonItem`, donde el interior de una figura pasa
a depender de tres condiciones simétricas en vez de dos.

### Frontera cliente/servidor y hash de contenido

Dos deudas que la auditoría nombró y dejó abiertas, cerradas ahora:

- **`content_hash` de 32 bits** para una promesa de generación ilimitada. Pasa a 64
  (doc 09.8), y el índice a `UNIQUE`, de modo que dos seeds que produjeran el mismo
  ejercicio ya no lo publican dos veces. El hash que siembra el PRNG se queda en 32
  bits y separado: cambiarlo alteraría todos los ejercicios existentes.
- **Datos del cliente sin validar.** `latencyMs` y `nChanges` son exactamente las
  variables que alimentarán el IRT y el modelo de arranque en frío. Un valor
  negativo, infinito o absurdo no produce ningún error: se guarda, contamina la
  mediana, y el modelo que salga de ahí será peor sin que nada avise. Es el dato
  corrupto más caro, el que parece bueno. Ahora hay topes explícitos, y la lista de
  exclusión —que CONSTRUYE la consulta SQL— tiene un máximo, porque sin él era el
  navegador quien decidía el tamaño de la consulta que ejecuta el servidor.

### Fase 9 · Operadores aritméticos · **hecha**

`COMBINE_ADD` y `COMBINE_SUB` sobre el número de elementos, y la familia `countgrid`: una matriz
3×3 donde cada fila es `(A, B, A ⊕ B)` y la relación cuenta en vez de mirar posiciones.

La pregunta de diseño que este documento dejó abierta era «qué significa sumar tamaños sin
desbordar el retículo». La respuesta fue no sumar tamaños: **el canal natural es el conteo**, donde
el índice del retículo ES el valor y no hay que traducir nada. Sumar índices de `sides` habría dado
que un triángulo más un cuadrado son un cuadrado, que es falso y además absurdo.

Lo que costó de verdad no fue el operador sino tres consecuencias que sólo aparecen al usarlo:

- **La interfaz ternaria estaba tipada por su primer caso de uso.** `combine(Set, Set): Set` era
  natural cuando los únicos ternarios eran conjuntistas, y ese tipo se había filtrado a seis sitios
  del motor. Ahora es a nivel de escena, con `derive` como única primitiva.
- **El solape propio era la consecuencia, no el principio.** La condición que hace válido un ítem
  conjuntista se generaliza a «ninguna relación rival produce la misma tercera casilla», que vale
  para cualquier repertorio y se comprueba sola.
- **Un distractor tiene que ser falso por la lógica ENUNCIADA** (doc 07.7). Las perturbaciones que
  conservan el cardinal son imprescindibles en una lógica de posiciones e inadmisibles en una de
  conteo: producen opciones que el enunciado no descarta.

Y una cuarta, conceptual, en el anti-pistas: **un rasgo que la propia lógica gobierna no es una
pista superficial**. Si la regla es «tantos elementos como las dos primeras juntas», contar no es
un atajo, es resolver el ejercicio. Sin esa distinción una familia aritmética era imposible de
generar —sus cinco opciones difieren precisamente en el número de elementos— y `SINGLETON_KEY` se
llevaba el 18 % de los intentos acusando a la lógica de ser una pista.

`countgrid` es la familia de banda más estrecha del catálogo (6-8, dos niveles). Se reporta como
es: su valor está en la variedad de tipo de ejercicio, no en la de dificultad.

### Fase 10 · Búsqueda por iluminación · **hecha**

MAP-Elites sustituye al muestreo con rechazo para sembrar el banco. El doc 10 lo recomendaba desde
el principio y la medición lo confirmó, pero con dos correcciones que merecen quedar escritas
porque las dos fueron errores míos de medición, no del algoritmo.

**Lo que costó de verdad no fue el algoritmo.** El diseño decía que «mutación y cruce son
triviales», y la mutación lo es; llegar a poder mutar no lo era. El generador entraba por la seed,
así que el genoma de facto era la seed — y una seed no tiene localidad. Hizo falta partir `generate`
en dos para que el genoma pase a ser el `RuleProgram`, que sí la tiene.

**La primera medición decía que había que abandonarlo.** En `series` daba 52 tipos frente a los 61
del muestreo con rechazo. La causa: las mutaciones inaplicables consumían presupuesto sin llegar al
validador. Corregido, sale 70 frente a 61.

**El archivo hay que saber vaciarlo, dos veces.** Ordenarlo por calidad concentraba los primeros N
en unas pocas celdas: `series` caía de 13 combinaciones distintas a 7 y su banda de dificultad de
1-10 a 4-7. Se recorre en abanico, intercalando dificultades. Pero el abanico intercalaba
**ordenando** por lo extremo del nivel, que entrega bloques enteros: el banco sembrado guardaba en
`grid3x3` un ejercicio de nivel 3, seis de 9 y ocho de 10, sin nada entre 4 y 8, teniendo el archivo
veintitrés de nivel 5. Ahora se reparte de uno en uno y esa familia cubre de 3 a 10 con dos por
nivel. La lección se repite: el archivo tenía la cobertura las dos veces, y la perdía al recortarlo.

Resultado a igual presupuesto (600 evaluaciones por familia), contando tipos distintos de ejercicio:

| Familia | Tipos: rechazo → iluminación | Combinación más repetida |
|---|---|---|
| `series` | 61 → **70** | 14 % → **4 %** |
| `grid 3×3` | 62 → **101** | 7 % → **2 %** |
| `setgrid` | 6 → **10** | 38 % → **30 %** |

En el banco sembrado, `analogy` y `grid 3×3` tienen ahora **quince combinaciones distintas en
quince ejercicios**, y la siembra completa de las seis familias baja de unos treinta segundos a
unos diez.

Queda anotado un matiz del principio P4 que esta fase obliga a precisar: el ADN reproducible es el
**programa más la seed**, no la seed sola, porque un ejercicio del archivo viene de una cadena de
mutaciones que la seed no reconstruye. Los dos campos se guardan desde la fase 5, así que no hubo
que cambiar el esquema — sólo dejar de afirmar algo más fuerte de lo que era cierto (doc 05.5).

### Fase 11 · Calibración psicométrica y selección por información

Hecha. Paquete nuevo `packages/psych` (cero dependencias): modelo IRT, calibración por máxima
verosimilitud marginal con EM de Bock–Aitkin, vigilancia de ítems y selección adaptativa.

**Dos correcciones al plan.** Este documento decía «2PL (Python)» y las dos mitades resultaron
equivocadas. Lo de 2PL, porque el doc 08 escribía debajo la fórmula del 3PL con `c` estimado, que
es el parámetro peor identificado de la psicometría; se fija `c = 1/opciones` y el suelo de azar
se comprueba midiéndolo, no ajustándolo. Lo de Python, porque el algoritmo son dos bucles y un
sistema 2×2 — Python habría costado un segundo runtime y otra copia del modelo de datos, de forma
permanente, para no aportar nada. Volverá a estar justificado el día que hagan falta priores
jerárquicos o equiparación entre formas.

**Lo que la simulación enseñó y el diseño no.** Sobre una cohorte de 900 usuarios y 23.400
respuestas, en una copia en memoria del banco real:

| | Antes | Después |
|---|---|---|
| Error medio de la dificultad (logits) | 1,281 (Elo) | **0,566** (IRT) |
| Discriminación `a` | no representable | recuperada, r = 0,56 |
| Ítems servidos alguna vez | 48 de 86 | **86 de 86** |
| Ítem con doble solución inyectado | 5 respuestas, sin detectar | 167 respuestas, retirado (z = 4,5) |

> Cifras de `npm run cohorte` con 2.000 usuarios y semilla fija. **Las de la
> primera versión de esta tabla (0,521 → 0,155) no se pueden reproducir**: el
> guion sorteaba la entrega con `Math.random()` y con `RANDOM()` de SQL, así que
> daba números distintos en cada pasada —el error medido saltaba de 0,53 a 0,66
> entre dos ejecuciones idénticas— y aquí se publicaron como si fueran medidas.
> Corregido en el repaso de §12.6. La columna «antes» procede de aquellas
> ejecuciones y se conserva sólo como orden de magnitud.

La tercera fila es el hallazgo. Maximizar información sin más servía la mitad del banco, y lo que
quedaba fuera no era arbitrario: **un ítem corrupto se esconde solo**. Como los buenos lo fallan,
su Elo sube, parece durísimo y deja de parecerse a la habilidad de nadie, así que nunca acumula
las respuestas que lo delatarían. Reservar el 15 % de las entregas para lo menos observado es el
bandit que el doc 10.2 dejó apuntado, y sin él la vigilancia del doc 08.5 es decorativa.

**Y un error propio, medido.** Los umbrales de retirada eran correlaciones fijas. Sobre un banco
con un único defecto retiraron 23 ítems, 22 sanos — no por estar mal elegidos sino por ser del
tipo equivocado: caían dentro del ruido de muestreo, y con cuatro distractores por ítem el banco
hacía cientos de contrastes a la vez. Ahora se alarma por puntuación z con corte en 3. P10 fija el
resultado: 80 ítems sanos, 24.000 respuestas, **cero retiradas**.

Hoy `npm run irt` sobre el banco real responde que no hay datos y no hace nada. Ése es su
comportamiento correcto: un ajuste sobre veinte respuestas no da parámetros malos, da parámetros
con la forma exacta de un resultado y nada dentro, y la selección los usaría como conocimiento.

### Fase 12 · Arranque en frío, elección de distractor y diagnóstico

Hecha. Tres modelos nuevos en `packages/psych`, 42 características del ADN en el motor, y cuatro
tablas: `item_coldstart`, `coldstart_runs`, `choice_coefficients`, `choice_runs`.

**Tercera corrección al plan, del mismo tipo que las dos de la fase 11.** El doc decía «GBM», y eso
presupone que hace falta un modelo no lineal. Se implementan cresta y árboles impulsados, y la
elección la hace la validación cruzada con los datos que haya. Con 60 ítems —el orden de magnitud
realista durante mucho tiempo— gana la cresta, 0,200 frente a 0,417.

**Y el resultado más útil de la fase es una negativa.** Sobre la cohorte simulada, con 86 ítems
calibrados, el modelo de 42 columnas da 1,027 de error contra 0,920 de la fórmula estructural sola:
no mejora, y el trabajo termina sin escribir una sola predicción. Eso no es un fallo, es la fase
funcionando. Un modelo con cincuenta parámetros siempre parece mejor dentro de la muestra; sin una
puerta que exija ganar fuera de ella, la fase D se habría desplegado por inercia y habría empeorado
el arranque en frío creyendo que lo modernizaba.

**Dos errores propios, los dos encontrados midiendo:**

*El logit mezclaba dos etapas.* Meter la clave en el mismo sorteo que los distractores recuperaba
los atractivos plantados sólo a medias (r = 0,55). Resolver tiene dos etapas —ver la regla o no, y
sólo entonces elegir entre lo que parece— y la primera ya la modela el IRT. Condicionando a haber
fallado: **r = 0,92**, con cada etiqueta recuperada casi exacta.

*La vigilancia confundía un buen distractor con uno corrupto.* El contraste «esta opción se lleva
más fallos de los que le tocan» retiró **41 ítems sanos de 86**, porque su hipótesis nula —los
fallos se reparten por igual— es falsa por construcción: el doc 07 entero se dedica a fabricar
errores desigualmente tentadores. Lo que distingue una segunda lectura válida no es cuánta gente
elige la opción sino quién: al distractor tentador lo eligen los débiles. La dominancia pasó a ser
aviso para revisión humana; la retirada la deciden las correlaciones con la habilidad. P17 lo fija.

### Fase 13 · Hueco interior, instrucciones y el intruso

Hecha. Tres familias de novedades y los cuatro puntos cerrados. Casi todo lo que ha costado no
estaba en el plan: cada pieza nueva sacó a la luz un defecto anterior, que es lo que suele pasar
cuando se estira una abstracción.

**`missing_middle`** (doc 04, F2). `[C1][C2][?][C4][C5]`. El plan daba por hecho que obligaría a
hacer invertibles los operadores; no hace falta, porque el tablero se construye entero hacia
adelante y luego se TAPA una casilla. La bidireccionalidad es una propiedad del resultado y se
mide (I56): sobre 171 ejercicios, las 171 claves reproducen la casilla de la derecha y ningún
distractor lo consigue. Aceptación 42,0 %.

Lo que encontró de paso, y vale más que la familia: **dos hipótesis del solver que no podían ser
falsas** (doc 06.2). Reentrar por el extremo opuesto en un retículo que no es un ciclo, y
`DISTRIBUTE` sobre un carril único, donde el conjunto de valores se lee del propio carril que se
está explicando. Llevaban ahí desde la fase 2 y ninguna familia anterior las activaba. Corregidas:
`series` pasa del 33,0 % al 38,0 % de aceptación sin tocar un umbral.

**`MARKER_OP`** (doc 03, O16). Tercera clase de hipótesis en `H`, con interfaz propia por el mismo
motivo que los ternarios. Medido, hace lo que el doc prometía a medias: **sube el suelo y no el
techo**. Ningún ítem con instrucción baja de 6, que es exactamente lo que se quería —no se puede
fabricar uno fácil ni queriendo—, pero no llega al 10; los que llegan son seriales de tres
lógicas. No se corrige subiéndole el coste a mano: si resulta ser más difícil de lo que la fórmula
dice, eso lo tienen que decir los datos, y es justo la pregunta que la calibración de la fase 11
existe para contestar.

**Ítems de dificultad extrema.** Medido sobre 4.084 ejercicios de las ocho familias, con las tres
piezas de la fase ya dentro:

| Familia | r (pedida vs medida) | Niveles que alcanza |
|---|---|---|
| `series` | 0,82 | 1–10 |
| `missing_middle` | 0,80 | 2–10 |
| `grid 2×2` | 0,71 | 2–10 |
| `grid 3×3` | 0,72 | 3–10 |
| `analogy` | 0,87 | 2–10 |
| `setgrid` | 0,85 | 6–9 |
| `countgrid` | **0,56** | 6 y 8 |
| `odd_one_out` | 0,77 | 1–9 |

El **10,2 %** del total alcanza dificultad ≥ 9 y cinco familias llegan al 10, así que el tramo
extremo existe y no hay que forzarlo.

**Siete de ocho cumplen el objetivo de r ≥ 0,70 del doc 12.5 y `countgrid` no**, con 0,56. La
causa está documentada desde la fase 9 (doc 04): con dos operadores y una banda de dos niveles,
sólo produce dificultades 6 y 8, y una variable que toma dos valores no puede correlacionar bien
con una que toma diez. Es un indicador sin cumplir y conviene que se lea así, no como un detalle
de redondeo; lo que lo arreglaría es ampliar su repertorio de operadores, no retocar la fórmula.

Sobre la cobertura: el objetivo de «al menos 20 ítems válidos en cada nivel 1–10» se cumple en
agregado, pero **no familia por familia**, y ninguna lo cumple sola. `setgrid`, `countgrid` y
`odd_one_out` tienen huecos estructurales —el espacio de sus lógicas es discreto y hay niveles
que ningún tablero alcanza—; las cinco seriales cubren de punta a punta.

**`odd_one_out`** (doc 04, F5). La única familia con la pregunta invertida: no hay casilla tapada
y la respuesta es una de las celdas a la vista. El motor se ramifica UNA vez, por
`questionKind: 'intruder'`, y de ahí salen tres consecuencias que no son negociables: no hay
distractores que fabricar (las otras cuatro celdas son las otras cuatro opciones), que la clave
aparezca en el tablero no es un defecto sino la definición, y la puerta de unicidad pregunta otra
cosa — quita la opción del conjunto en vez de sustituir una incógnita por ella.

El riesgo que el doc anunciaba era real y está medido: el 23 % de los intentos muere por
`AMBIGUOUS`, y es el único motivo de rechazo que dispara. Con el 77 % de aceptación esta familia
está por encima de la banda sana del doc 12.5, igual que `setgrid`, y por el mismo motivo —el
muestreo construye en vez de sortear—; la comprobación de que ninguna puerta se ha dormido no es
un razonamiento sino I61-I63, que rompen un tablero sano a propósito.

De paso apareció un hueco propio: **la vía del intruso no tenía G1**. G5 se conforma con que
exista UNA lectura, así que un tablero donde el rasgo que separa no fuera el declarado habría
pasado, con una derivación hablando de otra cosa. Ahora se comprueba contra el ADN.

**Y la lección de calibración de la fase.** Dos de las tres piezas nuevas resultaron mal MEDIDAS,
no mal construidas, y de formas opuestas: las instrucciones suben el suelo y no el techo, y el
intruso se quedaba entre 1 y 5 porque se cobraba sólo el predicado final y no las dimensiones que
hay que descartar para llegar a él. La segunda se corrigió —la correlación pasó de 0,56 a 0,76— y
la primera se deja para que la contesten los datos, que es de quien es esa pregunta.

### Fase 14 · Las celdas vacías como diagnóstico del catálogo

Hecha. `npm run cobertura`. El doc 10.3 prometía que un hueco del archivo «señala con precisión qué
operador nuevo hace falta», y eso es ahora un informe que se ejecuta.

Lo que costó no fue calcularlo: fue **conseguir que no mintiera**. Tres versiones intermedias
producían informes convincentes y falsos, y las tres están contadas en el doc 10.3 porque el
patrón se repite en este proyecto:

1. **En el mapa del archivo, «celda vacía» no está definido**, porque su eje de firma es una cadena
   descubierta y no se puede enumerar lo que nunca se ha visto. El diagnóstico necesitaba un mapa
   con ejes enumerables a priori.
2. **Los cortes del eje visual estaban donde no separaban nada**: puestos mirando la fórmula, no la
   distribución real, dejaban el 90 % de los ítems en una sola banda.
3. **Una celda vacía tiene cuatro motivos y sólo uno es información.** El cuarto —lo prohíbe
   `GenConfig.maxItems`, no el catálogo— no estaba previsto y afectaba a seis familias.

Y el criterio para distinguir «no puede» de «no llegó» falló dos veces: con una pasada, y con dos
de presupuesto creciente. **Lo que domina es la semilla, no el presupuesto**, que es lo que I52 ya
había enseñado en la fase 13 y que no supe aplicar aquí hasta tropezar otra vez. La versión que se
queda replica con tres semillas independientes y sólo afirma lo que las tres confirman.

**Lo que el diagnóstico dice hoy**, con tres pasadas de 600 evaluaciones por familia:

| | Cuántas | Qué piden |
|---|---|---|
| Celdas inalcanzables | 3 | un operador **más caro que no añada figuras** |
| Niveles que las familias saltan | 8 | palancas **con más pasos** |
| Huecos sin veredicto | 6 | más **presupuesto** de búsqueda |

Las tres inalcanzables son de `odd_one_out` —dificultad 9 y 10 con complejidad baja, y 10 con
media— y la cuenta viene con ellas: haría falta coste activo ≈ 12,8 y el operador más caro del
catálogo cuesta 10. Los ocho saltos son de `countgrid` (no produce 7, 8 ni 9) y de `odd_one_out`
(no produce 5, 6 ni 7 en complejidad baja), y explican **medido** el r = 0,56 de `countgrid` que
el doc 12.5 tenía como indicador incumplido: no le falta potencia, le faltan pasos.

Conviene subrayar lo que esto es y lo que no es. No es una lista de tareas obligatorias: es la
primera vez que el sistema puede decir qué NO sabe hacer sin que nadie lo intuya. Y viene con una
propiedad que las pruebas fijan (I65-I67): **con una sola pasada no afirma nada**.

| Fase | Contenido |
|---|---|
| 15 | Cerrar los huecos que la fase 14 señala: un predicado de figura única (`odd_one_out`) y más pasos en la palanca de `countgrid` |

## 12.6 Repaso de errores (posterior a la fase 12)

Un repaso con el código ya escrito, buscando no lo que falla al ejecutarse sino lo que se afirmó y
dejó de ser cierto. Cinco hallazgos, ordenados por lo que costaría no haberlos visto.

### 1 · Las mediciones publicadas no eran reproducibles

`npm run cohorte` sorteaba la entrega con `Math.random()` y con `RANDOM()` de SQL. La semilla del
guion gobernaba las respuestas pero no la selección, así que **dos ejecuciones idénticas daban
cifras distintas**: el error medido saltaba de 0,53 a 0,66, y el titular de «49 % menos» a «61 %
menos». Esos números estaban en este documento y en los mensajes de commit presentados como
mediciones.

Es el peor de los cinco porque no rompe nada: produce números plausibles, distintos cada vez, y
nadie vuelve a ejecutar el guion para comprobarlo. La fuente de azar se inyecta ahora en
`pickForAbility`, y el desempate de la exploración se hace en JavaScript en vez de en SQL para que
haya **una sola** fuente. Verificado: dos pasadas seguidas dan cifras idénticas.

### 2 · La cuarentena disparaba contra nadie

`listForReview` ordena la cola por calidad ascendente y se escribió antes de que existiera la
cuarentena. Nunca se actualizó, así que un ítem retirado por la vigilancia —la señal más fuerte que
el sistema sabe emitir sobre un ejercicio— entraba en la cola como cualquier otro.

Y peor de lo que parece: **los ítems corruptos puntúan alto**. Pasaron las cinco puertas; por eso
son corruptos y no rechazados. Así que la señal más fuerte del sistema mandaba el ítem al final de
una cola ordenada por sospecha, donde no lo vería nadie. Ahora lo no publicado encabeza la cola.

### 3 · La fase 12 no tenía entrada sobre datos reales

Los tres modelos de la fase 12 sólo se ejecutaban dentro de la cohorte simulada. `npm run irt`
existía para la fase 11 y nadie extendió el guion. Un despiste, no una decisión: los tres comparten
condición —no pueden correr sin intentos— y fuente. Ahora `npm run irt` ejecuta el lote entero.

### 4 · Una promesa escrita en un comentario y no cumplida

`explainSelection` se escribió en la fase 11 con esta justificación: *«sirve para poder EXPLICAR una
entrega, que es la misma exigencia que el proyecto se impone con los ejercicios: si no se puede
demostrar por qué se sirvió éste, es magia»*. Y después no se conectó a nada.

La selección adaptativa era la única parte del sistema que decidía algo sin dar razones, en un
proyecto donde cada ejercicio trae su derivación y cada distractor su etiqueta. Ahora `npm run irt`
imprime, para tres niveles de habilidad, qué serviría y con cuánta información. `getIrt`, del mismo
lote y también sin usar, se ha borrado.

### 5 · Lo que el repaso NO encontró

Comprobado y sigue en pie: la fuga de la clave por `abandoned: true` (cerrada, y el comentario que
la explica sigue junto al código), las figuras dentro del lienzo (I32-I34 en verde), la separación
de capas del doc 04.4 (los cuatro tests de arquitectura pasan con el fichero de características
nuevo), y las 42 características escritas en las 86 filas del banco.

### Lo que los cinco tienen en común

Ninguno es un error de programación. Los cinco son **afirmaciones que dejaron de ser ciertas sin que
nada fallara**: una medición que cambia sola, una cola que ignora una señal que no existía cuando se
escribió, una fase sin puerta de entrada, un comentario que promete lo que el código no hace. El
tipo de error que una suite de tests no puede cazar, porque no hay nada que ejecutar que se ponga
rojo — y el que aparece al releer lo escrito preguntando «¿esto sigue siendo verdad?».

## 12.3 Alcance exacto del MVP (checklist del enunciado)

| Requisito | Estado en el MVP |
|---|---|
| Representación de figuras | Completa, con retículos y layouts |
| ≥ 10 reglas | 7 operadores seriales × 8 canales × 2 semánticas de borde, más 4 conjuntistas: **más de 30** instanciaciones muestreables |
| ≥ 3 familias | `series`, `missing_middle`, `grid 2×2`, `grid 3×3`, `analogy`, `setgrid`, `countgrid`, `odd_one_out` → **8** |
| Generación procedural | Sí, reproducible por seed |
| Solucionador | Sí, con las cinco puertas |
| Distractores | Sí, 11 tipos de mutación etiquetados |
| Validación automática | Sí, incluida unicidad de hipótesis |
| Renderizado SVG | Sí, exportable |
| Interfaz para resolver | Sí |
| Interfaz de administración | Sí |
| Almacenamiento de resultados | Sí, con contexto para reanálisis |
| Modelos neuronales | **Ninguno**, por diseño |

## 12.4 Qué queda deliberadamente fuera del MVP

- Autenticación real (basta sesión anónima con `session_id`). **Con DOS consecuencias
  que conviene tener escritas**, y la segunda la encontró la auditoría del doc 13:

  1. `userKey` llega del navegador sin autenticar, así que cualquiera puede enviar la
     de otro y envenenar su habilidad estimada. Se valida la FORMA —identificador
     opaco y acotado— pero la identidad real exige autenticación. Hasta entonces, los
     datos sirven para calibrar el banco, no para certificar a nadie, y el doc 08 no
     debe apoyarse en ellos para nada individual.
  2. **`POST /api/reviews` retira ítems de circulación, y tampoco está autenticado.**
     Un veredicto descalificatorio pone el ítem en cuarentena de inmediato; los
     identificadores son enumerables porque `GET /api/exercises` los devuelve y siguen
     un patrón previsible. Un script corto vacía el banco. Es más fuerte que (1):
     envenenar la habilidad propia degrada un dato de un usuario, retirar ítems degrada
     el producto para todos.

     Lo que hay puesto, que no cierra el agujero pero da con qué cerrarlo: la reseña se
     guarda siempre, la RETIRADA exige la cabecera `x-admin-token` **cuando la variable
     `ADMIN_TOKEN` está configurada**, y la retirada es reversible —un veredicto `valid`
     de un revisor devuelve el ítem a circulación—. Sin la variable se comporta como
     antes, para no romper el uso local. **En cualquier despliegue hay que ponerla.**
- Adaptatividad (los ítems se sirven por dificultad a priori).
- Cualquier modelo entrenado (no hay datos todavía; entrenar sería ficción).
- ~~Familias `missing_middle` y `odd_one_out`~~ — **implementadas en la fase 13**, y la previsión
  se cumplió: hacía falta el validador maduro. `odd_one_out` no habría sido posible sin la puerta
  de unicidad por MDL, y `missing_middle` sacó a la luz dos hipótesis del solver que llevaban
  desde la fase 2 sin poder ser falsas.
- El operador `COMBINE` (`c = a ± b` sobre un canal numérico): es ternario como los conjuntistas,
  pero sobre atributos en vez de sobre presencia. La interfaz `TernaryOperator` ya sirve; lo que
  falta es decidir qué significa «sumar tamaños» sin que el resultado desborde el retículo.
- Exportación a PDF, temporizadores de examen, ranking.

## 12.5 Indicadores de éxito del MVP

Medibles, no opinables:

| Indicador | Objetivo |
|---|---|
| Tasa de aceptación del generador | 20–70 % (banda revisada; ver nota) |
| Violaciones de invariantes en 10⁶ ítems | **0** |
| Ítems marcados "ambiguo" por revisor humano | < 3 % de los publicados |
| Reproducción por seed | 100 % |
| Tiempo de generación + validación por ítem | < 50 ms |
| Cobertura de dificultad | al menos 20 ítems válidos en cada nivel 1–10 |
| Correlación dificultad pedida / medida | r ≥ 0,70 en cada familia |

El primero merece atención: **una tasa de aceptación demasiado alta es tan mala señal como una
demasiado baja.** Si el 90 % de lo generado pasa la validación, es casi seguro que alguna puerta
no está haciendo su trabajo.

La banda se fijó primero en 5–30 % y se corrigió al medir. Con un muestreador ingenuo, que sortea
parámetros y confía en que cuelen, una aceptación baja es lo normal. Al construir la escena
semilla resolviendo las precondiciones y al comprobar la condición de periodo antes de montar el
tablero, la aceptación sube al 56 % **sin relajar ninguna puerta**: los rechazos que quedan son
fallos de validación reales (`UNSOLVABLE`, `RULE_FAILED`), no ruido de muestreo.

Es un matiz que importa: una banda calibrada para un generador tonto habría acabado premiando al
generador tonto. El indicador de que las puertas funcionan no es la tasa en sí, sino que el
gauntlet no encuentre violaciones de invariantes entre los ítems aceptados.

Medición actual por nivel: d=2 → 23 %, d=4 → 37 %, d=6 → 51 %, d=8 → 42 %, d=10 → 59 %.
