# 00 · Visión, análisis del problema y principios rectores

## 0.1 Qué estamos construyendo realmente

No es un banco de imágenes ni un generador de dibujos. Es un **compilador de problemas**:

```
programa de reglas (símbolo)  --compila-->  escena estructurada  --renderiza-->  SVG
                              <--descompila--  (solver: escena -> programas consistentes)
```

La propiedad que da valor al sistema no es "genera dibujos bonitos", es:

> Para cada ejercicio existe una **prueba** de que la respuesta marcada es correcta y de que
> ninguna otra opción lo es, y esa prueba es reproducible a partir de una `seed`.

Todo lo demás (UI, ML, adaptatividad) es periférico. Si el núcleo lógico no es sólido, el resto
es decoración sobre arena.

## 0.2 El problema difícil: la unicidad no es absoluta

Éste es **el riesgo conceptual central** del proyecto, y conviene enfrentarlo antes de escribir
una línea de código.

Dada cualquier secuencia finita de figuras, existen **infinitas** reglas que la explican y que
predicen continuaciones distintas. Es el viejo problema de la inducción (Goodman): "1, 2, 3, ?"
admite 4 (sucesor), 5 (Fibonacci), 1 (módulo 3)... Por tanto **"esta pregunta tiene una única
respuesta correcta" es, en términos absolutos, falso**. Cualquier test de razonamiento abstracto
del mundo, EPSO incluido, hace trampa en este punto sin declararlo.

La solución no es ignorarlo, sino **hacerlo explícito y controlado**:

> **Definición operativa de unicidad.**
> Se fija un espacio de hipótesis `H` (los programas de reglas expresables en nuestro DSL) y un
> presupuesto de complejidad `L_max`. Un ejercicio es *único* si, entre todas las hipótesis
> `h ∈ H` con `L(h) ≤ L(h*) + ε` que son **consistentes con todas las celdas dadas**, todas
> predicen **la misma opción** de entre las ofrecidas.

Consecuencias de esta definición, que recorren todo el diseño:

1. **El validador y el generador comparten la misma librería de reglas.** El validador enumera
   `H` acotado; si el generador puede expresar algo que el validador no sabe buscar, la unicidad
   no está demostrada, sólo asumida.
2. **La dificultad se mide sobre la explicación más simple, no sobre la que usó el generador.**
   Si el generador compuso 3 reglas pero existe una hipótesis de 1 regla que explica lo mismo y
   predice la misma respuesta, el ejercicio es *fácil*, por complejo que sea su ADN. Es el
   principio **MDL (Minimum Description Length)** aplicado a la dificultad.
3. **Cuando `H` crece, ejercicios antes válidos pueden dejar de serlo.** Por eso cada ejercicio
   almacena `engine_version` y debe poder revalidarse en lote.

Esto no es pedantería: es la diferencia entre un motor que *afirma* ser correcto y uno que lo
*demuestra* dentro de un marco declarado.

## 0.3 Segundo problema difícil: estructura no es lo mismo que píxeles

Dos escenas estructuralmente distintas pueden renderizarse **idénticas**, y dos idénticas pueden
verse distintas:

- Un cuadrado rotado 90° es el mismo cuadrado; un círculo rotado cualquier ángulo es el mismo
  círculo. Si un distractor es "gira 90°" y el objeto es un círculo, el distractor **es** la
  respuesta correcta: doble solución, ejercicio corrupto.
- Dos elementos superpuestos pueden ocultar un tercero: la escena tiene 3 elementos, el usuario
  ve 2. La regla de conteo se vuelve indemostrable.
- Un `fill: none` sobre fondo blanco y un elemento ausente pueden ser indistinguibles.

**Mitigación en tres capas** (ninguna basta sola):

| Capa | Mecanismo | Coste |
|---|---|---|
| Simbólica | Normalización por grupo de simetría del glifo (`rot mod 360/orden`) | O(n), siempre activa |
| Geométrica | Detección de solape y de "tinta oculta" sobre cajas/polígonos | O(n²), en validación |
| Perceptual | Rasterizado de las opciones a bitmap y comparación (IoU + Hamming) | Caro, sólo en la puerta final |

La capa perceptual es la red de seguridad: **si dos opciones renderizan a bitmaps casi iguales,
el ejercicio se rechaza aunque la lógica sea impecable.**

## 0.4 Principios rectores (no negociables)

### P1 · Todo atributo vive en un retículo discreto y ordenado

Nada de `size: 0.37`. `size` es un **índice entero** en
`SIZE_LATTICE = [0.15, 0.25, 0.40, 0.55, 0.70, 0.85]`. `rot` es un entero `0..23` (pasos de 15°).
`fill` es un índice en una escala ordenada `[none, light, mid, dark, solid]`.

Por qué esto lo cambia todo:

- "progresión +1" pasa a ser una operación **exacta** sobre enteros: sin deriva de coma flotante.
- La igualdad entre escenas es exacta y hasheable: canonicalización trivial.
- El espacio de hipótesis es **finito y enumerable**: la unicidad es *decidible*, no estimada.
- La reproducibilidad entre plataformas queda garantizada (no dependemos del IEEE-754 del host).
- Los floats aparecen **una sola vez**, en el renderer, y nunca vuelven al motor.

### P2 · Determinismo total en el núcleo

Cero `Math.random()`, cero `Date.now()`, cero iteración sobre claves sin orden estable, cero
dependencia del locale. Toda la aleatoriedad entra por un PRNG explícito derivado de la `seed`,
que se pasa como argumento. Hay un test que lo verifica.

### P3 · El solver no puede hacer trampa

La representación interna tiene identificadores estables por elemento (el generador sabe qué
objeto es cuál). **El validador tiene prohibido usarlos**: un humano no ve identificadores. El
validador debe reconstruir la correspondencia entre elementos de celdas contiguas resolviendo un
problema de asignación de coste mínimo, igual que hace el ojo. Si la correspondencia es ambigua,
el ejercicio es ambiguo.

### P4 · El ADN, no el píxel, es la fuente de verdad

Se almacena `(seed, engine_version, config, programa de reglas)`. Todo lo demás (celdas,
opciones, SVG) es **caché derivada** y verificable por hash. Si la caché no reproduce, la caché
es la que está mal.

### P5 · La IA entra donde reduce incertidumbre, nunca donde sustituye una prueba

La corrección es simbólica siempre. El ML entra sólo en magnitudes intrínsecamente estadísticas:
cuánto cuesta un ítem a un humano, qué distractor atrae, qué combinación merece explorarse.

## 0.5 Determinista frente a aprendido: la frontera

| Componente | Naturaleza | Tecnología | Por qué |
|---|---|---|---|
| Modelo de figura, retículos | Determinista | Estructuras de datos puras | Base de todo lo demás |
| Aplicación de reglas | Determinista | Funciones totales puras | Demostrable y testeable por propiedades |
| Solver / unicidad | Determinista | Enumeración acotada + poda | **Jamás** ML: un falso negativo publica un ítem corrupto |
| Distractores | Determinista | Mutación simbólica del programa | La etiqueta de error debe ser exacta, para explicar y para ML posterior |
| Anti-pistas superficiales | Determinista | Estadística descriptiva sobre las opciones | Decidible y barato |
| Similitud entre opciones | Determinista | Distancia estructural + IoU sobre raster | Reproducible; una red neuronal no aporta aquí |
| Dificultad *a priori* | Aprendido (supervisado) | Regresión / GBM sobre features del ADN | Sólo tiene sentido calibrado contra humanos |
| Dificultad *a posteriori* | Aprendido | Elo online, luego IRT 2PL en lote | Estándar psicométrico con décadas de validación |
| Elección de distractor | Aprendido | Logit multinomial / GBM | Predicción de conducta: irreduciblemente estadística |
| Búsqueda de ítems buenos | Optimización | **Algoritmo evolutivo tipo MAP-Elites** | El genotipo ya es discreto: un GA encaja de forma natural |
| Selección adaptativa | Aprendido | Máxima información de Fisher (IRT) o bandit | RL es innecesario aquí; ver doc 10 |
| Explicaciones en lenguaje natural | Híbrido | Plantillas, con pulido opcional por LLM | El LLM **nunca** es fuente de verdad: sólo redacta lo ya probado |

## 0.6 Riesgos técnicos principales

| # | Riesgo | Impacto | Probabilidad | Mitigación |
|---|---|---|---|---|
| R1 | Unicidad sólo aparente (hipótesis fuera de `H`) | **Crítico** | Alta | `H` explícito + MDL + revisión humana muestral + revalidación al ampliar `H` |
| R2 | Explosión combinatoria del solver | Alto | Alta | Descomposición por canales independientes (suma, no producto) + memoización + presupuesto de nodos con corte duro |
| R3 | Doble solución por simetría del glifo | **Crítico** | Media-alta | Normalización por grupo de simetría + puerta perceptual raster |
| R4 | Opciones visualmente indistinguibles | Alto | Media | Distancia mínima estructural **y** perceptual entre todo par de opciones |
| R5 | Pista superficial: la clave destaca por un rasgo trivial | Alto | **Muy alta** (el fallo más común) | Test de singleton por canal sobre el conjunto de opciones (doc 08) |
| R6 | Colisiones o solape no intencionado al renderizar | Medio | Alta | Layout por slots declarados + chequeo de solape y tinta oculta |
| R7 | Deriva del determinismo (floats, orden de claves, versiones) | Alto | Media | P1 (enteros) + serialización canónica + test de reproducción por seed en CI |
| R8 | Calibración sesgada de la dificultad | Medio | Alta | Modelar la habilidad del usuario (IRT/Elo), no el `% aciertos` bruto |
| R9 | Sobreexposición: el usuario memoriza ítems | Medio | Media | Firma del ADN a nivel de *familia de reglas* + control de reexposición |
| R10 | Ítems correctos pero artificiales o feos | Medio | Alta | Revisión humana desde el día 1 y presupuesto de complejidad visual |

Los riesgos R1, R3 y R5 son los que separan un motor serio de una demo.

## 0.7 Formato objetivo (validado contra el material EPSO de `res/`)

- Serie de **5 casillas visibles** más la incógnita; **5 opciones (A–E)**; 1 minuto por ítem.
- Paleta cerrada: **negro, gris, blanco** (más trama opcional). Sin color cromático.
- Habitualmente **2–3 lógicas independientes** coexistiendo en el mismo ítem.
- Cada lógica correctamente identificada debe **eliminar al menos una opción**.
- Una lógica sólo vale si explica **las 5 casillas y la solución**, no sólo el último paso.

Estas cuatro últimas líneas son requisitos formales del generador, no descripciones informales.
Se comprueban en `packages/engine/src/quality/` y tienen tests dedicados.
