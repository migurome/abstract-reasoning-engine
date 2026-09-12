# 03 · Lenguaje de reglas (DSL) y catálogo inicial

## 3.1 Decisión de diseño: operadores genéricos, no reglas ad hoc

La tentación natural es escribir una regla por comportamiento: `rotar90`, `crecerTamaño`,
`cambiarColor`... Con 30 reglas es manejable; con 300 es inmantenible y, peor, **el solver tendría
que conocerlas una a una**.

El diseño correcto factoriza en dos ejes ortogonales:

```
REGLA CONCRETA  =  OPERADOR  ×  CANAL  ×  SELECTOR  ×  EJE  ×  PARÁMETROS
```

- **Operador** (16 en total): la forma matemática de la transformación (`PROGRESSION`, `CYCLE`,
  `SET_OP`...). Es lo que se implementa en código.
- **Canal**: sobre qué atributo actúa (`size`, `rot`, `tone`, `count`, `slot`, `glyph`, `sides`...).
- **Selector**: a qué elementos (todos, los de un glifo, el del slot k, el n-ésimo por tamaño...).
- **Eje**: dirección de la relación (`seq`, `row`, `col`, `diag`).
- **Parámetros**: enteros del retículo (`delta`, `valores`, `periodo`...).

Así, 16 operadores × ~10 canales × ~5 selectores generan **cientos de reglas concretas** con un
solver que sólo necesita entender 16 formas. Es la diferencia entre un catálogo y una gramática.

## 3.2 La interfaz `Rule`

```ts
export interface RuleOperator<P extends Params> {
  readonly id: OperatorId;
  readonly category: 'const' | 'arith' | 'geom' | 'attr' | 'set' | 'struct' | 'meta';
  readonly baseCost: number;                 // coste MDL base
  readonly channels: readonly Channel[];     // canales sobre los que puede actuar
  readonly arity: 'unary' | 'binary';        // unary: f(cell_i) -> cell_{i+1}
                                             // binary: f(cell_a, cell_b) -> cell_c
  readonly layouts?: readonly LayoutKind[];  // restricción de anclaje

  /** ADELANTE — determinista y total: o produce una escena, o falla explícitamente. */
  apply(input: ApplyInput<P>): Result<Scene>;

  /** ATRÁS — dada una secuencia observada, propone los parámetros compatibles.
   *  Es el corazón del solver: convierte la búsqueda en enumeración dirigida por los datos
   *  en lugar de fuerza bruta sobre el espacio de parámetros. */
  infer(input: InferInput): readonly P[];

  /** VERIFICACIÓN — ¿estos parámetros explican TODAS las transiciones dadas? */
  holds(scenes: readonly Scene[], params: P, ctx: Ctx): boolean;

  /** DISTRACTORES — mutaciones plausibles, cada una con su etiqueta de error. */
  perturb(params: P, ctx: Ctx): readonly Perturbation<P>[];

  /** COSTE MDL de esta instancia concreta. */
  cost(params: P): number;

  /** EXPLICACIÓN estructurada (se traduce a texto por plantillas). */
  describe(params: P, ctx: Ctx): Derivation;
}
```

Cuatro observaciones sobre por qué esta interfaz y no otra:

1. **`infer` es tan importante como `apply`.** Sin inferencia hacia atrás, el validador tendría
   que probar todo el producto cartesiano de parámetros. Con `infer`, cada operador mira los
   datos y devuelve *sólo* los parámetros compatibles (típicamente 0, 1 o 2). Esto convierte
   una búsqueda exponencial en una casi lineal, y es la mitigación principal del riesgo R2.
2. **`holds` es independiente de `apply`.** Es una comprobación redundante a propósito: un test
   de propiedad verifica `holds(apply(...))` para todo parámetro, de modo que un error en una de
   las dos implementaciones se detecta en CI en lugar de en producción.
3. **`perturb` vive en el operador**, no en un módulo de distractores global. Sólo el operador
   sabe qué error es plausible sobre sus parámetros (invertir el signo de un giro sí, invertir el
   de una unión de conjuntos no significa nada).
4. **`cost` depende de los parámetros**, no sólo del operador: girar 90° es más simple que girar
   45°, y un ciclo de 2 es más simple que uno de 4.

## 3.3 El programa de reglas (el "ADN")

```ts
export interface RuleProgram {
  readonly seedScene: Scene;               // escena base de la primera celda
  readonly bindings: readonly Binding[];   // reglas activas
}

export interface Binding {
  readonly op: OperatorId;
  readonly channel: Channel;
  readonly selector: Selector;             // { kind:'all' } | { kind:'glyph', g } | { kind:'slot', i } | ...
  readonly axis: Axis;                     // 'seq' | 'row' | 'col' | 'diag'
  readonly params: Params;
}
```

### Invariante de independencia de canales

> **Dos bindings del mismo eje no pueden escribir sobre el mismo canal del mismo selector.**

La invariante es **por eje, no global**, y esa precisión es lo que hace posibles las matrices.
Que el mismo canal avance por filas *y* por columnas no es un conflicto: es la construcción
`fila^c(columna^r(semilla))`, que satisface las dos reglas a la vez y produce
`valor(r,c) = semilla + Δfila·c + Δcolumna·r`.

De hecho es la diferencia entre una matriz de verdad y dos series pegadas. Si cada canal vive en
un solo eje, entonces cada canal es **constante a lo largo del otro eje**, y ésa es la lectura más
barata que encuentra el solver: la matriz se resuelve leyendo filas y columnas por separado.
Medido sobre 400 matrices generadas así, el coste activo salía 0,0 y ninguna pasaba de dificultad
7 (ver el cierre del doc 08).

Un canal biaxial exige dos cosas del operador, las dos comprobables:

1. **Relativo, no absoluto.** `CYCLE` escribe `valores[c mod k]` ignorando lo que hubiera: la
   regla de filas borraría la de columnas y ésta quedaría decorativa (rechazo
   `RULE_ELIMINATES_NOTHING` garantizado). Sirven `PROGRESSION` y `COUNT_DELTA`.
2. **Retículo cíclico (`wrap`).** Con saturación, el recorrido acumulado de los dos ejes desborda
   y la última fila sale aplastada contra el tope; además dejaría de existir *una* progresión
   común a todos los carriles, que es lo que el solver busca.

Cuatro canales las cumplen: `slot`, `rot`, `tone` y `fill`. Los dos primeros son los cíclicos
amplios y producen las matrices reconocibles del material real —el punto que se desplaza en
diagonal, la figura que gira en los dos sentidos—; los otros dos recorren su escala y vuelven a
empezar, que es lo mismo que hace un ciclo y se lee igual de bien bajando por las columnas que
avanzando por las filas.

`size` y `sides` quedan fuera a propósito aunque técnicamente podrían: que una figura enorme pase
de golpe a ser diminuta, o un octógono a triángulo, se lee como un error de dibujo y no como una
regla.

El repertorio se midió antes de ampliarlo, y la medida es la que obligó a hacerlo. Con sólo `slot`
y `rot`, **las matrices no producían ni un solo ejercicio de dificultad 9 o 10** —cero de 75 en
ambas—, y su variedad era ínfima: 7 y 8 combinaciones distintas de reglas en 75 ítems, con una
sola cubriendo el 30 % del banco. Con cuatro canales biaxiales y una quinta lógica en el tramo más
alto pasan a 27 y 23 combinaciones y recuperan la escala entera.

La quinta lógica se concede **sólo a familias de varios ejes**. Una serie con cuatro lógicas sobre
seis casillas satura los retículos y se rechaza casi siempre; una matriz tiene dos ejes donde
repartirlas.

Se verifica en construcción y da tres beneficios de golpe:

- las reglas son genuinamente **independientes** (requisito explícito del evaluador de calidad);
- el orden de aplicación es irrelevante → el resultado es determinista sin fijar un orden;
- **el solver se descompone por canales**: buscar hipótesis para `size` y para `rot` son problemas
  separados. El espacio de búsqueda pasa de ser el **producto** de los canales a ser su **suma**.

Esta invariante es, con diferencia, la decisión que más impacto tiene en el rendimiento y la
demostrabilidad del validador.

### Coste MDL de un programa

```
L(programa) = Σ_bindings [ op.cost(params) + coste(selector) + coste(eje) ] + coste(seedScene)

coste(selector):  all=0  glyph=1  slot=2  nth=2  compuesto=3
coste(eje):       seq=0  row=0    col=1   diag=2
coste(seedScene): 0.5 · nº_items + 0.25 · nº_glifos_distintos
```

`L` es la magnitud que define la unicidad (doc 06) y alimenta la dificultad a priori (doc 08).

## 3.4 Los 16 operadores

| Op | Nombre | Aridad | Coste base | Semántica |
|---|---|---|---|---|
| O01 | `CONST` | unaria | 1 | El canal no cambia a lo largo del eje |
| O02 | `ALTERNATE` | unaria | 2 | Alterna entre dos valores (periodo 2) |
| O03 | `CYCLE` | unaria | k | Recorre cíclicamente k valores |
| O04 | `PROGRESSION` | unaria | 2 | `v += delta` con `clamp`/`wrap`/`fail` |
| O05 | `ACCEL_PROG` | unaria | 4 | `v += delta0 + accel·i` (velocidad variable) |
| O06 | `SECOND_ORDER` | unaria | 5 | `v_i = v_{i-1} + v_{i-2}` |
| O07 | `COMBINE` | binaria | 4 | `c = a ⊕ b`, `⊕ ∈ {+, −}` sobre canal numérico |
| O08 | `DISTRIBUTE` | matricial | max(4, k+1) | Los k valores aparecen exactamente una vez en el carril |
| O09 | `SLOT_SHIFT` | unaria | 2 | `slot += delta (mod n)` — desplazamiento/órbita |
| O10 | `ROTATE` | unaria | 2 | `rot += delta (mod 24)` |
| O11 | `REFLECT` | unaria | 3 | Refleja la escena sobre un eje `h/v/d1/d2` |
| O12 | `COUNT_DELTA` | unaria | 3 | Añade o elimina n elementos de un glifo |
| O13 | `SET_OP` | binaria | 4 | `∪`, `∩`, `⊕` (XOR), `∖`, complemento sobre slots ocupados |
| O14 | `PERMUTE_SLOTS` | unaria | 4 | Permutación fija del contenido entre slots |
| O15 | `NEST` | unaria | 3 | Un elemento pasa a estar contenido en otro |
| O16 | `MARKER_OP` | ternaria | 6 | Un glifo-marcador actúa como **instrucción** sobre el resto · **implementado** |

### Precondiciones de glifo: qué canal puede vivir sobre qué figura

Un canal cuyo efecto no se ve no es una regla, es ruido. Tres precondiciones, y las tres se
comprueban al ELEGIR los canales y no después, para que el muestreador reintente en vez de tirar
el programa entero:

| Canal | Exige | Por qué |
|---|---|---|
| `sides` | polígono o estrella | no existe fuera de ellos |
| `fill` | glifo rellenable | `line`, `cross`, `arrow` y `arc` se dibujan sólo con trazo (doc 02.5) |
| `rot` | orden de simetría que **divida 24** | con 24/n no entero, dos índices dan la misma figura |

La tercera es la menos evidente y la que más se notó. El retículo de rotación tiene 24 pasos de
15°; un pentágono o un heptágono tienen periodo 4,8 y 3,43 pasos. Con `rot6` y `rot23` sobre un
heptágono la diferencia real es de 2°. Dos consecuencias:

- El pentágono y la estrella de cinco puntas salen del repertorio rotable. Quedan el triángulo
  (3), el cuadrado (4), la cruz (4), la línea (2), la flecha y el arco (orden 1: sin simetría,
  los 24 giros son distintos y todos visibles).
- **`rot` y `sides` no pueden convivir en un programa.** `sides` recorre de 3 a 8 lados, así que
  tarde o temprano pasa por 5 o por 7 y los giros dejan de verse a mitad de la serie.

El precio está medido: la aceptación de `series` baja del 30,2 % al 24,2 %, y `r` de 0,79 a 0,72.
Es el reparto correcto. Generar cuesta microsegundos; publicar un ítem con dos opciones que se ven
iguales cuesta la confianza en el producto, y hasta que los tests compararon píxeles nadie sabía
que estaba ocurriendo.

### Estado real de implementación (v0.3.0)

Implementados y en producción: `CONST`, `ALTERNATE`, `CYCLE`, `PROGRESSION`, `ACCEL_PROG`,
`COUNT_DELTA` y `DISTRIBUTE`, más los cuatro conjuntistas `SET_UNION`, `SET_INTERSECT`,
`SET_XOR` y `SET_DIFF`. Los canales `slot` y `rot` cubren además el papel de `SLOT_SHIFT` y
`ROTATE`, que en esta arquitectura no son operadores distintos sino `PROGRESSION` sobre un canal
cíclico: factorizar operador × canal elimina esa duplicación del catálogo.

`DISTRIBUTE` merece una nota porque nació de un problema concreto de carriles cortos. Con tres
casillas y tres valores, «ciclo de periodo 3» y «los tres valores aparecen una vez cada uno» son
**indistinguibles a partir de los datos**: no hay una cuarta casilla que confirme la repetición.
La lectura honesta es la segunda, así que el generador emite `DISTRIBUTE` en vez de `CYCLE` cuando
`longitud_carril <= |valores|`. Su coste `max(4, k+1)` es mayor que el de `CYCLE` porque la
afirmación «cada valor exactamente una vez» es más fuerte que «se repiten en este orden».

### Los conjuntistas: una interfaz aparte, no un `RuleOperator` más

En la fase 6 se dejó escrito que los conjuntistas no encajaban en `RuleOperator`. La fase 7 los
implementó dándoles la razón: tienen interfaz propia, vía de construcción propia y rama propia en
el solver.

El motivo es estructural, no de comodidad. Todo `RuleOperator` es una función de la forma
`celda[i+1] = f(celda[i])`: se aplica **a lo largo** de un carril, paso a paso, y su inferencia
mira una serie de valores. Un conjuntista no es eso, es una relación **ternaria y posicional**:

- **No hay «valor siguiente».** `predict(serie)` no significa nada cuando la tercera casilla
  depende de las dos anteriores a la vez, no de la última.
- **No hay serie por elemento.** La relación es sobre el CONJUNTO de posiciones ocupadas de la
  celda entera, no sobre el atributo de un elemento seguido. De hecho los elementos son
  indistinguibles por construcción: lo único que la lógica manipula es la PRESENCIA.
- **La validación es otra.** Hay que comprobar una relación entre tres celdas, no que una serie
  cumpla una recurrencia.

Forzarlos dentro de `inferSeries`/`holdsSeries` habría producido un operador que miente sobre su
propia semántica. La interfaz real es mucho más pequeña:

```ts
export interface TernaryOperator {
  readonly id: TernaryOperatorId;
  readonly kind: 'set' | 'count';
  readonly cost: number;
  readonly text: string;
  /** Celda que la relación exige en tercer lugar. `null` si no es representable. */
  derive(a: Scene, b: Scene): Scene | null;
}
```

La interfaz es **a nivel de escena**, y la primera versión no lo era. Cuando los
únicos ternarios eran conjuntistas, `combine(Set, Set): Set` parecía natural — y ese
tipo se filtró a seis sitios del motor. En cuanto apareció un ternario ARITMÉTICO,
que relaciona cuántos elementos hay y no qué huecos ocupan, dejó de valer. Es el
coste habitual de tipar una abstracción por su primer caso de uso.

`derive` es además la ÚNICA primitiva: `ternaryHolds` se deduce de ella comparando
claves canónicas. Si fueran dos funciones podrían discrepar, y entonces el generador
construiría tableros que el validador no reconoce — o peor, al revés.

#### La convención de orden, sin la cual la regla no determina la figura

«La tercera casilla tiene tantos elementos como las dos primeras juntas» fija el
CUÁNTOS pero no el DÓNDE. Sin una disposición convenida, cualquier colocación con
ese número cumpliría el enunciado y habría media docena de opciones igual de
defendibles. Por eso los aritméticos rellenan desde el principio de la fila, y por
eso sus distractores **no pueden conservar el cardinal**: una opción con el número
correcto colocada de otra forma sería falsa para el motor —que la distingue por su
clave canónica— y verdadera para la explicación que lee el usuario. Un distractor
tiene que ser falso por la lógica ENUNCIADA.

| Op | Clase | Coste | Relación |
|---|---|---|---|
| `SET_UNION` | `set` | 4 | `C = A ∪ B` |
| `SET_INTERSECT` | `set` | 5 | `C = A ∩ B` |
| `SET_XOR` | `set` | 6 | `C = A △ B` |
| `SET_DIFF` | `set` | 7 | `C = A ∖ B` |
| `COMBINE_ADD` | `count` | 4 | `|C| = |A| + |B|` |
| `COMBINE_SUB` | `count` | 6 | `|C| = |A| − |B|` |

La **clase** no es una etiqueta decorativa: dice de qué habla la relación, y con ello
cuáles son sus RIVALES. Quien resuelve un ítem de conteo prueba a sumar y a restar;
no se le ocurre intersecar posiciones, porque las posiciones no están en juego.
Ofrecerle esa opción no sería un distractor plausible — y además era
contraproducente: sobre una fila rellenada por orden, la unión y la intersección
devuelven exactamente los operandos, así que el candidato colapsaba con el de
«copia una casilla» y el ítem se quedaba sin variedad de errores.

Los costes no son iguales, y la diferencia es psicológica y no formal: la unión es la lectura que
primero se intenta, la intersección la segunda, y el XOR obliga a mantener dos condiciones a la
vez. La diferencia, además, es la única **no conmutativa**, lo que obliga a fijarse en cuál de las
dos casillas va primero: por eso es la más cara.

#### La condición que hace válido un ítem ternario

Un ítem ternario sólo es válido si la evidencia identifica CUÁL de las relaciones es la suya:

> En cada carril, ninguna relación RIVAL produce la misma tercera casilla.

Empezó siendo una condición específica de los conjuntistas —«solape propio»: que los dos conjuntos
compartan algo y cada uno tenga algo suyo— deducida a mano para que las cuatro relaciones dieran
resultados distintos (invariante I37). Con operandos disjuntos falla: `A ∪ B = A △ B` y el ítem no
puede decidir entre las dos lecturas, ni un humano tampoco (invariante I38).

Pero el solape propio era la **consecuencia**, no el principio. Enunciada de forma general, la
condición vale para cualquier repertorio —incluido el aritmético, donde «solapar» no significa
nada— y se comprueba sola, sin razonar caso por caso.

Las rivales son **todas** las relaciones de la misma clase, no sólo las que la familia muestrea en
esa dificultad: el solver las prueba todas al buscar lecturas alternativas, así que filtrar por el
repertorio del momento dejaría el prefiltro más laxo que la puerta.

El generador lo comprueba al muestrear. Antes de imponerlo, más de la mitad de los rechazos en
dificultad alta eran ambigüedades de este tipo, detectadas correctamente por la puerta G5 pero
sólo después de construir el ítem entero para tirarlo.

`MARKER_OP` merece un comentario: corresponde a las *"órdenes o instrucciones"* del material EPSO
(un símbolo dentro de la casilla ordena, por ejemplo, invertir el color). Es cara en MDL (6)
porque introduce una indirección semántica, y es el operador que más eleva la dificultad
percibida con menos complejidad visual. Se reserva para dificultad alta.

**Implementado en la fase 13, y con una corrección medida al enunciado anterior.** No es un
`RuleOperator`: un operador de regla es `celda[i+1] = f(celda[i])` y su inferencia mira UNA serie
de UN canal, mientras que aquí el paso depende de otro canal de otro elemento de la misma casilla.
Es el mismo diagnóstico que llevó a los ternarios a tener interfaz propia (doc 03.4), y la misma
respuesta: una **tercera clase de hipótesis** en `H`, que compite con las otras dos en la misma
escala de MDL.

La corrección es sobre la dificultad. Medido sobre 288 ítems con instrucción frente a 407 sin
ella, en las mismas familias y los mismos niveles pedidos:

| | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|
| con instrucción | 21 | 145 | 105 | 17 | 0 |
| sin instrucción | 7 | 120 | 61 | 15 | 84 |

Lo que hace es **subir el suelo, no el techo**: ningún ítem de instrucción baja de 6, y eso es
justo lo que se quería — no se puede fabricar un `MARKER_OP` fácil ni queriendo. Pero no llega al
10, y los que sí llegan son programas seriales con tres lógicas. La razón está en la fórmula del
doc 08.4: una instrucción es UNA lógica efectiva, y el término que más pesa es el recuento.

Conviene no resolver eso subiéndole el coste a mano. Si un ítem de instrucción resulta ser más
difícil de lo que la fórmula dice, quien tiene que decirlo son los datos: es exactamente la
pregunta que la calibración IRT de la fase 11 existe para contestar, y ahora tiene un tipo de ítem
nuevo que medir.

## 3.5 Catálogo de las 30 reglas del MVP

Instanciaciones concretas `(operador × canal × parámetros)` que el generador puede muestrear en
la fase 1. La columna **Manual** indica la lógica del material EPSO que cubre.

### A · Constancia y periodicidad

| # | ID | Op | Canal | Parámetros | Coste | Manual |
|---|---|---|---|---|---|---|
| 1 | `CONST_GLYPH` | O01 | `glyph` | — | 1 | (base) |
| 2 | `CONST_COUNT` | O01 | `count` | — | 1 | (base) |
| 3 | `ALT_TONE` | O02 | `tone` | `[negro, blanco]` | 2 | Alternativas |
| 4 | `ALT_FILL` | O02 | `fill` | `[none, solid]` | 2 | Alternativas |
| 5 | `ALT_FLIP` | O02 | `flip` | `[0,1]` | 2 | Simetrías |
| 6 | `CYCLE_TONE3` | O03 | `tone` | `[negro, gris, blanco]` | 3 | Cambio de colores |
| 7 | `CYCLE_GLYPH3` | O03 | `glyph` | `[círculo, cuadrado, triángulo]` | 3 | — |
| 8 | `CYCLE_HATCH` | O03 | `hatch` | `[none, h, v]` | 3 | Cambio de colores |

### B · Progresiones numéricas

| # | ID | Op | Canal | Parámetros | Coste | Manual |
|---|---|---|---|---|---|---|
| 9 | `SIZE_PROG` | O04 | `size` | `delta=±1`, clamp | 2 | Cambio de tamaño |
| 10 | `SIDES_PROG` | O04 | `glyph.n` | `delta=±1`, clamp `3..8` | 2 | Suma/resta (2→3→4→5→6) |
| 11 | `STROKE_PROG` | O04 | `stroke` | `delta=±1`, clamp | 2 | — |
| 12 | `FILL_PROG` | O04 | `fill` | `delta=+1`, clamp | 2 | Cambio de colores |
| 13 | `COUNT_PROG` | O04 | `count` | `delta=±1` | 3 | Suma/resta de elementos |
| 14 | `COUNT_ACCEL` | O05 | `count` | `delta0=1, accel=1` | 5 | Suma/resta (+1,+2,+3) |
| 15 | `SIZE_ACCEL` | O05 | `size` | `delta0=1, accel=1` | 5 | Cambio de tamaño |
| 16 | `COUNT_FIB` | O06 | `count` | — | 5 | — |

### C · Geométricas

| # | ID | Op | Canal | Parámetros | Coste | Manual |
|---|---|---|---|---|---|---|
| 17 | `ROT_90` | O10 | `rot` | `delta=±6` | 2 | Giro |
| 18 | `ROT_45` | O10 | `rot` | `delta=±3` | 3 | Giro |
| 19 | `ROT_120` | O10 | `rot` | `delta=±8` | 3 | Giro |
| 20 | `ORBIT_1` | O09 | `slot@ring` | `delta=±1 (mod n)` | 2 | Giro / desplazamiento |
| 21 | `ORBIT_K` | O09 | `slot@ring` | `delta=±2, ±3` | 3 | Desplazamiento |
| 22 | `ORBIT_MULTISPEED` | O09 | `slot@ring` | `delta` distinto por selector | 3+2/extra | Giro o desplazamiento (velocidades distintas) |
| 23 | `GRID_SHIFT` | O09 | `slot@grid` | `(dr,dc)` con **wrap** | 3 | Desplazamiento (reentra por el lado opuesto) |
| 24 | `REFLECT_AXIS` | O11 | escena | `axis ∈ {h,v,d1,d2}` | 3 | Simetrías |
| 25 | `MIRROR_ALT` | O11+O02 | escena | espejo en pasos alternos | 4 | Simetrías |

### D · Conjuntistas y estructurales

| # | ID | Op | Canal | Parámetros | Coste | Manual |
|---|---|---|---|---|---|---|
| 26 | `SET_UNION` | O13 | `slots` | `∪` | 4 | Solapamiento |
| 27 | `SET_INTERSECT` | O13 | `slots` | `∩` | 4 | Solapamiento |
| 28 | `SET_XOR` | O13 | `slots` | `⊕` | 4 | Solapamiento |
| 29 | `SET_DIFF` | O13 | `slots` | `∖` | 4 | Suma/resta |
| 30 | `ADD_GLYPH` | O12 | `count@glyph` | `+n` de un glifo concreto | 3 | Suma/resta de elementos |

### Extensiones ya previstas (fase 2, no MVP)

`DISTRIBUTE_THREE` (O08, cuadrado latino — el operador insignia de las matrices Raven),
`COMBINE_SUM` (O07, `A + B = C`), `PERMUTE_SLOTS` (O14), `NEST` (O15), `MARKER_OP` (O16),
`CROSS_CHANNEL` (el conteo de C depende de los lados de A), `CONDITIONAL` (si `tone=negro`
entonces `size+1`), y sustracción booleana de formas.

## 3.6 Selectores

```ts
type Selector =
  | { kind: 'all' }                              // coste 0
  | { kind: 'glyph'; glyph: GlyphKind }          // coste 1 — "todos los triángulos"
  | { kind: 'slot'; slot: number }               // coste 2 — "el del sector 3"
  | { kind: 'rank'; by: Channel; index: number } // coste 2 — "el mayor"
  | { kind: 'index'; i: number };                // coste 2 — "el elemento i"
```

`ORBIT_MULTISPEED` es en realidad **dos bindings con selectores disjuntos y `delta` distinto**,
no un operador especial: así se expresa directamente el patrón del manual *"los bloques de la
izquierda se mueven +1, el de la derecha +3"*. Es un buen indicador de que la factorización
operador/selector es la correcta: un patrón que parecía necesitar una regla propia resulta ser
una composición de reglas existentes.

## 3.7 Ejemplo completo de programa

Ítem: *corona de 8 sectores, tres puntos que orbitan a velocidades distintas y cuyo tono cicla*.

```jsonc
{
  "seedScene": {
    "layout": { "kind": "ring", "n": 8 },
    "items": [
      { "id": "a", "glyph": {"kind":"dot"}, "slot": 0, "attrs": {"tone":2, "fill":4, "size":2, ...} },
      { "id": "b", "glyph": {"kind":"dot"}, "slot": 3, "attrs": {"tone":1, "fill":4, "size":2, ...} },
      { "id": "c", "glyph": {"kind":"circle"}, "slot": 6, "attrs": {"tone":0, "fill":0, "size":2, ...} }
    ]
  },
  "bindings": [
    { "op":"SLOT_SHIFT", "channel":"slot", "axis":"seq",
      "selector":{"kind":"glyph","glyph":"dot"},   "params":{"delta": 1, "mod": 8} },
    { "op":"SLOT_SHIFT", "channel":"slot", "axis":"seq",
      "selector":{"kind":"glyph","glyph":"circle"}, "params":{"delta": -2, "mod": 8} },
    { "op":"CYCLE",      "channel":"tone", "axis":"seq",
      "selector":{"kind":"all"},                    "params":{"values":[2,1,0]} }
  ]
}
```

`L = (2+1+0) + (2+1+0) + (3+0+0) + seedScene(1.5+0.5) = 11`.
Tres lógicas independientes, canales disjuntos (`slot` con selectores disjuntos, `tone`).
Cada una debe eliminar al menos una opción: eso lo garantiza el generador de distractores.
