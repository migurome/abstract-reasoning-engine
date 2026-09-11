# 02 · Modelo de figura: escenas, retículos, slots y canonicalización

## 2.1 Diagnóstico de la propuesta inicial

La estructura sugerida en el enunciado:

```json
{ "elements": [ { "shape": "triangle", "position": {"x":0.5,"y":0.5}, "size":0.4, "rotation":90, "fill":"solid" } ] }
```

Es un buen punto de partida, pero tiene **cuatro defectos que impedirían construir el validador**:

1. **Floats.** `0.4 + 0.1 !== 0.5` en IEEE-754. Con posiciones y tamaños continuos, la igualdad
   entre escenas deja de ser fiable, el hash deja de ser estable y el espacio de hipótesis se
   vuelve infinito y no enumerable. **Es el defecto fatal.**
2. **Sin identidad de elemento.** No se puede expresar "este triángulo se ha movido", sólo "hay
   un triángulo en otro sitio". Las reglas de movimiento y las de aparición/desaparición se
   vuelven indistinguibles.
3. **Sin estructura de composición.** No hay forma de decir "un círculo dentro de un cuadrado" ni
   de agrupar elementos que deben transformarse juntos.
4. **Sin sistema de anclaje.** Las posiciones libres producen solapes accidentales y hacen
   imposible expresar "gira una posición en el sentido de las agujas del reloj" sobre una corona
   de 8 sectores, que es un patrón EPSO muy frecuente.

El modelo que sigue corrige los cuatro.

## 2.2 Retículos de atributos (`lattices.ts`)

**Todo atributo es un índice entero en una lista ordenada.** El valor real sólo existe en el
renderer.

```ts
export const SIZE      = [0.14, 0.22, 0.32, 0.44, 0.58, 0.74] as const;  // 6 pasos
export const FILL      = ['none','light','mid','dark','solid'] as const; // 5 pasos ordenados
export const STROKE    = [0, 1, 2, 3] as const;                          // 4 pasos (0 = sin borde)
export const ROT_STEP  = 15;                                             // rot: entero 0..23
export const HATCH     = ['none','h','v','d1','d2','cross'] as const;
export const TONE      = ['white','gray','black'] as const;              // paleta EPSO
```

Propiedades que esto garantiza:

- **Aritmética exacta**: `size' = size + 1` no tiene error numérico.
- **Semántica de borde explícita**: cada canal declara si al desbordar hace `clamp`, `wrap`
  (módulo) o `fail`. `rot` siempre hace `wrap` (24 pasos). `size` suele hacer `clamp`, pero una
  regla puede pedir `fail` para que el generador reintente en lugar de saturar.
  *El wrap es esencial*: el material EPSO usa constantemente desplazamientos que reentran por el
  lado opuesto.
- **Enumerabilidad**: `H` es finito, luego la unicidad es decidible.
- **Comparabilidad**: la distancia entre dos escenas es una distancia entera, no una heurística.

## 2.3 Sistemas de anclaje (`layout`)

Una celda declara **un** sistema de anclaje; las posiciones son índices dentro de él.

| Layout | Parámetros | Slots | Uso típico EPSO |
|---|---|---|---|
| `free` | — | coordenada en rejilla 12×12 | composiciones libres |
| `grid` | `rows`, `cols` | `r*cols + c` | matrices de bloques 4×5 con desplazamiento y wrap |
| `ring` | `n` (sectores) | `0..n-1`, horario desde arriba | coronas de 8 sectores con puntos orbitando |
| `stack` | — | capas z | solapamiento / superposición |
| `row` | `n` | `0..n-1` | secuencias horizontales de formas |

El anclaje es lo que convierte "rotar" en una operación **discreta y exacta**: girar un elemento
un sector en un `ring:8` es `slot = (slot + 1) mod 8`, no una rotación de coma flotante sobre
coordenadas cartesianas.

## 2.4 El modelo (`scene.ts`)

```ts
/** Una celda del ejercicio. */
export interface Scene {
  readonly layout: Layout;            // { kind:'ring', n:8 } etc.
  readonly items: readonly Item[];    // orden canónico, no significativo
}

export interface Item {
  readonly id: ItemId;          // identidad estable — PROHIBIDO para el solver (ver P3)
  readonly glyph: Glyph;        // qué se dibuja
  readonly slot: Slot;          // dónde, dentro del layout
  readonly attrs: Attrs;        // cómo se dibuja
  readonly parts?: readonly Item[];   // composición/anidamiento (coords relativas al padre)
}

export type Glyph =
  | { kind: 'circle' }
  | { kind: 'square' }
  | { kind: 'triangle' }
  | { kind: 'rect'; ratio: number }        // ratio: índice de retículo
  | { kind: 'polygon'; n: number }         // n = nº de lados, 3..8  ← canal numérico clave
  | { kind: 'star'; n: number; depth: number }
  | { kind: 'line'; len: number }
  | { kind: 'arrow'; len: number }
  | { kind: 'dot' }
  | { kind: 'arc'; sweep: number }
  | { kind: 'cross' }
  | { kind: 'group' };                     // contenedor de `parts`

export interface Attrs {
  readonly size: number;    // índice en SIZE
  readonly rot: number;     // 0..23 (×15°)
  readonly fill: number;    // índice en FILL
  readonly tone: number;    // índice en TONE
  readonly stroke: number;  // índice en STROKE
  readonly hatch: number;   // índice en HATCH
  readonly flip: 0 | 1;     // reflexión sobre el eje vertical propio
}
```

Notas de diseño:

- `polygon.n` es deliberadamente un **entero con significado numérico**: permite la regla
  "2→3→4→5→6 lados" que aparece literalmente en el material EPSO, y la regla cruzada
  "el número de elementos de C es igual al número de lados de la figura de A".
- `parts` permite anidamiento y da soporte a las reglas de fusión, separación y contención.
- Un `Item` es inmutable; las reglas devuelven escenas nuevas (estructuras persistentes).

### Extensibilidad

Añadir un glifo nuevo exige exactamente tres cosas, y el resto del sistema no se toca:

1. una entrada en la unión `Glyph`;
2. un caso en el renderer;
3. una entrada en `SYMMETRY_ORDER` (ver abajo).

## 2.5 Canonicalización y hash (`canonical.ts`)

Necesitamos `canonicalKey(scene): string` tal que **dos escenas que se ven igual produzcan la
misma clave**. Sin esto no se puede detectar el doble-correcto.

Algoritmo:

1. **Normalizar la rotación por el grupo de simetría del glifo.**
   `rot ← rot mod (24 / order(glyph))`

   | Glifo | Orden rotacional | Efecto |
   |---|---|---|
   | `circle`, `dot` | ∞ | `rot ← 0` |
   | `square` | 4 | `rot mod 6` (90°) |
   | `triangle` | 3 | `rot mod 8` (120°) |
   | `polygon(n)` | n | `rot mod (24/n)` |
   | `star(n)` | n | `rot mod (24/n)` |
   |  |  |  |
   | `line` | 2 | `rot mod 12` (180°) |
   | `arrow`, `arc` | 1 | sin cambio |

   Y también: si el glifo tiene simetría especular, `flip` se normaliza a 0.

   **Cuando `24/n` no es entero, este paso no puede hacer su trabajo.** Un heptágono tiene
   periodo 24/7 = 3,43 pasos: no hay forma de reducir la rotación sin perder información, así
   que se conserva entera. La consecuencia, que el código documentaba pero nadie había medido,
   es que `rot6` y `rot23` sobre un heptágono son canónicamente distintos y se diferencian en
   unos 2°: indistinguibles en pantalla. La canonicalización no puede arreglarlo; lo arregla el
   generador, que no emite reglas de `rot` sobre glifos cuyo orden no divida a 24 (doc 03.4).
2. **Anular atributos invisibles.** Si `fill = none` el `tone` es irrelevante → `tone ← 0`.
   Si `stroke = 0` y `fill = none`, el elemento es invisible → se elimina de la escena.
   (Esto captura un fallo real: dos escenas que difieren sólo en atributos no observables.)

   El interior de una figura sólo se ve si se dan **tres** condiciones a la vez, y las tres son
   simétricas: el glifo admite relleno, hay densidad de relleno, y el tono no es blanco. Faltando
   cualquiera, el interior queda del color del fondo.

   La tercera tardó más en aparecer. El renderer mezcla el tono con el blanco del fondo según la
   densidad, y **mezclar blanco con blanco es blanco a cualquier densidad**: con el tono en
   blanco, los cinco niveles de relleno se pintan idénticos, y dos opciones que sólo diferían en
   el relleno tenían claves distintas y píxeles iguales. La detectó el test I34 al comparar
   imágenes, igual que su caso hermano: **hay glifos que no admiten relleno**. `line`, `cross`, `arrow` y `arc` son trazos abiertos, y el
   renderer los emite con `fill="none"`, así que en ellos el canal `fill` —y con él `tone` y
   `hatch`, que sólo se ven sobre el relleno— no existe. Es el mismo tipo de invisibilidad que
   la de `rot` sobre un círculo, pero sobre el otro eje. Sin anularlo, dos opciones que sólo
   diferían en el relleno de un arco tenían claves distintas y píxeles idénticos: la puerta G4
   las dejaba pasar y el usuario veía dos opciones iguales. Ver `isFillable`.
3. **Ordenar los ítems** por una clave total estable `(slot, glyph, attrs)`, ignorando `id`.
4. **Serializar** con un codificador determinista de claves ordenadas y hashear (FNV-1a 64 bits).

`canonicalKey` se usa para: detectar opciones duplicadas, detectar distractor == clave, memoizar
el solver e indexar la base de datos.

## 2.6 Correspondencia entre escenas (`matching.ts`) — el módulo honesto

Para decidir si "el triángulo se ha movido" o "ha desaparecido un triángulo y aparecido otro", el
validador debe emparejar los ítems de dos celdas **sin mirar los `id`** (principio P3).

Se resuelve como **asignación de coste mínimo** (algoritmo húngaro; `n ≤ 8`, coste despreciable)
con la función de coste:

```
cost(a,b) = 8·[glyph diferente] + 3·d(slot) + 2·|Δsize| + 2·d_circ(Δrot) + 2·|Δfill|
          + 1·|Δtone| + 1·|Δstroke| + 1·[flip diferente]
COST_UNMATCHED = 12     // aparición o desaparición
```

Dos resultados importantes salen de aquí:

- **La correspondencia óptima es la interpretación del ítem.** Si el emparejamiento óptimo no es
  único (hay empate de coste con asignaciones distintas), el ítem se marca como
  **perceptualmente ambiguo** y se penaliza o se rechaza. Es una fuente real de ambigüedad que
  casi ningún generador detecta.
- La misma función de coste da la **distancia entre opciones**, que usa el evaluador de calidad.

## 2.7 Complejidad visual

Métrica determinista usada como restricción y como feature de dificultad:

```
visual_complexity = 1.0·n_items + 0.5·n_glifos_distintos + 0.5·n_tonos_distintos
                  + 0.3·n_tamaños_distintos + 0.8·n_solapes + 0.4·profundidad_anidamiento
```

Con dos umbrales duros de rechazo: `n_items ≤ 8` y `tinta_oculta ≤ 5 %` del área de cualquier
elemento (si un elemento está tapado más del 5 %, el conteo deja de ser observable).
