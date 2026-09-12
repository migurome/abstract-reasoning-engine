# 04 · Familias de ejercicios

## 4.1 La abstracción: una familia es un tablero y un conjunto de transiciones

Una familia **no** define reglas ni figuras. Define únicamente:

1. la **geometría del tablero** (cuántas celdas, cómo se disponen, cuál es la incógnita);
2. los **ejes** disponibles y qué pares de celdas debe explicar cada eje;
3. las **restricciones** sobre qué operadores admite.

Esto es lo que permite añadir familias sin tocar el núcleo: el generador, el solver, el generador
de distractores y el evaluador de calidad trabajan sobre `Transition[]`, no sobre "series" ni
"matrices".

### De transiciones a **carriles**: una corrección del diseño inicial

El diseño original exponía `transitions(axis): Transition[]`, una lista de pares
`(origen → destino)`. Al implementar la familia `grid` quedó claro que era la abstracción
equivocada, por una razón concreta: un par aislado no permite comprobar una regla con **memoria**.
`ACCEL_PROG` (+1, +2, +3…) o un ciclo de periodo 3 no son propiedades de una transición, sino de
una **secuencia ordenada**. Con transiciones sueltas habría que reconstruir el orden dentro del
solver, es decir, deshacer justo lo que la abstracción acababa de destruir.

La versión implementada expone **carriles**: listas ordenadas de índices de celda.

```ts
export interface Family {
  readonly id: FamilyId;
  readonly cellCount: number;
  readonly unknownIndex: number;
  readonly axes: readonly Axis[];
  readonly optionCount: number;           // 5 (formato EPSO)
  readonly epsilon: number;               // margen de unicidad (doc 06)

  /** Listas ORDENADAS de índices de celda. Una regla del eje explica cada carril entero. */
  lanes(axis: Axis): readonly (readonly number[])[];

  build(program: RuleProgram): Result<readonly Scene[]>;

  /** Disposición visual: filas de índices. Lo único que el renderer necesita saber. */
  visualRows(): readonly (readonly number[])[];

  prompt(): string;
}
```

Con esto, las cuatro familias del MVP son la misma cosa vista de cuatro maneras:

| Familia | Ejes | Carriles |
|---|---|---|
| `series` | `seq` | 1 carril de 6 |
| `grid 2×2` | `row`, `col` | 2 carriles de 2 + 2 carriles de 2 |
| `grid 3×3` | `row`, `col` | 3 carriles de 3 + 3 carriles de 3 |
| `analogy` | `seq` | 2 carriles de 2 (`[A,B]` y `[C,?]`) |
| `setgrid` | `row` | 3 carriles de 3, independientes entre sí |
| `countgrid` | `row` | 3 carriles de 3, independientes entre sí |

La propiedad clave se conserva y se refuerza: una regla debe explicar el carril **entero**, no
sólo la transición que lleva a la incógnita. Es la formalización de la advertencia del manual
EPSO: *"si la lógica que has descubierto no explica los 5 dibujos + solución, es que no vale"*.

Y hay una consecuencia que valida la abstracción mejor que cualquier argumento: la familia
`analogy` resultó ser **dos carriles de dos**, y no necesitó ni una línea en el solver, ni en los
distractores, ni en el evaluador de calidad.

## 4.2 Las 5 familias

### F1 · `series` — Serie lineal (familia insignia, formato EPSO)

```
[ C1 ][ C2 ][ C3 ][ C4 ][ C5 ][ ?? ]        opciones: A B C D E
```

- **Celdas visibles**: 5 (configurable 3–6). **Incógnita**: la última.
- **Eje**: `seq`. **Transiciones**: `(C1→C2), (C2→C3), (C3→C4), (C4→C5), (C5→?)` — **5 transiciones**.
- **Aridad**: unaria.
- **Nota de diseño**: con 5 transiciones la restricción es fuerte, y eso es bueno. Una hipótesis
  espuria tiene que acertar cinco veces seguidas para sobrevivir, lo que reduce drásticamente la
  ambigüedad frente a una matriz 2×2 (una sola transición por eje).
- **Reglas típicas**: `ROT_*`, `ORBIT_*`, `GRID_SHIFT`, `CYCLE_TONE3`, `SIZE_PROG`, `COUNT_*`.
- **Dificultad natural**: 3–9 según el número de lógicas simultáneas (2 lógicas ≈ 4/10,
  3 lógicas con una acelerada ≈ 8/10).

### F2 · `missing_middle` — Serie con hueco interior

```
[ C1 ][ C2 ][ ?? ][ C4 ][ C5 ]
```

- Idéntica a F1 salvo que la incógnita es **interior**.
- **Por qué merece ser una familia propia**: elimina la estrategia de extrapolación ciega. El
  candidato debe verificar la regla **hacia atrás y hacia adelante** simultáneamente. Sube la
  dificultad sin subir la complejidad del programa, que es exactamente lo que se quiere para
  generar ítems difíciles pero limpios.
- **Consecuencia técnica prevista, y que no se cumplió**: el plan decía que los operadores
  tendrían que ser **invertibles**. No lo son y no hace falta que lo sean. El tablero se construye
  entero hacia adelante desde la semilla y luego se **tapa** una casilla, así que nunca hay nada
  que despejar. La bidireccionalidad no es un requisito de la construcción sino una **propiedad
  del resultado**, y como tal se mide en vez de suponerse: I56 pone cada opción en el hueco, avanza
  un paso y comprueba que sólo la clave reproduce la casilla que ya está a la vista. Sobre 171
  ejercicios, las 171 claves la reproducen y ningún distractor lo consigue.
- El sí cumplido: **es el mejor test de corrección del motor**. Fue esta familia la que sacó a la
  luz dos hipótesis demasiado laxas del solver que llevaban ahí desde el principio (doc 06.2).

### F3 · `grid` — Matriz r×c (cubre 2×2 y 3×3)

```
2×2:  [A][B]        3×3:  [A][B][C]
      [C][?]              [D][E][F]
                          [G][H][?]
```

- **Ejes**: `row`, `col`, y opcionalmente `diag`.
- **Transiciones**: para 3×3, eje `row` = `{A→B, B→C, D→E, E→F, G→H, H→?}`.
- **Aridad**: unaria, binaria (`A ⊕ B = C`) y matricial (`DISTRIBUTE`).
- **2×2 tiene sólo 2 transiciones por eje**: es intrínsecamente propensa a la ambigüedad, así que
  el umbral de unicidad debe ser **más estricto** aquí, y el presupuesto de hipótesis alternativas
  se amplía. No es una familia "fácil": es una familia *frágil*.
- **3×3** es el terreno natural de `SET_OP` y `DISTRIBUTE`.

### F4 · `analogy` — A : B :: C : ?

```
[ A ] → [ B ]        [ C ] → [ ? ]
```

- **Transiciones**: `{A→B, C→?}`. Sólo **una** transición observable.
- Es la familia con **menos evidencia** y, por tanto, la de mayor riesgo de ambigüedad. Mitigación
  obligatoria: `A` y `C` deben diferir lo bastante como para que la transformación `A→B` sólo
  admita una lectura. Se impone una comprobación adicional: si `A→B` admite ≥2 hipótesis de coste
  similar que difieren al aplicarse a `C`, se rechaza.
- Compensación: es excelente para aislar **una** regla con nitidez, ideal para ítems de
  diagnóstico ("¿domina el usuario la rotación?").

### F5 · `odd_one_out` — El intruso

```
[ 1 ][ 2 ][ 3 ][ 4 ][ 5 ]   → ¿cuál no encaja?
```

- **Mecánica invertida**: no hay incógnita; la respuesta *es* una de las celdas mostradas.
- 4 celdas satisfacen un predicado `P` (invariante estructural: mismo nº de lados, simetría
  bilateral, tono constante...); una lo viola.
- **Riesgo específico y severo**: es trivialmente fácil que *varias* celdas sean "la rara" por
  criterios distintos. La validación debe comprobar que **ningún otro predicado del espacio `H_pred`
  señala a otra celda**. Es una condición más dura que la de las demás familias.

**Implementada en la fase 13, y el riesgo era exactamente el que decía.** El 23 % de los intentos
se rechaza por `AMBIGUOUS`, y es el único motivo de rechazo que dispara: casi todo lo demás lo
evita el muestreo construyendo. `H_pred` son diez rasgos de CELDA con coste MDL —el glifo, el
tono, el número de lados, el de figuras, las posiciones ocupadas, la variedad de formas, la
paridad y la simetría de la disposición— y la puerta los prueba todos, incluidos los que el
muestreador no sabe construir. Que el prefiltro sea más estrecho que la puerta es deliberado: al
revés se cuelan ítems ambiguos, que es la lección que dejó `setgrid`.

**Cómo se mete variedad sin crear criterios rivales.** Un intruso donde las cuatro conformes son
idénticas se resuelve sin razonar; uno con variedad sorteada al azar tiene dos respuestas. La
condición exacta es:

> el rasgo CRITERIAL se reparte 4-1; **todo lo demás se reparte 5-0 o 3-2**.

Un reparto 3-2 no señala a nadie. Da variedad y no puede convertirse en criterio, y se comprueba
solo: `readIntruders` sólo admite lecturas con exactamente una celda discrepante.

**Lo que hubo que corregir al medir, y es el hallazgo interesante de esta familia.** La primera
versión cobraba como coste de lectura sólo el predicado —entre 1 y 3— y la familia entera se
quedaba entre las dificultades 1 y 5, incluidos ítems que a ojo son difíciles. No era un fallo de
la fórmula del doc 08.4 sino **una magnitud mal medida**: en las familias seriales `mdlActiveMin`
es el coste de describir el TABLERO con todos sus canales, y aquí se estaba cobrando sólo la frase
final. Falta cobrar las dimensiones que VARÍAN y no son el criterio, porque descartarlas una a una
es literalmente el trabajo de resolver. Con el residuo incluido, la escala cubre de 1 a 9 y la
correlación entre dificultad pedida y medida sube de **0,56 a 0,76**.

**Y una limitación que conviene no maquillar**: la familia no produce ítems de dificultad 3 a 5 ni
de 10. El espacio de predicados es discreto y el coste residual salta de rasgo en rasgo, así que
hay niveles que ningún tablero alcanza. Es el mismo tipo de estrechez que `countgrid`, y como allí,
se prefiere decirlo a inventar una palanca que rellene el hueco sin significar nada.

## 4.3 Cuadro resumen

| Familia | Celdas | Evidencia | Riesgo ambigüedad | `epsilon` | Estado |
|---|---|---|---|---|---|
| `series` | 5+1 | Alta | Bajo | 5 | **implementada** |
| `grid 2×2` | 3+1 | Baja | **Alto** | 5 | **implementada** |
| `grid 3×3` | 8+1 | Alta | Bajo-medio | 3 | **implementada** |
| `analogy` | 3+1 | **Muy baja** | **Muy alto** | 6 | **implementada** |
| `setgrid` | 8+1 | Alta (2 ejemplos completos) | Medio | 4 | **implementada** |
| `countgrid` | 8+1 | Alta (2 ejemplos completos) | Bajo | 3 | **implementada** |
| `missing_middle` | 4+1 | Alta (4 transiciones, sujetas por los dos lados) | Bajo | 3 | **implementada** |
| `odd_one_out` | 5 | n/a (predicado) | **Muy alto** | 4 | **implementada** |

La columna "evidencia" es el mejor predictor de problemas: **a menos transiciones observables,
más estricta debe ser la puerta de unicidad**. `epsilon` es exactamente esa palanca, y la
declara la familia, no el solver.

### Lo que midió la implementación

Tasas de aceptación con `strictness: normal`, 400 intentos por familia repartidos en los diez
niveles de dificultad:

| Familia | Aceptación | Rechazo dominante | r objetivo/medida | Rango de dificultad |
|---|---|---|---|---|
| `series` | 35,2 % | `NO_PROGRAM_FOUND` | 0,87 | 1–10 |
| `grid 2×2` | 45,7 % | `DEGENERATE_BOARD` | 0,75 | 2–10 |
| `grid 3×3` | 44,6 % | `DEGENERATE_BOARD` | 0,78 | 3–10 |
| `analogy` | 39,9 % | `RULE_FAILED` | 0,89 | 2–10 |
| `setgrid` | 87,0 % | `SINGLETON_KEY` | 0,85 | 6–9 |
| `countgrid` | 33,8 % | `NOT_ENOUGH_DISTRACTORS` | 0,60 | 6–8 |

Tres lecturas que la tabla de riesgo predijo y los datos confirman:

- **`analogy` es la familia cara**, y por el motivo anunciado: con una sola transición observable,
  el rechazo dominante es `AMBIGUOUS`. Su `epsilon = 6` está haciendo su trabajo; el precio es
  descartar tres de cada cuatro seeds. Es el reparto correcto: generar cuesta microsegundos,
  publicar un ítem de doble solución cuesta la confianza en el producto.
- **Las matrices no llegan a la dificultad 1, y no pueden.** Una matriz sin regla de columna
  repite la primera columna en todas las filas, así que su mínimo estructural son dos lógicas.
  La escala de dificultad es global —un 6 significa lo mismo en todas las familias, que es lo que
  el Elo necesita—, así que las matrices ocupan la parte media-alta. Normalizar por familia haría
  que el mando pareciese funcionar mejor a costa de que el número dejase de ser comparable.
- **`DEGENERATE_BOARD` domina en 3×3** porque nueve celdas dan muchas más ocasiones de repetir una
  casilla que seis.

### La variedad de `setgrid` no puede venir de las reglas

Hay una medida que obligó a replantear esta familia. Con cuatro operadores en total —y sólo XOR y
diferencia en el tramo alto— la firma de reglas daba **2 combinaciones distintas en 75
ejercicios**. Un usuario que practicara conjuntistas difíciles vería la misma lógica una y otra
vez, y el tope de sobreexposición del doc 12 no puede crear una variedad que el motor no tiene.

La salida no era inventar más operadores: no hay más operaciones de conjuntos. Lo que distingue de
verdad dos ítems conjuntistas es **la forma de la rejilla**: un XOR sobre cuatro posiciones y otro
sobre nueve no se parecen en nada al resolverlos. Muestrear entre 2×2, 2×3, 3×2 y 3×3 según la
dificultad sube el recuento a **13 combinaciones reales**, y la firma R9 pasa a incluir la rejilla
para medir lo que de verdad se repite.

### La aceptación de `setgrid` y por qué el 87 % no es una puerta rota

Conviene seguir esta cifra porque se movió tres veces y cada movimiento enseña algo. Estuvo en
71,6 %, bajó a 67,2 % al añadir formas de rejilla —más variedad, más fallos— y volvió a subir a
**87 %** al exigir que la relación se distinga de TODAS sus rivales y no sólo de las muestreadas en
esa dificultad. Está muy por encima de la banda sana (20-70 %) que el doc 12 declara, y el criterio
de ese documento es claro: una aceptación demasiado alta es tan mala señal como una demasiado baja,
porque sugiere que alguna puerta dejó de mirar.

Medido por motivo de rechazo, la sospecha se concreta: **sólo rechazan el anti-pistas y la
selección de distractores. G1 a G5 no descartan nada.** Eso admite dos explicaciones muy distintas
—que el muestreador construya tableros ya válidos, o que una puerta esté rota— y la diferencia no
se resuelve razonando.

Se resuelve rompiendo un tablero a propósito. `test/gauntlet/gates.test.ts` manipula la clave de un
ejercicio aceptado y comprueba que G3 y G5 lo cazan, que el anti-pistas detecta una clave que
destaca, y que la relación no se cumple sobre un tablero de otra familia. Las puertas están vivas.
La tasa es alta porque comprobar al construir es más barato que construir para tirar, que es la
ingeniería correcta; la banda del doc 12 se calibró para familias de muestreo con rechazo y no
describe a éstas.

### F7 · `countgrid` — matriz aritmética 3×3

Cada fila es un trío `(A, B, A ⊕ B)` donde la relación es sobre el NÚMERO de elementos: la tercera
casilla tiene tantos como las dos primeras juntas, o los de la primera menos los de la segunda. Es
el ítem de conteo del material real, y la lógica más antigua que existe.

**Comparte todo con `setgrid` salvo la relación**, y eso era precisamente lo que había que
comprobar de la abstracción: geometría, carriles, construcción y validación son las mismas, así
que las dos familias se construyen con la misma función y sólo se diferencian en su *plan* — qué
relaciones admiten y cómo es una celda libre suya.

La diferencia que sí importa está en la **disposición**. Los conjuntistas necesitan una rejilla
porque su lógica habla de qué huecos están ocupados; los aritméticos necesitan una FILA rellenada
por orden, porque su lógica habla de cuántos elementos hay y no de dónde. Sin esa convención la
regla no determinaría la figura (doc 03.4).

Es la familia de **banda más estrecha del catálogo: 6–8, con sólo dos niveles alcanzados**. La
dificultad sale casi entera del operador —la suma es la lectura que todo el mundo intenta primero,
la resta no— y el ancho de la fila apenas mueve la aguja: contar siete puntos en vez de cinco es
algo más lento, pero no es otro problema. Se podría subir el peso de la complejidad visual en la
fórmula y obtener un número mejor, y sería exactamente el ajuste cosmético que el doc 08 rechaza.
Su valor está en la variedad de TIPO de ejercicio, no en la de dificultad.

### F6 · `setgrid` — matriz conjuntista 3×3

Cada FILA es un trío independiente `(A, B, A ⊕ B)`. Tres filas: las dos primeras son ejemplos
completos de la relación, la tercera lleva la incógnita.

Es familia propia y no una variante de `grid` por tres razones, y la primera basta:

1. **La construcción es otra.** `grid` deriva toda la matriz de una semilla aplicando reglas; aquí
   las dos primeras celdas de cada fila son LIBRES y sólo la tercera se deriva. No es la misma
   función con otros parámetros.
2. **No hay eje de columnas.** Las filas son independientes por diseño. Si las columnas tuvieran
   además su propia lógica, el ítem tendría dos sistemas compitiendo; el material real tampoco lo
   hace.
3. **La evidencia es mejor de lo que sugiere «una sola lógica».** Dos filas completas son dos
   demostraciones independientes de la relación — mejor que las cinco transiciones de una serie
   encadenada, donde un error de lectura se propaga.

Todos los elementos son idénticos a propósito (mismo glifo, mismos atributos): lo único que la
lógica manipula es la presencia. Un ítem conjuntista con figuras distintas invitaría a buscar
reglas de atributo que no existen. Es invariante comprobada (I39).

`setgrid` introdujo además la propiedad `independentLanes`, que cambia qué significa que dos
celdas del tablero sean idénticas. En una serie o una matriz, dos celdas iguales son información
perdida: la estructura no avanza. Aquí cada fila es una demostración aparte, y que una celda de la
fila 1 coincida con otra de la fila 3 no resta nada. Lo que se sigue exigiendo siempre es que no
se repitan celdas DENTRO de un carril ni que la clave aparezca ya en el tablero.

## 4.4 Cómo se añade una familia nueva

1. Crear `families/defs/miFamilia.ts` implementando `Family`.
2. Registrarla en `families/registry.ts`.

Y ya está. En particular **no** hay paso 3: `visualRows()` es la disposición visual, así que el
renderer no necesita un caso nuevo, y la interfaz web recorre `allFamilies()` para poblar sus
selectores. Tampoco se toca el generador, ni el solver, ni los distractores, ni la calidad, ni la
base de datos.

Se verificó al implementar `grid` y `analogy` en la fase 6: los dos ficheros de familia, una línea
en el registro, y ningún cambio en el núcleo salvo los que mejoraron el núcleo *para todas* las
familias (la elección de eje por canal en el solver, y contar como activos los canales que varían
en vez de los que no se llaman `CONST`). Ése es el criterio de éxito del diseño de esta capa.
