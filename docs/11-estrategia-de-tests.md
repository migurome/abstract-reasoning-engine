# 11 · Estrategia de tests

El motor tiene una propiedad poco habitual: **casi todas sus afirmaciones son universalmente
cuantificadas**. "Una regla produce siempre la transformación esperada", "nunca hay dos respuestas
correctas". Los tests de ejemplo verifican casos; lo que aquí hace falta son tests que verifiquen
**para todo**. De ahí que `fast-check` (property-based testing) no sea un extra, sino la
herramienta principal.

## 11.1 Las cinco capas

```
1. Unitarios          casos concretos, incluidos los bordes conocidos
2. De propiedades     invariantes sobre entradas generadas (fast-check)
3. Golden / snapshot  SVG y ADN congelados: detectan deriva del determinismo
4. Gauntlet           decenas de miles de ejercicios aleatorios; ninguno viola las invariantes
5. Métamórficos       transformaciones que deben preservar (o cambiar) la respuesta
```

## 11.2 Invariantes del núcleo (capa 2)

Cada una es un test `fc.assert` sobre generadores arbitrarios de escenas, reglas y parámetros.

### Sobre retículos y RNG

```
I1  clamp/wrap nunca producen un índice fuera del retículo
I2  wrap es cíclico:   wrap(v + n·k, n) == wrap(v, n)
I3  mismo seed → misma secuencia, en cualquier plataforma y ejecución
I4  derive(a) y derive(b) con a ≠ b son secuencias independientes
I5  añadir consumo a un flujo derivado NO altera los demás flujos
```

### Sobre canonicalización

```
I6   canonicalKey es estable bajo permutación del array de items
I7   canonicalKey es estable bajo renombrado de ids          ← garantiza P3
I8   rotar un glifo de orden k en 360/k grados NO cambia la clave   ← R3, el bug del círculo
I9   rotar un glifo de orden k en menos de 360/k SÍ cambia la clave
I10  claves iguales ⟹ rasters iguales (con tolerancia)       ← coherencia símbolo/píxel
```

I8 e I10 son las que evitan el fallo más peligroso del sistema.

### Sobre reglas (para todo operador, para todo parámetro válido)

```
I11  apply es total: devuelve Scene o un Fail explícito, jamás lanza ni devuelve undefined
I12  apply es determinista: mil llamadas idénticas → mil resultados idénticos
I13  apply es puro: la escena de entrada no se modifica (congelada en tests)
I14  COHERENCIA:  holds(apply(s, p), p) == true        ← apply y holds no pueden divergir
I15  infer encuentra lo que apply generó:
        p ∈ infer( [s, apply(s,p), apply²(s,p), ...] )  ← el solver no se pierde su propia regla
I16  cost es monótona: parámetros más complejos no cuestan menos
I17  operadores invertibles: apply(apply(s, p), inv(p)) == s
I18  CONST es punto fijo: apply(s, CONST) == s
```

**I14 e I15 son los tests más valiosos del proyecto.** I14 impide que `apply` y `holds` se
desincronicen (el fallo que produciría ítems con clave incorrecta). I15 garantiza que el validador
siempre encuentra la regla que el generador usó: si falla, hay ítems válidos rechazados o —peor—
una unicidad que no se está comprobando de verdad.

### Sobre la correspondencia entre escenas

```
I19  match(s, s) es la identidad y tiene coste 0
I20  match es simétrica en coste: cost(match(a,b)) == cost(match(b,a))
I21  si match tiene solución óptima empatada → se marca ambiguo (nunca se elige en silencio)
```

### Sobre el ejercicio completo (la puerta de oro)

```
I22  exactamente una opción es la clave
I23  la clave satisface TODOS los bindings
I24  ningún distractor satisface TODOS los bindings
I25  las 5 canonicalKey son distintas dos a dos
I26  las 5 opciones difieren perceptualmente por encima del umbral
I27  cada binding elimina al menos una opción          ← "cada lógica descarta una opción"
I28  la clave no es singleton en ningún canal superficial
I29  generate(seed, cfg) == generate(seed, cfg)        ← reproducibilidad
I30  toda regla explica TODAS las transiciones, no sólo la última
```

## 11.3 El gauntlet (capa 4)

```ts
test('gauntlet: 20 000 ejercicios, cero violaciones', () => {
  const violations: Violation[] = [];
  for (let i = 0; i < 20_000; i++) {
    const r = generate(`gauntlet:${i}`, randomConfig(i));
    if (!r.ok) { stats.reject(r.reason); continue; }
    violations.push(...checkAllInvariants(r.value));   // I22..I30
  }
  expect(violations).toEqual([]);
  expect(stats.acceptRate).toBeGreaterThan(0.05);      // si rechaza el 99 %, algo va mal
});
```

Dos afirmaciones, no una: cero violaciones **y** una tasa de aceptación razonable. Un generador
que rechaza todo pasaría trivialmente el primer test. El gauntlet largo (10⁶ ítems) corre en CI
nocturna; la versión de 20 000 corre en cada commit.

## 11.4 Tests metamórficos (capa 5)

Relaciones que deben cumplirse sin conocer la respuesta esperada de antemano — especialmente
útiles cuando calcular el resultado correcto es tan difícil como el propio código:

```
M1  Renombrar todos los glifos de forma consistente (círculo↔cuadrado en todo el ítem)
    → el índice de la respuesta correcta NO cambia
M2  Reflejar todo el ítem (tablero y opciones) sobre el eje vertical
    → la respuesta correcta NO cambia
M3  Invertir la paleta (negro↔blanco) en todo el ítem
    → la respuesta correcta NO cambia
M4  Barajar las opciones con otra seed
    → cambia key_index, NO cambia la escena correcta
M5  Añadir un binding CONST sobre un canal no usado
    → el ítem y su respuesta son idénticos (CONST es neutro)
M6  Aumentar ε en el validador
    → el conjunto de hipótesis crece de forma monótona (nunca decrece)
```

M1–M3 son potentes porque comprueban que el motor razona sobre **estructura** y no sobre
particularidades de la representación. Si M2 falla, hay una asimetría oculta en el código
geométrico.

## 11.5 Golden tests y determinismo (capa 3)

```
test/golden/
  series-001.json     ADN + tablero + opciones + key_index congelados
  series-001.svg      SVG renderizado congelado
  ...
```

Se regeneran desde la seed y se comparan byte a byte. Cualquier diferencia obliga a una decisión
consciente: o es un bug, o es un cambio de versión que hay que declarar en `ENGINE_VERSION` y que
dispara la revalidación del banco.

Se añade además una **regla de ESLint propia** que prohíbe en `packages/engine`:
`Math.random`, `Date.now`, `new Date()`, `toLocaleString`, `Intl`, `process.env` y la iteración
sobre `Object.keys` sin ordenación explícita. El determinismo se vigila estáticamente, no por
disciplina.

## 11.6 Tests del renderer

```
I31  toda escena válida produce SVG sintácticamente válido (se parsea)
I32  ningún elemento se dibuja fuera del viewBox
I33  escenas con la misma canonicalKey → imágenes casi idénticas (IoU > 0,98)
I34  escenas con canonicalKey distinta → imágenes distinguibles (IoU < 0,97)
I35  el SVG no contiene valores NaN, Infinity ni coordenadas indefinidas
```

### Estas invariantes exigen píxeles, y durante un tiempo se comprobaron con cadenas

I32 estaba escrita aquí y **no la comprobaba nadie**. Al medirla, el 10,7 % de las
escenas se salía del lienzo y el navegador las recortaba — el 51 % en layout `row`,
hasta un 24 % del ancho de la casilla cortado. La causa: el radio era una constante
ajena al layout, y en una fila de cinco huecos un elemento centrado en x = 10 no
puede pasar de radio 10. Ver `baseRadius` en el renderer.

I33 e I34 se comprobaban **comparando las cadenas del SVG**. Para I33 eso es más
fuerte de lo pedido y no hace daño. Para I34 es estrictamente más débil, y en la
dirección peligrosa: dos cadenas distintas pueden pintar lo mismo, así que la
invariante que protege al usuario de ver dos opciones idénticas no se estaba
comprobando en absoluto.

Por eso existe `test/unit/raster.ts`: un rasterizador mínimo, sin dependencias, que
cubre exactamente las primitivas que el renderer emite y falla ruidosamente ante
una que no conozca. Produce una rejilla 64×64 de **grises**, no de ocupación —la
primera versión daba IoU = 1,000 entre dos opciones que sólo difieren en el relleno
y el tono— y compara con intersección sobre unión, excluyendo el fondo blanco
compartido, que si no domina la medida y la vuelve inútil.

### Tres defectos del producto que sólo el píxel podía ver

Aparecieron en cuanto I32 e I34 fueron reales, y ninguno era detectable desde el
modelo simbólico:

| Defecto | Por qué el motor no lo veía |
|---|---|
| El canal `fill` es invisible en `line`, `cross`, `arrow` y `arc` | El renderer los emite con `fill="none"`; el motor creía que el relleno se veía. Dos opciones que sólo diferían en él eran idénticas en pantalla y la puerta G4 las dejaba pasar |
| Un cuadrado girado 45° se salía del lienzo | Su media diagonal medía 1,131·r mientras todos los demás glifos caben en el círculo de radio r: la excepción silenciosa |
| `rot6` y `rot23` sobre un heptágono se diferencian en 2° | Orden de simetría 7 y retículo de 24 pasos: 24/7 no es entero, así que `canonicalRotation` no puede reducirlo y dos índices distintos dan la misma figura |

El primero se corrige en `canonicalRotation`/`canonItem` —un atributo que no se
puede observar se anula, que es la regla que ese código ya aplicaba a `tone` y
`hatch`— y en el muestreador, que no vuelve a pedir relleno sobre un trazo abierto.
Los otros dos, en el renderer y en el muestreador respectivamente.

Vale la pena señalar el patrón: **el test escrito para I32 tenía el mismo punto
ciego que el rasterizador** —los dos descartaban todos los `<rect>` para quitar el
fondo, y con ellos el glifo `square`— y sólo se descubrió porque el segundo
contradijo al primero.

I33 e I34 son la unión formal entre el mundo simbólico y el visual: **son los tests que garantizan
que lo que el motor demuestra es lo que el usuario ve**. Sin ellos, todo el rigor del solver puede
quedar invalidado por un renderer que dibuje dos cosas distintas igual.

## 11.8 Invariantes de los operadores conjuntistas

Lo que hay que demostrar de un operador ternario es distinto de lo que se demuestra de uno serial.
Uno serial promete «dada la serie, éste es el siguiente valor»; uno conjuntista promete «dadas dos
casillas, ésta es la tercera», y las trampas son otras.

```
I36  las cuatro relaciones cumplen las identidades de la teoría de conjuntos
     |A∪B| = |A|+|B|−|A∩B| · A∩B ⊆ A,B · A△B = (A∖B)∪(B∖A) · A∖B ⊆ A
I37  con SOLAPE PROPIO (A∩B, A∖B y B∖A no vacíos), las cuatro relaciones dan
     resultados distintos dos a dos
I38  sin solape propio (operandos disjuntos), unión y XOR son indistinguibles
I39  en un tablero conjuntista todos los elementos tienen la misma apariencia
```

I37 e I38 son las dos caras de la misma moneda y juntas justifican la condición que el generador
impone a cada fila (doc 03.4). I36 no es burocracia: si `combine` no es lo que su nombre dice, la
explicación que el ejercicio le muestra al usuario es literalmente falsa, y eso es peor que un
ejercicio mal generado.

Se comprueban con `fast-check` sobre conjuntos arbitrarios de hasta nueve posiciones, más un test
de extremo a extremo: el solver debe recuperar **la relación que construyó el tablero** sin ver el
ADN. Si encontrara otra más barata que también lo explicara, el ítem sería ambiguo y el defecto
estaría en el muestreador.

## 11.9 Invariantes de la lectura de conjunto

```
I40  con elementos idénticos que se desplazan cíclicamente, el emparejamiento de
     coste mínimo LOS CRUZA (se afirma el problema antes que la solución)
I41  aun así el tablero es explicable: el conjunto se desplaza uniformemente
I42  la lectura de conjunto NO se aplica si los elementos de una celda son
     distinguibles entre sí
I43  el desplazamiento se describe con la magnitud menor (+3 sobre 5 es −2)
```

I40 merece un comentario de método: afirma el DEFECTO, no la corrección. Si algún
día el emparejamiento dejara de cruzar los elementos, ese test fallaría y avisaría
de que la hipótesis de conjunto quizá ya no haga falta. Un test que sólo comprueba
que la solución funciona no dice nunca cuándo deja de ser necesaria.

I42 es el más importante de los cuatro. Una hipótesis nueva en `H` que se aplicara
de más no daría un error visible: volvería ambiguos ejercicios correctos, que es
un fallo silencioso y caro.

## 11.10 Hash de contenido y frontera cliente/servidor

```
I44  el hash de contenido devuelve 64 bits en 16 dígitos hexadecimales
I45  es determinista y sensible a cualquier cambio de la entrada
I46  no colisiona sobre 200.000 claves — por encima de donde uno de 32 bits
     ya habría colisionado con probabilidad alta (se esperaban hacia 77.000)
```

Y en la capa web, sobre el saneado de lo que llega del navegador: que un valor
negativo, infinito o absurdo no llegue a la base. No son tests de núcleo, pero
protegen los datos con los que se entrenarán el IRT y el modelo de arranque en frío,
así que valen tanto: un dato corrupto que parece bueno no produce ningún error, sólo
un modelo peor del que nadie sospecha.

## 11.11 Tests de que el validador sabe decir que NO

```
I47  la suma y la resta lo son del NÚMERO de elementos
I48  el resultado se rellena por orden, o la regla no determinaría la figura
I49  una relación de conteo no distingue dos colocaciones del mismo número
```

Y un fichero aparte, `test/gauntlet/gates.test.ts`, que merece explicación porque su valor crece
cuanto mejor funciona el generador.

Las familias de relación ternaria llegaron al 87 % de aceptación. Medido por motivo de rechazo,
sólo rechazan el anti-pistas y la selección de distractores: **G1 a G5 no descartan nada**. Eso
admite dos explicaciones —que el muestreador construya tableros ya válidos, o que una puerta se
haya roto— y la diferencia no se resuelve razonando sino rompiendo un tablero a propósito:

- se pone un distractor donde iba la clave, y G3 debe dejar de ver una única opción satisfactoria;
- se le quita un elemento a la clave, y G5 debe dejar de dar `UNIQUE`;
- se le cambia la forma sólo a la clave, y el anti-pistas debe detectar que destaca;
- se cruza la relación de una familia con el tablero de otra, para que `ternaryHolds` no sea
  vacíamente cierto — si lo fuera, las tres comprobaciones anteriores pasarían sin significar nada.

Es la contrapartida necesaria de mover la validación al muestreador. Comprobar al construir es más
barato que construir para tirar, pero deja las puertas sin ejercitar, y una puerta que nunca
rechaza nada es indistinguible de una rota hasta que alguien la prueba.

## 11.12 Invariantes de la búsqueda por iluminación

```
I50  mutar conserva el parentesco: cambia una regla, o añade o quita una
I51  el mismo programa y la misma seed dan el mismo ejercicio
I52  el banco que ENTREGA la iluminación trae más tipos distintos, y menos
     concentrados, que el que entrega el muestreo al mismo presupuesto
I53  el archivo no guarda dos veces el mismo ejercicio
I54  vaciar el archivo en abanico conserva la cobertura
I55  vaciar el archivo reparte las dificultades en vez de entregarlas por bloques
```

I52 es de otra naturaleza que el resto de este documento: no comprueba una propiedad del motor,
comprueba que **una decisión de diseño sigue estando justificada**. Sustituir un algoritmo que
funcionaba sólo se sostiene mientras el nuevo gane, así que si algún día deja de ganar, este test
debe fallar y decirlo en vez de dejar el código viejo enterrado bajo el nuevo.

**Y en la fase 13 falló, que es exactamente para lo que estaba.** Contaba las celdas TOCADAS a lo
largo de la ejecución, y eso no es lo que afirma la fase 10. Un banco se lleva un número fijo de
ejercicios: lo que importa es cuántos tipos distintos hay entre **los entregados**. El muestreo con
rechazo toca muchas celdas porque hace muchos intentos, pero entrega repetidos; el archivo entrega
uno por celda por construcción. Con la medida vieja, en `series` el muestreo tocaba 50 celdas y la
iluminación 44. Con la correcta, de 40 ejercicios entregados el muestreo trae 27 tipos y la
iluminación 40, y el tipo más repetido baja del 13 % al 8 %.

Conviene registrar cómo salió a la luz, porque el orden importa y es incómodo: la medida vieja
empezó a fallar al corregir dos hipótesis demasiado laxas del solver (doc 06.2). Rechazar menos
favorece al muestreo con rechazo más que a la iluminación, así que parte del margen que I52 medía
venía de un defecto. Revisar un estadístico justo después de que deje de salir el resultado que uno
quiere es sospechoso por definición; lo que lo sostiene aquí es que el estadístico nuevo mide lo que
la fase 10 siempre dijo atacar —la CONCENTRACIÓN del banco (riesgo R9)— y que gana en las dos
familias, en los dos presupuestos y con las dos semillas probadas. El umbral no se tocó.

I50 es el que da sentido a mutar el programa en vez de la seed. Sin localidad —cambio pequeño en el
genoma, cambio pequeño en el comportamiento— partir de un buen ejemplar no aporta nada, y la
iluminación sería un sorteo más caro que el muestreo directo.

## 11.12b Invariantes de la fase 13

```
I56  en `missing_middle`, el lado DERECHO también descarta a todos los
     distractores: la clave es la única que reproduce la casilla siguiente
I57  el solver recupera la instrucción EXACTA sin ver el ADN, no una
     cualquiera que también encaje
I58  cambiar la orden cambia la casilla resultante: la indirección no es
     decorado
I59  las cinco opciones llevan el MISMO símbolo
I60  romper la clave de un ítem de instrucción le quita el veredicto UNIQUE
I61  G5 caza un SEGUNDO criterio que señala a otra celda (el intruso)
I62  G1 caza un programa que declara un criterio que el tablero no cumple
I63  la derivación cita el criterio DECLARADO, no el más barato que se halle
```

I56 e I59 son de la clase que más rinde en este proyecto: comprueban que una propiedad **del
producto** se cumple, no que una función devuelva lo que devuelve.

I56 cierra una asimetría del validador que nadie había mirado. El generador comprueba SIEMPRE
hacia adelante —la matriz de eliminación pregunta si la opción es lo que la lógica predice desde
la casilla anterior— y con la incógnita al final eso agota el problema. Con hueco interior no:
podría haber ítems correctos por la izquierda y ambiguos por la derecha, y serían injustos, porque
el orden de lectura decidiría quién acierta. La comprobación se hace hacia adelante aunque hable
del lado derecho —se pone la opción en el hueco y se avanza un paso—, que es lo que permite no
exigir que los operadores sean invertibles.

I59 impide la pista superficial más grave que este motor puede producir. Si el símbolo de la orden
cambiara entre opciones, bastaría buscar «el que toca» para acertar sin entender nada. Además
sería incoherente: el marcador es enunciado, no respuesta.

I57 exige la instrucción EXACTA y no una cualquiera que encaje, y la diferencia importa: si el
solver leyera otra orden que también explicara el tablero, el ítem tendría dos lecturas y la
derivación que ve el usuario no sería la que el motor comprobó.

I61-I63 son las del intruso, y existen por una razón concreta: esa familia acepta el 77 % de lo
que intenta y **sólo una puerta dispara**. Según el criterio del propio proyecto eso es una señal
de alarma, y la respuesta es la misma que se dio con `setgrid`: no razonar sobre por qué está
bien, sino romper un tablero sano y comprobar que la puerta lo caza.

I62 cubre un hueco que la primera versión de la vía del intruso tenía y nadie había notado:
**no existía G1**. G5 busca en todo `H_pred` y se conforma con que haya UNA lectura, así que un
tablero donde el rasgo que separa no fuera el que el programa declara habría pasado igual, y el
ejercicio habría salido con una derivación que habla de otra cosa. La derivación es la promesa
central del producto; tiene que comprobarse contra el ADN y no contra lo que se encuentre.

I61 merece un apunte de método. La primera versión rompía el tablero cambiando el tono de una
celda, y fallaba en los tableros que ya traían ruido en ese canal: con tres valores distintos no
hay reparto 4-1 y no se creaba ningún criterio rival, así que la prueba no probaba nada
precisamente en los ítems difíciles. Ahora iguala el canal en las cinco celdas ANTES de romperlo,
y así el segundo criterio está garantizado.

## 11.12c Invariantes del diagnóstico del catálogo (fase 14)

```
I65  una celda declarada INALCANZABLE está vacía en todas las pasadas
I66  con UNA sola pasada no se declara nada inalcanzable
I67  las bandas de complejidad cortan donde su documentación dice
```

Las tres vigilan lo mismo: que el informe **no afirme lo que no puede afirmar**. Un diagnóstico
que dice «falta un operador» cuando lo que falta es presupuesto hace perder el tiempo en la
dirección equivocada, y lo hace con la autoridad de una medición — que es peor que no decir nada.

I66 es la que más vale y es la menos vistosa: fija que el comportamiento por defecto sea el
prudente. Quien llame a `coverageOf` con una sola pasada obtendrá el mapa y ningún veredicto, sin
tener que haber leído por qué.

I67 protege un eje del mapa. Si los cortes de complejidad se mueven, todos los informes anteriores
cambian de significado sin avisar; la prueba los ancla construyendo escenas de 1 a 6 figuras y
comprobando en qué banda caen.

## 11.12d Invariantes de la auditoría (doc 13)

```
I68  clave y píxeles coinciden sobre TODO el grupo de rotación y reflexión
I69  misma clave canónica implica distancia CERO
I70  todo canal tiene retículo finito en todo layout
I71  un ítem retirado NO se sirve, por ninguna vía
I72  la retirada tiene vuelta atrás, y un revisor puede ejercerla
I73  la exclusión se respeta: nadie repite ejercicio en una sesión
I74  la habilidad se mueve con los intentos; un abandono no cuenta
I75  TODA familia guarda una firma no vacía y al menos una lógica
```

I68 e I69 son las dos que más dicen sobre cómo fallan los tests de este proyecto. La creencia
equivocada que I68 corrige **estaba fijada por un test anterior**, y ese test comparaba dos claves
canónicas entre sí: el módulo consigo mismo. Un test así no puede detectar que el módulo entero
está equivocado, sólo que es coherente. I68 compara contra PÍXELES, que es la única referencia
externa que tiene esa capa. I69 hace lo mismo entre dos módulos: la canonicalización y el
emparejamiento decidían «misma figura» con criterios distintos y nada los confrontaba.

I71-I75 son las primeras de `packages/persistence`, que tenía cero y estaba fuera de `npm test`.
I75 es la que más valor tiene por línea: recorre todas las familias del registro comprobando que
la firma guardada diga algo, y el defecto que fija había dejado una familia entera servida al 27 %.

## 11.13 Calibración psicométrica (`packages/psych`)

Un estimador estadístico no se comprueba como una función normal: no hay una salida correcta que
exigir, hay una distribución. La prueba de referencia del campo es la **recuperación de
parámetros** — simular con `a` y `b` conocidos y ver si el ajuste los devuelve — y es la que se
hace aquí. Es además la única validación honesta posible hoy: el banco no tiene ni un intento
real, así que no hay nada que calibrar; lo que sí se puede demostrar sin usuarios es que el día
que los haya, el número que salga significará lo que dice significar.

```
P01  la escala Elo y la escala logit son la misma escala (400/ln 10, exacto)
P02  la información de Fisher es máxima cerca de b, y el suelo de azar la desplaza
P03  recupera los parámetros simulados       b: r=0,985 · a: r=0,936
P04  recupera igual con entrega ADAPTATIVA   b: r=0,977 (matriz al 47 %)
P05  los errores estándar son optimistas por un factor 1,5 — medido, no supuesto
P06  la vigilancia detecta un ítem con doble solución que el solver da por bueno
P10  ...y NO retira ninguno de 80 ítems sanos con 24.000 respuestas
P07  elegir por información mide la habilidad un 18 % mejor que por cercanía en Elo
P08  el sorteo entre los mejores reparte la exposición
P09  un ítem sin calibrar se ordena con la misma fórmula, no con otra rama
P17  ...y un distractor MUY atractivo tampoco se retira: 40 de 40 avisados, 0 retirados
```

P07 es de la misma naturaleza que I52: no comprueba una propiedad del motor, comprueba que **una
decisión de diseño sigue estando justificada**. Si elegir por información dejara de medir mejor
que elegir por dificultad parecida, toda la calibración sería trabajo sin destino, y este test lo
diría.

P06 y P10 hay que leerlos juntos, y no por simetría: **P10 costó rehacer los umbrales**. Con
umbrales fijos, P06 pasaba y P10 habría fallado estrepitosamente (23 retiradas de un banco sin un
solo defecto). Un detector se valida por sus dos errores o no se valida.

Además, `npm run cohorte` ejercita el ciclo completo sobre el esquema y el código reales —
selección adaptativa, registro de intentos, Elo, calibración, vigilancia, cuarentena — con una
cohorte simulada. Demuestra que la cañería funciona; **no** demuestra que los ítems del banco se
comporten así, porque las respuestas salen del propio modelo. Confundir las dos cosas sería el
error clásico de la simulación.

## 11.14 Arranque en frío, elección y diagnóstico (fase 12)

```
P11  el modelo aprende lo que la fórmula estructural no ve   (0,645 → 0,145)
P12  ...y dice que NO cuando las columnas son ruido: no se despliega
P13  con 60 ítems la cresta le gana a los árboles            (0,200 · 0,417)
P14  el logit recupera los coeficientes simulados            (r > 0,97)
P15  la interacción con θ separa novatos de expertos  (error 0,9 % frente a 67 %)
P16  el diagnóstico halla el sesgo plantado y ninguno donde no lo hay
```

P12 es el test más importante de la fase y el menos vistoso: **impide desplegar un modelo que no
gana**. Un modelo con cincuenta parámetros siempre parece mejor dentro de la muestra; la validación
cruzada es lo único que lo desmiente, y sin un test que la exija, la comparación se hace una vez,
sale bien, y nadie la repite.

P13 y P17 comparten naturaleza con I52 y P07: no comprueban una propiedad del motor sino que una
decisión sigue siendo la correcta. P13 vigila la elección de modelo —si algún día hay miles de
ítems calibrados y los árboles ganan, fallará y habrá que cambiar el valor por defecto— y P17
vigila que el detector de ítems corruptos no confunda un distractor eficaz con uno inválido.

## 11.7 Cobertura objetivo

| Módulo | Cobertura mínima | Tipo dominante |
|---|---|---|
| `core/` | 100 % ramas | Propiedades |
| `rules/` | 100 % ramas, todos los operadores en I11–I18 | Propiedades |
| `solve/` | 95 % | Propiedades + gauntlet |
| `distract/`, `quality/` | 90 % | Propiedades + unitarios |
| `render/` | 85 % | Golden + metamórficos |
| `web/` | Sin objetivo | E2E de los flujos críticos |

La asimetría es deliberada: el motor exige cobertura total porque sus fallos son silenciosos; la
interfaz falla de forma visible y no necesita la misma red.
