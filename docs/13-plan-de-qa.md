# 13 · Plan de QA

Este documento es distinto del doc 11. El doc 11 describe **la estrategia de tests**: qué
invariantes existen y por qué. Éste describe **una auditoría**: qué se va a mirar, con qué
criterio, en qué orden, y qué queda deliberadamente fuera.

La diferencia importa porque los dos fallan de formas distintas. Una suite de tests verde dice que
el código hace lo que los tests dicen; no dice que los tests digan lo correcto, ni que lo escrito
en los documentos siga siendo verdad, ni que una puerta que nunca rechaza esté viva. Las tres
revisiones anteriores de este proyecto —la auditoría de la fase 7, el repaso de la fase 12 y los
hallazgos de la fase 13— encontraron casi todo **con la suite en verde**.

## 13.1 Qué se audita, y por qué en este orden

El orden es por **consecuencia de un fallo**, no por tamaño ni por novedad.

| Nivel | Qué | Por qué primero | Líneas |
|---|---|---|---|
| 1 | Solver, generador, matriz de eliminación, aplicación de reglas, canonicalización, emparejamiento | Un fallo aquí publica un ítem con la respuesta equivocada. Es el único fallo que destruye el producto en vez de degradarlo | ~1.840 |
| 2 | Operadores (serial, ternario, marcador, invariante), distractores, familias | Un fallo aquí produce ítems ambiguos o triviales: degrada, no destruye | ~2.300 |
| 3 | Calidad, dificultad, muestreo, iluminación, cobertura, `psych` | Un fallo aquí **miente sobre el producto**: mide mal, calibra mal o afirma cosas falsas en un informe | ~3.900 |
| 4 | Persistencia, render, web, guiones | Un fallo aquí se ve enseguida y no corrompe el razonamiento | ~2.000 |

## 13.2 Los cinco criterios de la revisión

Leer 13.500 líneas buscando «errores» no es un criterio: es una intención. Cada línea se mira
contra cinco preguntas concretas, y las cinco salen de defectos que este proyecto ya ha tenido.

**C1 · ¿Hace lo que su comentario dice?** El proyecto documenta mucho y en prosa afirmativa, así
que un comentario desfasado es una afirmación falsa con aspecto de especificación. Ya ha pasado
tres veces: `explainSelection` prometía en su cabecera algo que nadie había conectado,
`defaultBoundary` existía sin usuarios, y `uniformShiftForAxis` decía «sólo se aplica con
semántica cíclica» mientras se aplicaba a todos los canales.

**C2 · ¿Puede esta comprobación fallar alguna vez?** Una puerta que nunca rechaza es
indistinguible de una rota. Se busca: condiciones tautológicas, guardas inalcanzables, umbrales
fuera del rango de los datos, ramas muertas. Ya ha pasado: la matriz de eliminación del intruso
se derivaba del veredicto del solver, así que G3 repetía G5 en vez de comprobar algo.

**C3 · ¿Está esta clase de programa cableada en todos los sitios que la necesitan?** Hay cuatro
clases (`serial`, `ternary`, `marker`, `invariant`) y cada una tiene que aparecer en el
descriptor, el mutador, la matriz, el coste, las características y el diagnóstico. Un `switch`
incompleto no falla: cae en el caso por defecto y produce resultados plausibles. Ya ha pasado tres
veces con el descriptor del archivo, y las tres en silencio.

**C4 · ¿Sigue siendo cierto el número publicado?** Toda cifra en un documento o en un mensaje de
commit es una afirmación con fecha. Se comprueba volviéndola a medir, no releyéndola. Ya ha
pasado: el doc 12 publicó correlaciones de antes de existir dos familias, y antes de eso publicó
mediciones que no eran reproducibles porque el guion sorteaba sin semilla.

**C5 · ¿Qué pasa con la entrada que nadie esperaba?** Cero elementos, un retículo de tamaño uno,
una familia de un solo carril, `NaN`, una lista vacía en un `Math.max`, un índice negativo. El
motor es puro y determinista, así que estos casos no dependen del entorno: o están tratados o no.

## 13.3 Qué NO se audita, y por qué

Decirlo importa tanto como lo anterior, porque una auditoría que no declara sus límites invita a
leerla como completa.

- **La psicometría no se valida contra datos reales**, porque no hay. `packages/psych` se prueba
  con cohortes simuladas del propio modelo, lo que demuestra que los estimadores recuperan los
  parámetros que se les plantaron — no que los ítems reales se comporten así. Está dicho en el
  doc 12 y sigue igual.
- **La dificultad percibida no se valida.** La fórmula del doc 08.4 es una conjetura calibrada
  contra sí misma. Lo que diga un humano sobre si un ítem de instrucción es más difícil que uno de
  tres reglas es una pregunta abierta, y lo seguirá siendo hasta que haya intentos.
- **No hay auditoría de seguridad del despliegue** (cabeceras, TLS, límites de tasa): el MVP no
  tiene autenticación real y eso ya está documentado como fuera de alcance en el doc 12.4.
- **No se auditan las dependencias** más allá de constatar que los paquetes del motor y `psych`
  tienen cero.
- **El render no se compara contra una imagen de referencia.** Se comprueba que el SVG es válido,
  que las figuras caen dentro del lienzo y que el orden de capas es el correcto; que «se vea
  bien» no es una propiedad verificable sin un ojo humano.

## 13.4 Qué se produce

1. **Hallazgos** con severidad, cada uno con el fichero y la línea, y con la distinción explícita
   entre *defecto* (el código hace algo incorrecto), *riesgo* (el código es correcto hoy y frágil)
   y *afirmación caducada* (el código es correcto y lo escrito ya no).
2. **Tests nuevos** sólo para lo que un test puede fijar. Un comentario desfasado se arregla
   escribiendo; una puerta muerta se arregla con un test que la mate a propósito.
3. **Mediciones repetidas** de todo número publicado que la auditoría toque.
4. Un apartado final con **lo que se deja sin arreglar y por qué**.

## 13.5 Qué se leyó, exactamente

Conviene decirlo antes de los hallazgos, porque una auditoría sin alcance declarado se lee como
completa.

| Nivel | Leído línea a línea | Auditado por sonda dirigida |
|---|---|---|
| 1 | `canonical`, `matching`, `lattices`, `scene`, `channels`, `solver`, `generator`, `elimination`, `apply` | — |
| 2 | `select`, `struct`, `distribute`, `grid`, `series`, `oddoneout`, `marker`, `invariant`, `ternary`, `types` | `arith`, `distractors`, `analogy`, `setgrid`, `countgrid` |
| 3 | `score`, `anticue`, `metrics`, `features`, `coverage`, `illuminate`, `mutate` | `sampler` (leído en la fase 13), `psych` (17 tests de recuperación) |
| 4 | `input`, las tres rutas de API, `store`, `saveReview`/`quarantine`/`restore`, `bank` | `db` (resto), `schema`, `render/svg` |

«Sonda dirigida» quiere decir que no se leyó entera sino que se le hicieron preguntas concretas y
se comprobaron con una medición. Donde dice eso, el alcance es menor y así conviene leerlo.

## 13.6 Hallazgos

Diez, y ninguno lo habría encontrado la suite: estaba verde al empezar y al acabar. Se separan
como el plan prometía — defecto, riesgo y afirmación caducada — y con la nota de si eran
alcanzables hoy.

### F1 · La canonicalización de la reflexión estaba mal en las dos direcciones · **defecto**

`canonicalRotation` aplicaba la identidad del grupo diédrico `flip∘rot(r) == rot(−r)∘flip`, que es
correcta, al orden de composición equivocado: el renderer emite `rotate(...) scale(-1 1)` y en SVG
eso refleja PRIMERO y gira después. Medido contra píxeles sobre los 24 giros y los dos reflejos de
los diez glifos, fallaba en **seis de los diez** y en ambos sentidos:

- `(r,1)` y `(r,0)` se dibujan idénticos (IoU 1,000) y tenían claves distintas. Es la dirección
  peligrosa: la puerta G4 habría dejado pasar dos opciones que el usuario ve iguales.
- `(r,1)` y `(−r,0)` compartían clave y se dibujan distintos (IoU 0,51 a 0,74).

Y apareció lo que el modelo no contemplaba: la flecha no tiene eje vertical pero su reflejo **sí**
es una rotación suya —media vuelta—, así que `(r,1)` y `(r+12,0)` son la misma figura. 24 parejas
idénticas con claves distintas.

**Inalcanzable hoy**: ningún muestreador ni ninguna mutación pone `flip` a 1. Pero inalcanzable por
accidente, no por diseño.

**Lo que hace este hallazgo distinto de los demás: había un test que fijaba la creencia falsa.**
Se llamaba «flip SÍ es redundante… equivale a rotar al revés» y comparaba dos claves canónicas
entre sí — el módulo consigo mismo. Así se puede fijar cualquier creencia, incluida una falsa. La
versión que ahora lo ancla (I68) compara contra **píxeles**, que es la única referencia externa que
tiene esta capa.

### F2 · Tres nociones distintas de «la misma figura» · **riesgo**

Los dos módulos que deciden si dos cosas son iguales no estaban de acuerdo, y el tercero tampoco:

| Módulo | Qué hacía |
|---|---|
| `canonItem` | anulaba los atributos no observables |
| `itemDistance` | los comparaba en crudo |
| `matchScenes` | no descartaba los elementos invisibles |

Medido: dos figuras con la **misma clave canónica** —relleno sólido con tono blanco frente a sin
relleno— salían a distancia 8. Y dos escenas que no dibujan nada, a distancia 8 también. Importa
porque `matchScenes` es quien decide qué objeto es cuál entre dos casillas: una distancia inflada
puede hacer que el emparejamiento correcto pierda contra uno equivocado, y entonces el solver lee
la serie de otro elemento.

Unificado en `observableInterior` (una definición de qué se ve del interior) e `isVisible` (una de
qué dibuja algo), y anclado por I69: **clave igual implica distancia cero**. Movió la aceptación de
`analogy` del 29,0 % al 26,5 %, que es el efecto real de emparejar mejor.

### F3 · Dos funciones `sceneCount` con dos implementaciones · **riesgo**

Una en `channels.ts` con el predicado escrito a mano y otra en `quality/metrics.ts` que llamaba a
`visibleItems`. Seis módulos importaban la primera y uno la segunda. Coincidían.

### F4 · `channelSize` no comprueba que el canal tenga retículo · **riesgo**

Resuelve `LATTICE_SIZE[ch]` sin más. Un canal nuevo en `ITEM_CHANNELS` sin su entrada devuelve
`undefined`, la aritmética del solver da `NaN`, y `NaN < x` es siempre falso: el canal deja de
restringir nada y ninguna puerta se queja. Fijado por I70 sobre los diez canales y los cinco
layouts.

### F5 · Una familia entera servida al 27 % · **defecto, con impacto medido en el usuario**

El más grave de los que sí ocurrían. El mapeo de almacenamiento calculaba `rule_signature` y
`n_rules` con un `switch` que conocía las clases `serial` y `ternary` y no las dos que añadió la
fase 13. Para un programa de instrucción o de intruso caía en el caso serial, donde `bindings`
está vacío, y **la firma salía como la cadena vacía**.

No es cosmético: `rule_signature` alimenta el tope de sobreexposición del riesgo R9, que limita
cuántos ítems de una misma firma se publican. Con todos compartiendo la firma vacía, el tope los
trataba como **un solo tipo**. Medido sembrando el banco:

| Familia | Antes | Después |
|---|---|---|
| `odd_one_out` | **4** ítems, 1 firma, 4 con firma vacía | **15** ítems, 5 firmas, 0 vacías |
| `series` | 15 ítems, 1 con firma vacía | 15 ítems, 0 vacías |
| Banco completo | 105 | 116 |

Una familia entera al 27 % de su cuota, en silencio, porque nada comprueba que una firma diga algo.

**Es la cuarta vez que el mismo patrón aparece en este proyecto** —el descriptor del archivo, el
mutador, el anti-pistas y ahora el almacenamiento—, así que el arreglo no es parchear el `switch`:
la firma y el recuento de lógicas pasan a ser **una función del motor** (`programSignature`,
`programRuleCount`) que usan tanto el mapa del archivo como la base. Y I75 lo recorre sobre las
ocho familias del registro, no sobre una lista escrita a mano.

### F6 · Cualquiera puede vaciar el banco · **exposición, no defecto de código**

`POST /api/reviews` no está autenticado y un veredicto descalificatorio retira el ítem de
circulación de inmediato — la propia cabecera lo llama «una palanca de control». Los
identificadores son enumerables: `GET /api/exercises` los devuelve y siguen un patrón previsible.
Un script corto vacía el banco.

El doc 12.4 deja la autenticación fuera del MVP y documenta **una** consecuencia —que cualquiera
puede enviar el `userKey` de otro y envenenar su habilidad—, pero no ésta, que es más fuerte:
envenenar la habilidad propia degrada el dato de un usuario; retirar ítems degrada el producto para
todos.

Lo hecho, que es lo proporcionado sin inventar un sistema de identidad que el MVP no tiene: la
reseña se guarda siempre; la retirada exige `ADMIN_TOKEN` **cuando esa variable está configurada**;
y la retirada es reversible (F7), que es lo que de verdad baja la gravedad. Sin la variable se
comporta como antes, y eso es una decisión consciente y no un olvido — queda escrito en el doc 12.4.

### F7 · La cuarentena no tenía vuelta atrás · **defecto**

Dos sitios ponían `status = 'quarantined'` y **ninguno** lo devolvía a `published`. La cabecera de
`quarantineExercise` argumenta que se retira en vez de borrar para que «el caso quede abierto», que
es un argumento sobre poder revisar la decisión; pero no había forma de revisarla.

Importa porque la vigilancia **retira por estadística y se equivoca**: en la fase 11 llegó a
retirar 23 ítems sanos de 86 por umbrales mal puestos. Con los umbrales corregidos el falso
positivo es raro, no imposible. Un falso positivo irreversible es material que el motor produjo
bien y el banco pierde para siempre.

`restoreExercise`, y la puerta de entrada que lo hace real: un veredicto `valid` de un revisor
sobre un ítem retirado lo devuelve a circulación. La cola de revisión ya ponía los retirados
primero desde la fase 12, así que el círculo se cierra sin UI nueva.

### F8 · Higiene de la frontera con el cliente · **riesgo**

- `exerciseId` era **el único identificador que no pasaba por el saneador**, y justamente el que
  indexa la base. Sin riesgo de inyección —todas las consultas son preparadas— pero sí de guardar
  una cadena de cualquier tamaño, y la incoherencia invitaba a copiarla.
- `notes` y `reviewer` llegaban sin acotar: el cliente decidía cuánto ocupa una fila.
- Un cuerpo JSON malformado salía como **500** en dos rutas: el error es del cliente.

### F9 · 1.546 líneas sin un solo test, y fuera de `npm test` · **hueco de cobertura**

`packages/persistence` sólo se ejercitaba de refilón por `npm run irt` y `npm run cohorte`, que no
forman parte de la suite. Ahí viven decisiones que no son de presentación: a quién se le sirve qué,
qué se retira y qué sale hacia el cliente. Siete tests nuevos y el paquete dentro de `npm test`.

De paso apareció que el mapeo `Exercise → fila` vivía en `apps/web/lib`, lo que hacía imposible
probar la persistencia sin arrastrar la aplicación web. Bajado a `packages/persistence/src/store.ts`,
que es donde vive la decisión de cómo se guarda un ejercicio.

### F10 · Código escrito para un propósito que no llegó · **afirmación caducada**

- `openMemoryDb` llevaba «sólo para tests» y **ningún test lo usaba**. Ahora sí.
- `select.ts` puntuaba las combinaciones con `3,0 · nº de etiquetas distintas`, y una restricción
  dura previa ya exige que las cuatro lo sean: el término valía `4` en todas las combinaciones que
  llegaban a puntuarse. No cambiaba ningún orden —verificado: las ocho tasas de aceptación son
  idénticas tras quitarlo— pero hacía creer que la diversidad se optimizaba cuando ya estaba
  garantizada.

## 13.7 Lo que se deja sin arreglar, y por qué

- **La exposición de F6 sigue abierta por defecto.** Cerrarla del todo exige decidir si el MVP
  tiene o no una noción de administrador, y eso es una decisión de producto, no de QA. Lo que la
  auditoría hace es dejarla escrita en el sitio donde ya viven las consecuencias de no tener
  autenticación (doc 12.4) y dar la palanca (`ADMIN_TOKEN`) para cerrarla en un despliegue.
- **El abandono sigue siendo anónimo e ilimitado.** Un cliente puede registrar abandonos en bucle
  y subir la señal `ABANDONO_ALTO` de la vigilancia. Es un aviso para revisión humana y no retira
  nada, así que el daño se limita a ruido en una cola; y es el mismo problema de identidad de F6.
- **`getDb` cachea la primera base que abre** y descarta la ruta de las llamadas siguientes. Con un
  proceso por despliegue es correcto; como API es una trampa. Se documenta en el test que la
  esquiva en vez de cambiar el comportamiento, que afectaría a todos los guiones.
- **`makeGrid(2,3)` se etiquetaría como `grid3x3`.** El registro sólo instancia 2×2 y 3×3, así que
  no ocurre; se deja como está en vez de añadir una guarda para una llamada que nadie hace.
- **La psicometría sigue validada contra datos simulados**, y la dificultad percibida sin validar.
  Estaba declarado fuera de alcance en 13.3 y sigue igual.

## 13.8 Estado al terminar

**151 tests** (122 motor · 17 psych · 7 persistencia · 5 web), typecheck limpio en los cuatro
paquetes, `next build` limpio. Al empezar eran 139 y también estaban verdes, que es justo lo que
esta auditoría venía a decir: **una suite verde no es una medición de corrección**, es una
medición de lo que la suite mira.

Invariantes nuevas: I68 (clave y píxeles sobre el grupo entero de simetría), I69 (clave igual
implica distancia cero), I70 (todo canal tiene retículo), I71 (un ítem retirado no se sirve), I72
(la retirada tiene vuelta atrás), I73 (la exclusión se respeta), I74 (la habilidad se mueve con los
intentos), I75 (toda familia guarda una firma con contenido).
