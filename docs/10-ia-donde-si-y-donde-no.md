# 10 · Análisis crítico: qué tecnología para cada componente

La pregunta del enunciado —¿un algoritmo evolutivo o una búsqueda con restricciones puede ser más
apropiado que una red neuronal para generar ejercicios?— tiene una respuesta clara: **sí, y por un
margen amplio**. A continuación el razonamiento, componente a componente.

## 10.1 El criterio

Una red neuronal aporta valor cuando se cumplen **las tres** condiciones:

1. la función objetivo es **desconocida o no expresable** en forma cerrada;
2. existen **muchos datos etiquetados** de esa función;
3. un error del modelo es **tolerable** (degrada la experiencia, no la corrompe).

En este proyecto, el núcleo falla las tres a la vez: la función (¿satisface esta escena estas
reglas?) es **exactamente conocida**, no hay datos y **un error es catastrófico y silencioso**.
Por eso el motor es simbólico. Donde sí se cumplen las tres condiciones —predecir conducta
humana— el ML es la herramienta correcta, y ahí se usa sin reservas.

## 10.2 Componente por componente

### Generación de ejercicios → **búsqueda con restricciones + algoritmo evolutivo**

| Enfoque | Veredicto |
|---|---|
| Red generativa (GAN/difusión sobre imágenes) | **No.** Produciría píxeles sin ADN: no sabríamos la respuesta correcta, que es justo lo que necesitamos. Invierte la relación causal del sistema. |
| LLM generando ejercicios | **No** como generador. Un LLM no garantiza unicidad ni reproducibilidad por seed, y alucina reglas. **Sí** como asistente de diseño: proponer *nuevos operadores* para que un humano los implemente y testee. |
| Muestreo con rechazo | **Sí para el MVP.** Simple, correcto, suficiente. |
| **CSP para la escena semilla** | **Sí.** Las precondiciones de las reglas son restricciones sobre dominios finitos: es literalmente un CSP. Resolverlo bien evita la mayor parte de los rechazos. |
| **MAP-Elites (quality-diversity)** | **Sí, fase 2.** Es el encaje natural (ver 10.3). |

### Solver y unicidad → **enumeración simbólica acotada. Nunca ML**

No es una preferencia de estilo: un solver aprendido con 99 % de exactitud publicaría un ítem
corrupto de cada cien, y **no sabríamos cuál**. El coste de un falso negativo es asimétrico y
permanente. Además el problema es decidible (retículos finitos), así que renunciar a la decisión
exacta a cambio de una aproximación sería un mal negocio en todos los ejes.

### Estimación de dificultad → **ML clásico, tabular**

Aquí sí hay una función desconocida (la conducta humana), datos abundantes y errores tolerables.

- **Elo** (online) → **IRT 2PL** (lote) → **GBM** para arranque en frío. En ese orden, y en ese
  orden por una razón: cada etapa requiere más datos que la anterior y las tres coexisten.
- Una red neuronal sobre las features tabulares del ADN **no batiría a LightGBM** con menos de
  ~10⁵ ítems calibrados, y sería menos interpretable. No hay motivo para usarla.

### Detección de ambigüedad → **simbólica en primer lugar; ML como señal secundaria**

El solver es la autoridad. Un clasificador entrenado sobre las etiquetas de revisión humana puede
añadirse después para **priorizar la cola de revisión** (qué ítems mirar primero), nunca para
decidir la publicación.

### Elección de distractor → **logit multinomial / GBM**

Modelar `P(elige opción j | etiqueta_j, distancia_j, θ_usuario)` es un problema de elección
discreta clásico. Un **logit condicional** (McFadden) es la formulación exacta y tiene la ventaja
de que sus coeficientes son interpretables: "la mutación `RULE_INVERTED` atrae 2,3 veces más que
`LOCAL_PERTURBATION`, y el efecto decae con la habilidad". Esa interpretabilidad alimenta de
vuelta al generador. Una red neuronal daría la misma exactitud sin decir nada útil.

**Implementado en la fase 12**, con dos correcciones que sólo se vieron al medir:

*El modelo va condicionado a haber fallado.* Meter la clave en el mismo sorteo que los
distractores recuperaba los atractivos plantados sólo a medias (r = 0,55); ajustando únicamente
sobre respuestas incorrectas, r = 0,92. La razón es estructural: resolver tiene dos etapas —ver la
regla o no, y sólo entonces elegir entre lo que parece— y la primera ya la modela el IRT. Un
parámetro que tiene que explicar dos cosas no explica bien ninguna.

*La interacción con la habilidad no atenúa: separa.* Este documento decía «el efecto decae con la
habilidad» y el primer test dio por hecho que sin la interacción el efecto saldría más pequeño.
Es falso: con θ centrada, un efecto de +1,4 que decae a razón de −1,4 sigue promediando +1,4. Lo
que se pierde al quitarla no es el promedio sino la separación — el modelo sin interacción predice
un 53 % de elecciones de `RULE_INVERTED` tanto para novatos como para expertos, cuando lo observado
es 85 % y 18 %. El error en los extremos pasa de 0,9 % a 67 %.

### Selección adaptativa de ejercicios → **máxima información de Fisher, no RL**

Es el punto donde más se abusa del aprendizaje por refuerzo. Con un modelo IRT ya ajustado, el
ítem óptimo para un usuario de habilidad θ es el que **maximiza la información de Fisher**:

```
I(θ) = a² · P(θ) · (1 − P(θ))        → máxima cuando b ≈ θ
```

Es teoría de tests adaptativos (CAT) con cincuenta años de validación, es una fórmula cerrada, y
no requiere entrenamiento. RL resolvería peor un problema ya resuelto, con miles de episodios de
exploración a costa de usuarios reales. **Un bandit contextual sí tiene hueco**, pero para una
pregunta distinta: equilibrar explotación (el ítem informativo) y exploración (calibrar ítems
nuevos). Eso es un problema de bandits, no de RL secuencial.

**Implementado en la fase 11.** Dos cosas que sólo se vieron al medirlo:

La primera, que un ítem sin calibrar no necesita su propia rama. Es un 2PL con `a = 1` y `b`
leído de su Elo, porque Elo *es* Rasch y Rasch *es* 2PL con la pendiente fijada. El banco entero,
recién generado y veterano, se ordena con la misma fórmula.

La segunda, que la exploración no era opcional. Sin ella, sobre una cohorte simulada de 900
usuarios y 23.400 respuestas **se sirvieron 48 de los 86 ítems del banco**, y el ítem con doble
solución que se había inyectado a propósito recibió 5 respuestas: la vigilancia no pudo ni
mirarlo. Lo grave no es la cobertura sino a quién le toca quedarse fuera — **un ítem corrupto se
esconde solo**. Como los usuarios buenos lo fallan, su Elo sube, parece durísimo y deja de
parecerse a la habilidad de nadie. Reservando el 15 % de las entregas para lo menos observado se
sirvieron los 86, el ítem defectuoso llegó a 74 respuestas y se retiró con z = 4,4. Es el bandit
de este párrafo, en su forma más simple, y sin él la vigilancia del doc 08.5 es decorativa.

### Explicaciones en lenguaje natural → **plantillas; LLM opcional para pulir**

La derivación ya contiene la prueba. Las plantillas la convierten en texto correcto por
construcción. Un LLM puede reescribirla con mejor prosa o adaptarla al nivel del usuario, pero
**recibe la derivación como entrada y no puede contradecirla**; su salida se valida comprobando
que menciona todos los bindings y ninguna regla inexistente.

### Usos legítimos de un LLM en el proyecto

1. **Triaje de feedback humano**: agrupar notas libres de revisores en categorías.
2. **Asistente de diseño de operadores**: proponer nuevas reglas a partir de ítems de examen
   reales para que un humano las formalice.
3. **Redacción de explicaciones** (supervisada, como arriba).
4. **Solver ingenuo como sonda de calidad**: pasar el ítem renderizado a un modelo multimodal y
   ver si acierta. Un ítem que un VLM resuelve trivialmente probablemente tiene una pista
   superficial. Es un uso interesante y barato de implementar, pero **como señal, jamás como
   veredicto**: los VLM fallan en razonamiento visual abstracto por motivos que no se
   correlacionan con la dificultad humana. Fase 3, con expectativas contenidas.

### Redes neuronales: el único hueco defendible

Una CNN pequeña que produzca un **embedding perceptual** de la escena renderizada, para medir
similitud entre opciones de forma más parecida al ojo humano que el IoU.

Incluso ahí conviene ser escéptico: IoU sobre raster más distancia estructural cubre
probablemente el 90 % del valor a coste cero, es determinista y es depurable. La CNN sólo se
justifica si aparecen fallos de similitud que las métricas geométricas no capturan. **Hipótesis a
validar, no decisión tomada.**

## 10.3 Por qué MAP-Elites es la elección correcta — **implementado y medido**

| Propiedad del problema | Consecuencia |
|---|---|
| El genotipo (`RuleProgram`) ya es discreto y estructurado | Mutación y cruce son operaciones triviales… *una vez que el generador acepta un programa como entrada*, que no era el caso (doc 05.4) |
| La evaluación es exacta, determinista y barata (~1 ms) | Se pueden permitir 10⁶ evaluaciones; no hace falta un modelo sustituto |
| Queremos cobertura, no un óptimo | **Quality-diversity, no optimización clásica** |
| El espacio tiene muchos óptimos locales aislados | Un GA de élite única colapsa a un solo tipo de ejercicio |
| Los descriptores son naturales | (familia × dificultad × operador dominante × complejidad visual) |

MAP-Elites mantiene un **archivo**: la mejor solución encontrada en cada celda del espacio de
descriptores. El resultado no es "el mejor ejercicio", sino un **banco cubierto uniformemente**,
que es exactamente el producto que se necesita.

Además ofrece algo que ningún enfoque neuronal daría: cuando una celda del archivo queda vacía
—por ejemplo, "dificultad 9 con complejidad visual baja"— eso **es información**: indica que esa
combinación no es alcanzable con el conjunto de operadores actual, y señala con precisión qué
operador nuevo hace falta. El algoritmo de búsqueda se convierte así en una herramienta de
diagnóstico del propio catálogo de reglas.

### Eso se implementó en la fase 14, y llegar a que dijera la verdad costó tres intentos

`npm run cobertura`. Lo que hay que contar no es que funcione, sino **por qué casi no funcionó**,
porque las tres versiones intermedias producían informes convincentes y falsos.

**Primero: en el mapa del archivo, «celda vacía» no está definido.** Su clave es
`dificultad|lógicas|firma` y la firma es una cadena DESCUBIERTA del programa, no un valor de una
lista. No se puede enumerar lo que nunca se ha visto, así que no hay forma de saber qué celdas
faltan; con ese descriptor la única pregunta contestable es «cuántas se han tocado», que es lo que
se venía midiendo. El diagnóstico necesita un mapa con ejes **enumerables a priori**: dificultad
1–10 × complejidad visual en tres bandas, que es exactamente el del ejemplo de arriba.

**Segundo: los cortes del eje visual estaban donde no separaban nada.** Los puse mirando la
fórmula (`0,6 · min(2, vc/6)`, que satura en 12) y corté en 6 y 12; medido, la complejidad visual
real de este motor va de 2,3 a 8,3, así que el 90 % de los ítems caía en «baja» y la banda «alta»
salía vacía en las ocho familias. Ahora los cortes están en la unidad que la métrica mide —figuras
por casilla: 1–2, 3–4, 5 o más— y son absolutos, no cuantiles, porque un corte definido sobre la
distribución observada se mueve con ella y cambia el significado de todos los informes anteriores
sin que nadie lo note.

**Tercero, y el que más costó: una celda vacía tiene CUATRO motivos posibles y sólo uno es
información.**

| Motivo | Qué pide | Cómo se distingue |
|---|---|---|
| El catálogo no llega | un operador **más caro** | por encima del techo, vacía en todas las pasadas |
| No se buscó bastante | **presupuesto** | la búsqueda seguía descubriendo al terminar |
| Lo prohíbe la configuración | cambiar `maxItems` | la banda entera vacía y pide más figuras de las permitidas |
| La familia salta el nivel | palancas **más finas** | por debajo del techo de la familia |

El cuarto no estaba previsto y salió al medir: la banda «alta» necesita cinco figuras por casilla y
`GenConfig.maxItems` vale 4, así que estaba vacía en seis familias por un tope de configuración sin
ninguna relación con los operadores. Habría sido facilísimo leerlo como «falta un operador que
recargue la casilla».

Y el criterio para separar (1) de (2) falló dos veces:

- Con **una** pasada, `odd_one_out` se declaraba saturado a las 700 evaluaciones —última celda
  nueva en la 300— y el informe afirmaba **siete** celdas inalcanzables. A 2.500 seguía
  descubriendo hasta la 842 y quedaban tres: la curva de descubrimiento se aplana un rato y luego
  sigue.
- Con **dos** pasadas de presupuesto creciente tampoco: una decía que la banda baja de esa familia
  llegaba a dificultad 4 y otra, con otra semilla, que llegaba a 8. **Lo que domina no es el
  presupuesto sino la semilla**, que es precisamente lo que I52 ya había enseñado con el recuento
  de celdas y que no supe aplicar aquí hasta tropezar otra vez.

La versión que se queda replica con **tres semillas independientes**, estima el techo sobre la
unión y sólo declara inalcanzable lo que las tres dejan vacío. Y con una sola pasada no declara
nada: el valor por defecto tiene que ser el prudente, porque es el que se usa sin leer.

### Lo que el diagnóstico dice hoy

Con tres pasadas de 600 evaluaciones por familia, **tres celdas inalcanzables**, todas de la misma
familia y todas con la misma lectura:

> `odd_one_out`, dificultad 9 y 10 con complejidad visual baja: el catálogo llega a 8. Haría falta
> una lectura de coste activo de unos 12,8 y el operador más caro que existe cuesta 10. **Falta un
> predicado caro que no añada figuras.**

Eso es la promesa de este documento cumplida al pie de la letra, y además es accionable: los
criterios baratos del intruso se leen de un vistazo y los caros —paridad, simetría de la
disposición— necesitan varias figuras para ser visibles. Lo que falta es un predicado abstracto
sobre UNA figura: que su número de lados coincida con algo suyo, que tenga eje de simetría propio.

Y **ocho niveles que las familias saltan** —`countgrid` no produce 7, 8 ni 9; `odd_one_out` no
produce 5, 6 ni 7 en complejidad baja—, que piden lo contrario: no un operador más caro, porque
subir el coste mueve el hueco en vez de rellenarlo, sino palancas con más pasos. Es el mismo
diagnóstico que explica el r = 0,56 de `countgrid` en el doc 12.5, y ahora sale de una medición en
vez de de una sospecha.

### Lo que la medición confirmó, y lo que corrigió

La predicción de este documento se cumplió: a igual presupuesto, la iluminación cubre más tipos
distintos y reparte mucho mejor. En `grid 3×3` pasa de 62 a 101 tipos y la combinación de reglas
más repetida baja del 7 % al 2 % del banco.

Pero conviene señalar que la primera medición decía lo contrario en `series` —52 tipos frente a
61—, y que la causa no estaba en el algoritmo sino **en cómo lo estaba midiendo**: las mutaciones
inaplicables consumían presupuesto sin llegar al validador. Es un recordatorio de que una
recomendación de diseño no se valida sola por ser correcta sobre el papel; si la primera medida
hubiera bastado, la conclusión habría sido abandonar un algoritmo que funciona.

**Y volvió a pasar en la fase 13, por otra vía.** La medida seguía contando celdas TOCADAS durante
la ejecución, y eso favorece a quien hace muchos intentos aunque entregue repetidos. Lo que el
banco se lleva son N ejercicios, y ahí la diferencia es de otro orden: de 40 entregados, el muestreo
trae 27 tipos distintos en `series` y 22 en `grid 3×3`; el archivo trae 40 en ambas, porque entrega
uno por celda por construcción. La conclusión de este documento aguanta —mejor de lo que decía la
medida anterior—, pero el estadístico con el que se defendía no era el correcto. Dos veces seguidas
el mismo patrón: **la recomendación era buena y la medida no**.

Y una advertencia práctica que este documento no anticipaba: **el archivo hay que saber vaciarlo**.
Ordenarlo por calidad —lo obvio— concentraba los primeros N en unas pocas celdas y deshacía la
cobertura recién ganada. Se recorre en abanico, repartiendo las dificultades de una en una y no por
bloques de nivel (doc 05.4).

## 10.4 Resumen ejecutivo

| Componente | Tecnología | Fase |
|---|---|---|
| Modelo de figura, reglas, solver, distractores, calidad | Simbólico determinista | **1** |
| Escena semilla | CSP sobre dominios finitos | **1** |
| Dificultad a priori | Fórmula lineal sobre features | **1** |
| Dificultad online | Elo (≡ Rasch incremental) | **1** |
| Búsqueda de ítems | Muestreo con rechazo → **MAP-Elites** | 1 → **hecho** |
| Dificultad calibrada | IRT 2PL en lote | 2 |
| Arranque en frío | LightGBM sobre features del ADN | 3 |
| Elección de distractor | Logit condicional | 3 |
| Selección adaptativa | Información de Fisher + bandit para calibrar | 2 |
| Explicaciones | Plantillas (+ LLM opcional) | 1 (+3) |
| Triaje de revisión | Clasificador sobre etiquetas humanas | 3 |
| Embedding perceptual | CNN pequeña | 4, sólo si se demuestra necesaria |

**Ninguna red neuronal en las fases 1 y 2, y el sistema es plenamente funcional.** Ése es el
indicador de que la arquitectura está bien repartida.
