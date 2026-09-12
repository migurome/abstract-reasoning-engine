# 07 · Sistema formal de distractores

## 7.1 Principio: un distractor es una hipótesis errónea, no una figura distinta

La formulación correcta no es "genera 4 figuras que no sean la solución", sino:

> Un distractor es el resultado de **ejecutar correctamente un programa equivocado**.

De ahí se derivan todas las propiedades deseables de golpe:

- es **plausible**, porque corresponde a un razonamiento que un humano haría de verdad;
- es **etiquetable**, porque conocemos exactamente qué mutación lo produjo;
- es **diagnóstico**, porque elegirlo revela un error concreto del candidato;
- es **verificablemente incorrecto**, porque su programa difiere del verdadero en al menos un
  binding que podemos señalar.

```
distractor = aplicar( mutar(programa_verdadero), última_celda )
```

## 7.2 Taxonomía de mutaciones

Once familias de mutación, cada una con su etiqueta de error. Las cinco primeras son las que
producen los distractores buenos; las últimas son relleno de seguridad.

| # | Mutación | Etiqueta | Descripción | Plausibilidad |
|---|---|---|---|---|
| M1 | **Omisión** | `RULE_OMITTED` | Aplicar sólo `P ∖ {r_i}`: se detectó una lógica pero no la otra | ★★★★★ |
| M2 | **Inversión** | `RULE_INVERTED` | Invertir el signo/sentido: `delta → −delta`, horario → antihorario | ★★★★★ |
| M3 | **Magnitud** | `RULE_MAGNITUDE` | `delta ± 1`: girar 45° en vez de 90°, avanzar 2 sectores en vez de 1 | ★★★★☆ |
| M4 | **Desfase** | `PHASE_OFF_BY_ONE` | Devolver el término `n−1` o `n+1` del ciclo: "un paso de menos" | ★★★★★ |
| M5 | **Inercia** | `LAST_CELL_REPEATED` | Repetir la última celda visible tal cual | ★★★★☆ |
| M6 | **Canal cruzado** | `CHANNEL_SWAPPED` | Aplicar al canal A la regla del canal B | ★★★☆☆ |
| M7 | **Selector erróneo** | `WRONG_SELECTOR` | Regla correcta, elementos equivocados (los círculos en vez de los triángulos) | ★★★★☆ |
| M8 | **Eje erróneo** | `WRONG_AXIS` | En matrices: aplicar la regla de fila por columna | ★★★★☆ |
| M9 | **Aceleración ignorada** | `ACCEL_AS_LINEAR` | Tratar `+1,+2,+3` como `+1,+1,+1` | ★★★★★ |
| M10 | **Repetición de celda** | `CELL_COPIED` | Copiar una celda que ya aparece en el tablero (no la última) | ★★★☆☆ |
| M11 | **Sustitución local** | `LOCAL_PERTURBATION` | Alterar un atributo de la clave al azar dentro del retículo | ★☆☆☆☆ |

M11 es el último recurso cuando las demás no producen suficientes candidatos válidos. **Un ítem
con dos o más distractores de tipo M11 se penaliza en calidad**: indica que el programa es
demasiado pobre para generar errores interesantes.

M9 merece mención aparte: es la mutación con mayor poder discriminativo observada en tests de
este tipo. Un candidato con prisa aplica la progresión lineal. Por eso `ACCEL_PROG` es un
operador valioso pese a su coste MDL alto.

### Mutaciones de las familias posteriores

Las once de arriba son de programa SERIAL. Las otras dos clases de programa tienen las suyas,
porque sus errores son otros: no hay parámetros que perturbar en una relación conjuntista ni regla
que omitir en una instrucción.

| # | Mutación | Etiqueta | Descripción |
|---|---|---|---|
| M12-M16 | conjuntistas | `SET_WRONG_OP`, `SET_OPERANDS_SWAPPED`, `CELL_COPIED`, `WRONG_SELECTOR`, `WRONG_AXIS` | Ver doc 04, F6 |
| M17 | **Lado equivocado** | `WRONG_AXIS` | Con hueco interior: tomar el vecino DERECHO y aplicarle la lógica hacia adelante, cuando lo que toca es deshacerla hacia atrás |
| M18 | **Orden contraria** | `RULE_INVERTED` | Se ve que hay una instrucción y se lee al revés |
| M19 | **Orden de la casilla que falta** | `PHASE_OFF_BY_ONE` | Obedecer al símbolo del hueco en vez de al de la casilla anterior |
| M20 | **Magnitud de la orden** | `RULE_MAGNITUDE` | La dirección buena, la cantidad mala |
| M21 | **Desobediencia** | `LAST_CELL_REPEATED`, `CELL_COPIED` | La figura se queda como estaba, o toma el valor de otra casilla |
| M22 | **Canal equivocado** | `CHANNEL_SWAPPED` | Se entiende que el símbolo manda, pero no sobre qué |

M17 es la razón de que `missing_middle` no sea `series` con el hueco movido: es un error que sólo
puede cometerse cuando hay casillas a los dos lados, y da un diagnóstico que la familia insignia
no puede dar.

**Todas las opciones de un ítem de instrucción llevan el MISMO símbolo, y no es un detalle.** Se
consigue construyendo cada distractor como un desplazamiento del canal gobernado a partir de la
clave: si la clave vale `v + paso_correcto`, quien aplica `paso_equivocado` obtiene exactamente
`clave + (equivocado − correcto)`. Si el símbolo cambiara entre opciones bastaría buscar «el que
toca» para acertar sin entender nada — y además sería incoherente, porque el marcador es
enunciado, no respuesta. Lo fija I59.

M22 no estaba en el plan y hubo que añadirla al medir: en un retículo pequeño los desplazamientos
disponibles colapsan entre sí al deduplicar, y sin una cuarta etiqueta distinta el rechazo
`NOT_ENOUGH_DISTRACTORS` se llevaba más de un tercio de estos ítems.

## 7.3 Algoritmo de selección

Generar mutaciones es fácil; **elegir el conjunto de 4** es el problema real, y es un problema de
optimización con restricciones.

```
seleccionarDistractores(programa, tablero, clave, k=4):

  1. CANDIDATOS
     C ← ⋃ sobre bindings, ⋃ sobre mutaciones aplicables  →  típicamente 15–40 candidatos
     cada candidato: { escena, etiqueta, binding_afectado, programa_mutado }

  2. FILTRO DE VALIDEZ  (elimina lo corrupto)
     descartar c si canonicalKey(c) == canonicalKey(clave)      → sería doble-correcto
     descartar c si c satisface el programa verdadero           → doble-correcto encubierto
     descartar c si canonicalKey(c) ya está en el conjunto      → duplicado
     descartar c si dist_perceptual(c, clave) < τ_min           → indistinguible visualmente
     descartar c si dist_estructural(c, clave) > τ_max          → obviamente absurdo, descartable
                                                                  sin razonar

  3. SELECCIÓN CON RESTRICCIONES  (el núcleo)
     elegir S ⊂ C, |S| = 4, maximizando:

       score(S) = Σ plausibilidad(c)                          [distractores creíbles]
                + λ₁ · cobertura_de_bindings(S)               [cada lógica elimina ≥1 opción]
                + λ₂ · diversidad_de_etiquetas(S)             [no 4 veces el mismo error]
                + λ₃ · uniformidad_de_distancias(S)           [ver 7.4]
                − λ₄ · nº de etiquetas M11

     sujeto a:
       · COBERTURA: ∀ binding j, ∃ c ∈ S que lo viola          [restricción DURA]
       · NO SINGLETON: la clave no es única en ningún canal    [ver 7.5, restricción DURA]
       · ETIQUETAS DISTINTAS dos a dos                               [restriccion DURA]

     Con |C| ≈ 30 y k = 4 hay ~27 000 combinaciones: fuerza bruta con poda es instantánea.
     No hace falta nada más sofisticado.
```

La restricción de **etiquetas distintas** es dura, no una preferencia: dos distractores con la
misma etiqueta generan dos explicaciones idénticas, cuentan como un solo error para el candidato
y reducen las opciones efectivas de cinco a cuatro. Aplicarla costó unos seis puntos de tasa de
aceptación en dificultad baja, un precio razonable.

La restricción de **cobertura** es la que implementa literalmente la mecánica descrita en el
manual EPSO: con 3 lógicas y 4 distractores, cada lógica elimina al menos una opción, de modo que
descubrir lógicas reduce progresivamente el espacio de respuesta. Es lo que convierte el ítem en
un problema *resoluble por razonamiento parcial* en lugar de un todo-o-nada.

## 7.4 La distribución de distancias importa

Un error frecuente es generar 4 distractores igual de "lejanos" a la clave. El perfil correcto es
**escalonado**:

| Distractor | Distancia a la clave | Función |
|---|---|---|
| D1 | Muy cercana (1 canal, 1 paso) | Distingue al que domina de verdad |
| D2 | Cercana | El error plausible principal (M1/M2/M4) |
| D3 | Media | Error de lectura parcial |
| D4 | Lejana pero coherente | Ancla; evita que el ítem se resuelva por eliminación |

`λ₃ · uniformidad_de_distancias` premia que las distancias de los 4 distractores cubran ese rango
en lugar de agolparse. Un ítem cuyos 4 distractores están todos a distancia 1 es agotador y
depende de la agudeza visual, no del razonamiento; uno cuyos 4 distractores están lejos se
resuelve por descarte sin entender la regla.

## 7.5 Anti-pista: el test de singleton

**El fallo más común y menos vigilado en generación automática de ítems.** Si la clave es la única
opción con, digamos, 3 elementos, un candidato entrenado la marca sin razonar.

```
para cada canal superficial c ∈ {nº elementos, glifo dominante, tono dominante,
                                 tamaño máximo, simetría, nº de slots ocupados,
                                 tinta total}:
    v ← valor de c en la clave
    si  |{ opciones con c = v }| == 1  →  VIOLACIÓN: la clave es singleton en c
```

Si hay violación, se sustituye un distractor por otro que comparta ese valor con la clave. Si no
existe ninguno, **se rechaza el ejercicio**.

Simétricamente se comprueba lo contrario: que ningún **distractor** sea singleton de forma
llamativa (sería descartable de un vistazo, reduciendo el ítem a 4 opciones efectivas y subiendo
la probabilidad de acierto por azar del 20 % al 25 %).

Esta comprobación es barata, puramente estadística y determinista, y es la que más eleva la
calidad percibida por unidad de esfuerzo de implementación.

**Con una excepción que hay que declarar, y que se ha ampliado dos veces.** Un rasgo deja de ser
superficial cuando la lógica del ejercicio lo GOBIERNA: si la regla es «la tercera casilla tiene
tantos elementos como las dos primeras juntas», contar no es un atajo, es resolver el ejercicio.
La primera versión eximía los rasgos de conteo en las familias aritméticas; la fase 13 tuvo que
eximir además **el rasgo que una instrucción determina**, porque sus distractores desplazan
justamente el canal gobernado y las cinco opciones —clave incluida— salían singletons. Sin eso,
`SINGLETON_KEY` se llevaba el 40 % de los intentos acusando a la lógica de ser una pista, que es
literalmente el fallo que este mecanismo existe para no cometer.

La exención es estrecha a propósito: sólo el canal gobernado, y sólo los rasgos que ese canal
determina por completo. Todo lo demás sigue vigilado. Una exención amplia convertiría la puerta
en un adorno.

## 7.6 Valor de los datos que genera

Cada distractor se persiste con su etiqueta y su programa mutado. Cuando haya intentos de
usuarios, esta estructura permite, sin trabajo adicional:

- **Diagnóstico individual**: "tiendes a ignorar la segunda lógica cuando hay tres" sale de contar
  etiquetas `RULE_OMITTED` en los fallos del usuario.
- **Validación empírica de la plausibilidad**: si una etiqueta nunca se elige, esa mutación no
  engaña a nadie y debe bajarse su prioridad; si una se elige el 60 % de las veces, el ítem está
  mal equilibrado.
- **Modelo de elección de distractor** (doc 08): un logit multinomial sobre
  `(etiqueta, distancia, habilidad del usuario)` que predice la respuesta equivocada más probable,
  útil tanto para calibrar como para generar feedback personalizado.
- **Detección de ítems rotos en producción**: un distractor elegido por usuarios de alta habilidad
  con más frecuencia que la clave es la firma inequívoca de un ítem con doble solución que se
  escapó de la validación. Se monitoriza con la correlación biserial puntual (doc 08).

### Lo que la fase 12 puso en pie, y una precisión importante

El modelo de elección existe (`packages/psych/src/choice.ts`) y su salida tiene exactamente la
forma de la tabla `PLAUSIBILITY` de este documento: cuántas veces más atrae cada error que el de
referencia. Esa tabla está hoy escrita a mano —`RULE_INVERTED` vale 5, `LOCAL_PERTURBATION` vale
1— y es una conjetura razonable hecha sin haber visto a nadie equivocarse. El día que haya
intentos reales deja de serlo.

**La precisión**: el modelo es CONDICIONAL A HABER FALLADO. La primera versión metía la clave en
el mismo sorteo que los distractores, y sobre una cohorte simulada con atractivos plantados a
propósito recuperaba el orden sólo a medias (r = 0,55). El problema no era el estimador sino el
modelo: resolver un ítem tiene dos etapas —ver la regla o no verla, y sólo entonces elegir entre
lo que parece— y meterlas en una obliga a los mismos parámetros a explicar cuánto sabe la persona
y qué error le tienta a la vez. Además la primera etapa ya está modelada, y mejor, por el IRT.
Ajustando sólo sobre respuestas incorrectas, la recuperación sube a **r = 0,92**.

**Y una advertencia sobre la detección**: «un distractor se lleva la mayoría de los fallos» NO es
señal de ítem roto. Es señal de que el distractor funciona — este documento entero trata de
fabricar errores desigualmente tentadores. Un contraste que confundiera ambas cosas retiró 41
ítems sanos de 86 en la cohorte simulada. Lo que distingue una segunda lectura válida de un
distractor tentador no es cuánta gente lo elige sino **quién**: al tentador lo eligen los débiles,
a la segunda lectura los fuertes (doc 08.5).


## 7.7 Un distractor tiene que ser falso por la lógica ENUNCIADA

La regla parece obvia y se incumplió en cuanto apareció la primera familia aritmética.

Los distractores de las familias ternarias incluían perturbaciones que **conservan el cardinal**:
cambiar un elemento de sitio sin cambiar cuántos hay. En una lógica de posiciones son excelentes,
y de hecho son necesarias — sin ellas la clave es la única opción con ese número de elementos y se
acierta contando, sin razonar (doc 07.5).

En una lógica de conteo son inadmisibles. Si la regla dice «la tercera casilla tiene tantos
elementos como las dos primeras juntas», una opción con ese número colocado de otra forma **la
cumple**. El motor la distinguiría por su clave canónica y la daría por incorrecta, pero la
explicación que lee el usuario diría lo contrario. Un ejercicio así no es difícil, es injusto.

De ahí que el operador declare su clase (`set` o `count`) y que las mutaciones la consulten:

| Mutación | `set` | `count` |
|---|---|---|
| M12 · operación equivocada | las otras conjuntistas | las otras aritméticas |
| M13 · operandos invertidos | sí | sí |
| M14 · copia de un operando | sí | sí |
| M15 · relación en la fila equivocada | sí | sí |
| M16 · relación en la columna equivocada | sí | sí |
| Perturbación que **conserva** el cardinal | sí | **no** |
| Perturbación que **cambia** el cardinal | sí | sí, rellenando por orden |

M16 nació de una restricción y no de una idea: la selección exige cuatro etiquetas de error
DISTINTAS (§7.3), y una familia aritmética sólo disponía de cuatro, así que cualquier mutación que
fallara dejaba el ítem sin salida. Aplicar la relación a la columna que desemboca en la incógnita
es el despiste de quien ha entendido la lógica y se ha equivocado de dirección — plausible, y con
etiqueta propia.

Queda una asimetría que conviene tener presente: en `countgrid` el rechazo dominante sigue siendo
`NOT_ENOUGH_DISTRACTORS` (el 71 % de los intentos). No es un defecto sino el precio de haber
retirado toda una clase de distractores por ser injusta.
