# 06 · Solucionador y validación — el componente crítico

Si algo de este proyecto merece rigor obsesivo, es este módulo. Un fallo aquí no produce un bug
visible: produce un ejercicio que *parece* correcto y no lo es. Es el único componente cuyo error
el usuario final no puede detectar pero sí sufre.

## 6.1 Dos preguntas distintas que suelen confundirse

| Pregunta | Nombre | Dificultad | Decidible |
|---|---|---|---|
| ¿Satisface la clave el programa del generador? | **Corrección** | Trivial | Sí |
| ¿Existe otra lectura razonable que dé otra respuesta? | **Unicidad** | Difícil | Sí, dentro de `H` acotado |

Casi todos los generadores existentes sólo responden a la primera. La segunda es la que hace que
el ejercicio sea justo.

## 6.2 Las cinco puertas de validación

```ts
interface ValidationReport {
  ok: boolean;
  gates: {
    G1_explainsAll:      GateResult;  // el programa explica TODAS las transiciones
    G2_keySatisfies:     GateResult;  // la clave satisface el programa
    G3_noDistractorOk:   GateResult;  // ningún distractor satisface el programa
    G4_allDistinct:      GateResult;  // todas las opciones son distintas (canónico + raster)
    G5_uniqueHypothesis: GateResult;  // ninguna hipótesis alternativa predice otra opción
  };
  alternatives: Hypothesis[];         // hipótesis consistentes halladas (para auditoría)
  mdl: { intended: number; minimal: number; minimalActive: number };
}
```

### G1 · El programa explica todas las transiciones

Para cada `t ∈ family.transitions(axis)` y cada `binding`, se exige `binding.holds(t)`.

Formaliza la regla del manual EPSO: *"si la lógica no explica los 5 dibujos + la solución, no
vale"*. Un fallo en G1 significa que el generador produjo un tablero incoherente con su propio
ADN: es un **bug del motor**, no un ítem malo. Se registra con severidad alta.

### G2 · La clave satisface el programa

`canonicalKey(aplicar(program, últimaCelda)) === canonicalKey(key)`.

Redundante con la construcción a propósito: detecta divergencias entre `apply` y `holds`.

### G3 · Ningún distractor satisface el programa

Para cada distractor `d`: debe existir **al menos un binding** que `d` viola.
Además —y esto es lo que exige el manual— se calcula la **matriz de eliminación**:

```
E[i][j] = 1  si el binding j elimina la opción i
```

Requisitos sobre `E`:

- toda fila de distractor tiene al menos un 1 (si no, G3 falla: doble solución);
- **toda columna tiene al menos un 1** → *cada lógica elimina al menos una opción*. Una lógica que
  no elimina ninguna opción es **decorativa**: el usuario puede resolver el ítem sin descubrirla,
  luego infla la dificultad aparente del ADN sin aportar nada. Se rechaza o se reemplaza el
  distractor. Ésta es la traducción directa de *"al identificar una lógica, al menos una de las
  soluciones potenciales se va"*.

### G4 · Todas las opciones son distintas

Dos niveles:

1. **Estructural**: `canonicalKey` distinta para las 5 opciones. Captura el caso letal del círculo
   rotado 90°.
2. **Perceptual**: rasterizar a 128×128 en escala de grises y exigir
   `IoU(opt_i, opt_j) < 0.97` y `hamming ≥ τ` para todo par.

El segundo nivel existe porque el primero no es suficiente: dos escenas canónicamente distintas
pueden renderizar casi igual (un elemento minúsculo tapado por otro, un `stroke` de diferencia).
Es caro, así que corre sólo al final, sobre los candidatos que ya pasaron todo lo demás.

### G5 · Unicidad de hipótesis — el núcleo del asunto

El algoritmo:

```
solve(board, options):

  1. DESCOMPONER POR CANAL
     Para cada canal c ∈ {glyph, count, size, rot, fill, tone, stroke, slot, hatch, flip}:
        proyectar el tablero sobre c  →  serie de valores observados (o conjunto por celda)

  2. INFERIR POR CANAL  (aquí está la eficiencia)
     Para cada canal c y cada operador compatible op:
        candidatos ← op.infer(serie_c)            // el operador mira los datos
        conservar los que cumplen op.holds(...) sobre TODAS las transiciones
        H_c ← { (op, params) consistentes }, ordenado por coste

  3. PODAR POR MDL
     L_min ← min sobre combinaciones consistentes
     descartar hipótesis con L > L_min + ε        // ε = 3 por defecto

  4. COMBINAR
     H ← producto de H_c sólo sobre los canales que PRESENTAN VARIACIÓN
        (un canal constante aporta CONST, coste 1, sin ramificación)
     con corte duro de presupuesto: MAX_NODES = 20 000

  5. PREDECIR
     Para cada h ∈ H: pred(h) ← opción cuyo canonicalKey coincide con aplicar(h, última celda)
        (si ninguna opción coincide, h es irrelevante: se descarta)

  6. VEREDICTO
     P ← { pred(h) : h ∈ H, pred(h) ≠ ⊥ }
     · |P| = 1 y P = {clave}      → ÚNICO
     · |P| = 1 y P ≠ {clave}      → BUG GRAVE: la lectura más simple no es la clave
     · |P| > 1                    → AMBIGUO: rechazar; registrar las hipótesis rivales
     · P = ∅                      → INSOLUBLE dentro de H: rechazar
```

Tres observaciones sobre por qué esto es tratable:

- **El paso 1 es lo que salva el rendimiento.** Sin descomposición por canales, `H` sería el
  producto cartesiano de todas las combinaciones de operadores. Con la invariante de independencia
  de canales (doc 03), cada canal se resuelve por separado: coste **suma**, no producto.
- **`infer` dirigido por datos** reduce cada `H_c` a típicamente 1–3 candidatos. Un canal con la
  serie `2,3,4,5,6` produce `PROGRESSION(+1)` y poco más; no se prueban 200 parámetros.
- **Sólo ramifican los canales con variación.** En un ítem típico varían 2–3 canales de 10.

### El caso `|P| = 1 pero P ≠ {clave}`

Merece detenerse. Significa que existe una lectura **más simple** que la del generador y que
predice otra opción. Es decir: el ejercicio tiene una respuesta "correcta" distinta de la que
habíamos marcado, y un candidato inteligente la elegiría. Detectar esto es precisamente para lo
que existe G5. Se registra como incidente y se estudia el patrón: suele revelar un operador cuyo
coste MDL está mal calibrado.

### MDL total frente a MDL activo

El solver devuelve **dos** longitudes de descripción, y confundirlas arruina la calibración de la
dificultad:

| Magnitud | Qué incluye | Para qué sirve |
|---|---|---|
| `mdl` | Todos los canales, constantes incluidas | Comparar lecturas rivales entre sí (puerta G5) |
| `mdlActive` | Sólo los canales que **varían** en el tablero | Medir el esfuerzo real de resolver |

El motivo es cuantitativo. Un ejercicio tiene unos diez canales y en uno típico varían dos o tres;
los siete u ocho restantes se explican con `CONST` a coste 1 y aportan un suelo prácticamente
idéntico en todos los ítems. Medido sobre 400 ejercicios, el MDL total oscilaba entre 11,8 y 16,4
para ítems de dificultad genuinamente muy distinta: la señal quedaba enterrada bajo el suelo, la
escala se comprimía entre 7 y 9 y **no se generaba un solo ejercicio fácil**.

Con `mdlActive` en la fórmula de dificultad, la correlación entre dificultad objetivo y dificultad
medida pasó de **r = 0,62 a r = 0,87** y la escala volvió a cubrir de 1 a 10.

Conceptualmente: los canales constantes son el **fondo** del ejercicio, no la regla que hay que
descubrir. Cuentan para decidir qué lectura es más simple; no cuentan para medir cuánto cuesta
encontrarla.

#### «Constante» se decide mirando los datos, no el operador elegido

La primera implementación descontaba un canal cuando el operador que lo explicaba se llamaba
`CONST`. Con un solo eje da igual, porque ahí las dos cosas coinciden. En cuanto hay dos ejes,
no: en una matriz, un canal que varía por columnas **es constante a lo largo de cada fila**, y el
solver lo describe con `CONST` precisamente porque es la lectura más barata. Descontarlo por el
nombre del operador borraba del cómputo justo los canales que dan estructura a la matriz.

El síntoma fue inequívoco: sobre 400 matrices, el coste activo salía **0,0** en todos los niveles
de dificultad pedidos, y la dificultad medida se aplastaba entre 1 y 3. El criterio correcto es
el dato: *¿toma este canal el mismo valor en todo el tablero?* Con ese cambio, más la corrección
del generador que describe el doc 03 (canales biaxiales), la correlación en matrices pasó de
**r = 0,38 a r = 0,73** en 2×2 y de **0,43 a 0,81** en 3×3.

Vale la pena señalar lo que este episodio dice del método: el defecto no se encontró leyendo
código, sino midiendo. Un número que sale 0,0 en las diez condiciones no es ruido.

### Tres clases de hipótesis en `H`

`H` contiene hipótesis **seriales** (un canal sigue una regla a lo largo de un eje, desde la fase
1), **conjuntistas** (las posiciones ocupadas de la tercera celda son función de las dos primeras,
fase 7) y **de instrucción** (un símbolo de la casilla dice qué le pasa al resto, fase 13). El
solver prueba las tres y se queda con la más barata.

Y una **cuarta** en la fase 13 que además cambia la PREGUNTA: el intruso (`odd_one_out`). En las
otras tres hay una casilla tapada y se pregunta «si la respuesta fuese ésta, ¿se explicaría el
tablero?»; aquí no hay nada tapado y la pregunta es «si el intruso fuese éste, ¿qué comparten los
otros cuatro y cuánto cuesta decirlo?». Misma estrategia y misma escala; distinta construcción del
tablero que se evalúa: en vez de SUSTITUIR la incógnita por la opción, se QUITA la opción del
conjunto. Vive en `solveIntruder` y la familia lo declara con `questionKind: 'intruder'`, que es
la única ramificación por tipo de pregunta que tiene el motor.

La tercera se lee quitando el marcador del tablero y leyendo lo demás como siempre, saltando el
canal que la orden gobierna. Quitarlo no es una comodidad: la secuencia de órdenes es arbitraria
por diseño, así que ningún operador la explica, y dejarla dentro haría fracasar la lectura entera
de un tablero perfectamente legible. Y que compita en la misma escala evita el fallo simétrico —
un tablero con marcador cuyo canal gobernado además admita una progresión simple no es un ejercicio
de instrucción, es uno fácil disfrazado, y sólo se detecta comparando las dos lecturas.

No es una comodidad de implementación: es lo que hace que la comprobación de unicidad siga
significando algo. Un tablero conjuntista que además admitiera una lectura serial barata sería
ambiguo, y eso sólo se detecta si ambas lecturas compiten **en la misma escala de MDL**. En la
práctica las lecturas seriales de un tablero conjuntista salen por encima de 110, muy fuera de
cualquier margen — pero eso es un resultado medido, no un supuesto de diseño.

### Dos hipótesis que encajaban sin afirmar nada, que descubrió el hueco interior

`H` declara qué lecturas cuentan como rivales, y el valor de la puerta G5 depende por completo de
que esa declaración sea honesta. Dos de sus hipótesis **no podían ser falsas**, así que encajaban
con cualquier opción y la defendían gratis. Las dos llevaban ahí desde la fase 2; `missing_middle`
las sacó a la luz porque su carril tiene una transición menos y eso abarata las dos lo justo para
cruzar el margen.

**1 · Reentrar por el extremo opuesto en un retículo que no es un ciclo.** El solver proponía leer
`sides` o `size` como progresiones con `wrap`: el octógono que desborda y reaparece como triángulo,
la figura enorme que se vuelve diminuta. El muestreador ya tenía decidido por escrito que eso no se
lee como una regla sino como un error de dibujo —es el motivo por el que `size` y `sides` no pueden
ser canales biaxiales (doc 05.3)—, pero el solver no lo sabía. Ahora el retículo declara si es un
**ciclo** (`rot`, `slot`, `flip`, `tone`, `fill`, `hatch`) o una **magnitud con extremos** (`size`,
`sides`, `stroke`, `count`), y sobre una magnitud las lecturas que reentran no se proponen.

Nota de diseño: la comprobación mira el RETÍCULO, no el nombre del canal, así que la factorización
`operador × canal` queda intacta. Un operador sigue sin saber si su entero es un tamaño o un tono.

**2 · `DISTRIBUTE` sobre un carril único.** El cuadrado latino dice «estos k valores aparecen una
vez cada uno **en cada fila y en cada columna**». Con un solo carril no hay «cada», y el operador
lee su conjunto de valores de la propia serie que está explicando: sobre un carril de k valores
distintos la hipótesis se cumple **siempre**, diga lo que diga la casilla que falta. Peor para G5:
el solver infiere los parámetros del tablero **con la opción ya puesta**, de modo que la hipótesis
se ajustaba a la respuesta que tenía que juzgar.

Lo que la vuelve falsable es otro **carril**, no otra traza —dos elementos de la misma fila llevan
la misma orientación inicial y sus series son copias—, y ésa es exactamente la diferencia entre
«no contradice» y «explica». El operador lo declara con `needsSeveralLanes` y el solver lo respeta
sin mirar nombres.

**Lo que costaban.** En `series`, la lectura rival salía a 15 contra 12 de la clave: dentro del
margen ε = 3 por un solo bit, y el 4 % de los intentos moría ahí. En `missing_middle`, el carril
más corto abarata `DISTRIBUTE` en un bit y la proporción subía al **31 %**. Corregidas las dos, la
aceptación de `series` pasa del 33,0 % al 36,4 % y la de `missing_middle` del 19,7 % al **45,8 %**,
sin tocar ningún umbral y sin una sola violación de invariante nueva.

**Y una consecuencia que conviene decir, porque va contra el propio proyecto:** rechazar menos
favorece al muestreo con rechazo más que a la iluminación, que parte de un ejemplar ya válido y
sufre menos cuando las puertas son duras. Parte del margen que medía I52 —la prueba que justifica
la fase 10— venía de este defecto. Al corregirlo, la medida vieja dejó de cumplirse, y lo que se
revisó fue el estadístico y no el umbral (doc 05.5).

### Dos agujeros en la contabilidad MDL que descubrió la familia conjuntista

Los dos estaban en `costForAxis` y llevaban ahí desde la fase 2. Ninguna de las cuatro familias
anteriores los activaba, porque en todas ellas los elementos persisten de celda en celda. En
cuanto aparecen y desaparecen, los dos saltan a la vez.

**(a) La constante global era invisible.** `CONST.inferSeries` se niega —con razón— a inferir
constancia de una sola observación: de un punto no se deduce una recta. Pero `costForAxis`
interpretaba «ningún operador propone parámetros» como «el tablero es inexplicable», y eso es un
error de lógica distinto: una traza vista una sola vez no sostiene ninguna hipótesis, pero tampoco
refuta ninguna. El propio `holdsSeries` ya lo decía (`vs.length < 2` es vacíamente consistente).
Bastaba con que un elemento apareciera en una sola celda para que el tablero entero se declarase
irresoluble — **incluida la clave**. Ahora se comprueba primero si todos los valores observados
del canal coinciden, que es la lectura obviamente más simple, antes de mirar traza por traza.

**(b) Explicar sin explicar nada salía gratis.** Una vez arreglado (a), aparecía el riesgo
contrario: una traza de una sola observación podía «explicarse» con un `CONST` de coste 1, de
modo que bastaría inventar un elemento por casilla para justificar cualquier tablero a precio de
saldo. La corrección es cobrarlas como lo que son: **dato, no regla**. Su valor en la incógnita no
lo predice nada, hay que enunciarlo, y enunciar un valor de un retículo de tamaño `n` cuesta
`log₂(n)` bits.

Las dos correcciones juntas no movieron ni un punto la aceptación de las cuatro familias
anteriores —lo que confirma el diagnóstico— y son las que hacen que las lecturas seriales
espurias de un tablero conjuntista cuesten 115 en vez de 12.

### La correspondencia entre elementos sólo es un requisito de la lectura serial

El penalizador `perceptuallyAmbiguous` existe porque una lectura serial necesita saber qué
elemento es cuál. Una lectura conjuntista no sigue elementos: habla de qué posiciones están
ocupadas, y los elementos son idénticos e intercambiables por construcción.

Aplicarlo a un tablero conjuntista era penalizar la ausencia de algo que la lógica no usa. Y como
en estos tableros los elementos aparecen y desaparecen, el emparejamiento de coste mínimo casi
nunca es único: era el rechazo dominante de la familia. Corregido, la aceptación pasó del 3 % al
60 %. Ahora la pregunta sólo se hace si la lectura de la clave es serial.

## 6.3 Presupuesto de búsqueda por familia

A menor evidencia, más estricta la puerta (doc 04):

| Familia | Evidencia | ε (margen MDL) | Implementada |
|---|---|---|---|
| `series` (5+1) | 1 carril de 6 | 5 | sí |
| `grid 3×3` | 3+3 carriles de 3 | 3 | sí |
| `grid 2×2` | 2+2 carriles de 2 | **5** | sí |
| `analogy` | 2 carriles de 2 | **6** | sí |
| `setgrid` | 3 carriles de 3 (2 completos) | 4 | sí |
| `odd_one_out` | n/a (predicado) | — | fase 8 |

`MAX_NODES` desapareció del diseño y conviene decir por qué: la estrategia de *explicar y
contrastar* (§6.1) no enumera hipótesis, así que no hay árbol de búsqueda que acotar. El coste es
`O(opciones × canales × ejes × carriles × trazas × operadores)`, que sobre el catálogo actual son
unos pocos miles de comprobaciones — microsegundos. El presupuesto de nodos era una defensa
contra un problema que la arquitectura acabó no teniendo.

### La correspondencia de menor movimiento, y por qué la solución no era buscar mejores correspondencias

El principio P3 prohíbe al solver mirar los identificadores de elemento: reconstruye
la correspondencia entre celdas por asignación de coste mínimo, como haría el ojo.
Eso tenía un precio medido.

Cuando dos elementos **idénticos** avanzan con el mismo desplazamiento cíclico —dos
puntos que recorren +3 huecos sobre una fila de 5— llega un momento en que uno
aterriza donde estaba el otro. El emparejamiento de menor movimiento los cruza: es
una asignación válida, con mínimo único (el detector de ambigüedad perceptual no
salta) y **no es la que generó el tablero**. Las trazas resultantes no las explica
ningún operador, y el ejercicio se rechazaba con `UNSOLVABLE`: el 10 % de los
intentos en `series`.

La tentación era buscar mejores correspondencias —enumerar permutaciones, búsqueda
en haz sobre secuencias de asignaciones— y habría sido un error. Con dos elementos y
seis celdas hay 32 secuencias; con tres, 7.776. Pero sobre todo: **ahí no hay ninguna
correspondencia que encontrar**. Si los elementos son indistinguibles, ninguna
asignación es «la verdadera», ni para el solver ni para una persona. Lo que una
persona lee no es el recorrido de cada punto sino el movimiento del CONJUNTO.

Así que `H` gana una hipótesis, declarada y acotada como exige el doc 00.2:

> **Desplazamiento uniforme.** Todos los elementos avanzan lo mismo, y se comprueba
> sobre el multiconjunto de valores del canal: `valores(celda[i+1]) = valores(celda[i]) + d`.

Se enumeran los `size` desplazamientos posibles y se verifica al nivel del conjunto,
sin seguir a nadie. Coste: el de una `PROGRESSION`, porque describirlo cuesta lo
mismo — «todos avanzan 3» es una frase, no dos.

Tres límites, y los tres importan tanto como la hipótesis:

- **Sólo con elementos intercambiables DENTRO de cada celda.** Si en una celda hay un
  círculo y un cuadrado, el ojo sabe cuál es cuál y seguirlos es legítimo; aplicar
  ahí la lectura de conjunto sería inventarse una hipótesis más barata que la
  realidad, y volvería ambiguos ítems correctos. La comprobación es por celda y no
  sobre el tablero entero: entre celdas los elementos cambian, que es justamente la
  regla que se busca. La primera versión lo comprobaba globalmente y no recuperaba
  casi nada (`UNSOLVABLE` bajaba de 19 a 17).
- **Sólo con semántica cíclica.** Con saturación los elementos no se adelantan unos a
  otros y el emparejamiento de coste mínimo no falla.
- **Compite en la misma escala de MDL**, no sustituye a nada. Si seguir a cada
  elemento sale más barato, gana esa lectura.

Efecto medido, y va más allá de lo que se buscaba:

| Familia | Aceptación antes | después | r antes | después |
|---|---|---|---|---|
| `series` | 30,2 % | **35,3 %** | 0,72 | **0,87** |
| `grid 2×2` | 48,8 % | **63,5 %** | 0,71 | 0,73 |
| `grid 3×3` | 42,7 % | **50,1 %** | 0,77 | 0,79 |
| `analogy` | 26,5 % | **40,4 %** | 0,88 | 0,89 |

`UNSOLVABLE` cae del 10 % al 4,7 % de los intentos en `series`, y `AMBIGUOUS` se
desploma en las matrices (de 29 a 5 en 2×2, de 14 a 0 en 3×3): al encontrar la
lectura simple, la clave se abarata y el listón para que un distractor resulte
defendible se aprieta.

El salto de `r` en `series` —de 0,72 a 0,87, el mayor del proyecto— tiene una lectura
que conviene no pasar por alto: **la dificultad estaba mal medida en los tableros que
sí se aceptaban**. Cuando el emparejamiento cruzaba los elementos pero alguna lectura
cara acababa cuadrando, el ítem se publicaba con un MDL inflado y parecía más difícil
de lo que era.

Y las matrices pierden el tramo alto (de 3–10 a 3–8). También es correcto: si el
tablero admite la lectura de conjunto, **es** más fácil de lo que se medía. El
número bajó porque ahora es verdad.

## 6.4 Explicación estructurada

Todo ejercicio validado lleva una `Derivation` construida durante la validación, no redactada
a posteriori:

```jsonc
{
  "correct": "C",
  "reasons": [
    { "binding": 0, "op": "SLOT_SHIFT", "selector": "los puntos",
      "text": "Los dos puntos avanzan un sector en sentido horario en cada paso.",
      "evidence": [{ "from": 0, "to": 1, "observed": "slot 0 → 1" }, ...],
      "eliminates": ["A", "D"] },
    { "binding": 2, "op": "CYCLE", "selector": "todos",
      "text": "El tono sigue el ciclo negro → gris → blanco.",
      "evidence": [...], "eliminates": ["B", "E"] }
  ],
  "whyNot": {
    "A": { "errorLabel": "ORBIT_WRONG_DIRECTION",
           "text": "Gira en sentido antihorario en lugar de horario." },
    "B": { "errorLabel": "CYCLE_PHASE_OFF_BY_ONE",
           "text": "Aplica el tono del paso anterior." }
  }
}
```

`text` se genera con **plantillas deterministas** a partir de `(op, params, selector)`. Un LLM
puede reescribirlo después para que suene mejor, pero **nunca** decide el contenido: la
explicación es una lectura de la prueba, no una generación.

Obsérvese que `eliminates` y `whyNot` salen directamente de la matriz de eliminación `E` de G3 y
de las etiquetas de error de los distractores (doc 07). No hay trabajo adicional: la explicación
es un subproducto de la validación bien hecha.
