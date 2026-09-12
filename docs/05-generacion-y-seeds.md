# 05 · Algoritmo de generación y reproducibilidad

## 5.1 Contrato de generación

```ts
generate(seed: string, config: GenConfig): Result<Exercise, RejectReason>
```

Función **pura**. Mismo `(seed, config, ENGINE_VERSION)` → mismo `Exercise`, bit a bit, en
cualquier plataforma.

```ts
interface GenConfig {
  family: FamilyId;
  familyParams?: object;            // p.ej. { rows: 3, cols: 3 }
  targetDifficulty: number;         // 1..10
  ruleCount?: [min: number, max: number];
  allowedOperators?: OperatorId[];
  allowedGlyphs?: GlyphKind[];
  layout?: LayoutKind;
  maxItems?: number;                // complejidad visual
  optionCount?: number;             // 5
  strictness?: 'draft' | 'normal' | 'exam';
}
```

`strictness` gradúa los umbrales de la puerta de calidad: `exam` exige unicidad demostrada con el
presupuesto de búsqueda máximo; `draft` permite generar rápido para explorar en el laboratorio.

## 5.2 PRNG determinista y divisible

Un único generador global sería frágil: añadir una llamada en la fase 3 desplazaría toda la
secuencia posterior y cambiaría ejercicios ya generados. Se usan **flujos derivados por etiqueta**:

```ts
const rng = makeRng(seed);
const rngProgram   = rng.derive('program');
const rngScene     = rng.derive('scene');
const rngDistract  = rng.derive('distractors');
const rngShuffle   = rng.derive('shuffle');
```

`derive(label)` mezcla `hash(seed) ⊕ hash(label)` con **SplitMix64**, y el flujo usa
**xoshiro128\*\*** sobre enteros de 32 bits (operaciones exactas en JS, sin coma flotante).

Ventaja decisiva: **añadir lógica a una etapa no altera el resultado de las demás**. El motor
puede evolucionar sin invalidar el histórico completo.

## 5.3 Algoritmo principal

```
generate(seed, config):

  ── FASE 1 · Presupuesto de complejidad ───────────────────────────────
  L_objetivo  ← curvaDificultad(config.targetDifficulty)   // p.ej. 6/10 → L ≈ 11..14
  n_reglas    ← muestrear coherente con L_objetivo

  ── FASE 2 · Muestreo del programa ────────────────────────────────────
  repetir hasta MAX_PROGRAM_TRIES:
    bindings ← []
    canales_usados ← ∅
    para i en 1..n_reglas:
      op  ← muestrear de allowedOperators compatibles con (familia, layout)
      ch  ← muestrear canal libre (INVARIANTE de independencia)
      sel ← muestrear selector; params ← muestrear params
      si canalOcupado(ch, sel) → reintentar
      bindings += Binding(op, ch, sel, eje, params)
      canales_usados += (ch, sel)
    si L(bindings) ∉ [L_objetivo ± tolerancia] → reintentar

  ── FASE 3 · Escena semilla ───────────────────────────────────────────
  seedScene ← construir escena compatible con TODOS los bindings
      · cada binding declara sus precondiciones
        (SIDES_PROG exige polígonos con margen 3..8 para n pasos;
         ORBIT exige layout ring; SET_OP exige ≥2 slots ocupados...)
      · resolver como CSP pequeño: dominio = retículos, restricciones = precondiciones
      · si el CSP es insatisfacible → volver a FASE 2

  ── FASE 4 · Construcción del tablero ─────────────────────────────────
  board ← family.build(program)
    rechazo temprano si:
      · alguna regla falla (desbordamiento con boundary='fail')
      · dos celdas resultan idénticas (canonicalKey igual) → serie degenerada
      · solape > umbral, o tinta oculta > 5 %
      · n_items > maxItems

  ── FASE 5 · Clave ────────────────────────────────────────────────────
  key ← aplicar el programa un paso más allá de la última celda visible

  ── FASE 6 · Distractores ─────────────────────────────────────────────
  distractors ← generarDistractores(program, board, key, rngDistract)   // doc 07

  ── FASE 7 · VALIDACIÓN (puerta dura) ─────────────────────────────────
  v ← validate(board, key, distractors, program)     // doc 06
  si ¬v.ok → RECHAZO (con motivo registrado en telemetría)

  ── FASE 8 · CALIDAD ──────────────────────────────────────────────────
  q ← evaluate(exercise)                              // doc 08
  si q.quality < umbral(strictness) → RECHAZO

  ── FASE 9 · Barajado y sellado ───────────────────────────────────────
  options ← barajar([key, ...distractors], rngShuffle)   // posición de la clave uniforme
  devolver Exercise { seed, config, program, board, options, keyIndex, q, hash }
```

### Condición de periodo para programas de una sola regla

Una restricción que sólo se ve al medir: **con una única regla, su periodo debe ser mayor que el
número de casillas.** Si no, el tablero repite alguna casilla y el ejercicio se descarta por
degenerado.

Sobre seis casillas eso descarta de entrada toda una familia de reglas como regla única: una
alternancia (periodo 2) repite las casillas 1, 3 y 5; un ciclo de tres repite la 1 y la 4; un giro
de 90 grados tiene periodo 4 y también repite. Sólo sirven las progresiones monótonas y los
desplazamientos cíclicos cuyo periodo `size / mcd(size, |delta|)` supere el número de casillas.

Comprobarlo **antes** de construir el tablero, reintentando los parámetros en vez de abandonar el
programa entero, subió la aceptación en dificultad baja del 10 % al 23 %. Detectarlo sin
reintentar no sirve de nada: el rechazo sólo cambia de nombre.

### El generador está diseñado para rechazar

Un aspecto contraintuitivo pero importante: **una tasa de rechazo del 70–90 % es señal de salud**,
no de fallo. Generar es barato (microsegundos); publicar un ítem ambiguo es caro (destruye la
confianza en el producto). El bucle exterior es:

```ts
function generateBatch(baseSeed, config, n) {
  const out = [];
  for (let i = 0; out.length < n && i < n * MAX_ATTEMPT_FACTOR; i++) {
    const r = generate(`${baseSeed}:${i}`, config);
    if (r.ok) out.push(r.value); else telemetry.reject(r.reason);
  }
  return out;
}
```

**La telemetría de rechazos es un activo de primer orden**: el histograma de motivos dice
exactamente qué operador está mal parametrizado o qué familia necesita ajuste. Se guarda en
`generation_runs`.

## 5.4 De búsqueda aleatoria a búsqueda dirigida — **implementado**

El muestreo con rechazo es adecuado para el MVP, pero desaprovecha información: descarta los casi
aciertos. La evolución natural es un **algoritmo evolutivo**, y concretamente **MAP-Elites**
(quality-diversity), no un GA clásico:

- **Genotipo** = `RuleProgram`. Ya es una estructura discreta: mutación y cruce son triviales
  (cambiar un `delta`, sustituir un operador, intercambiar bindings entre dos programas).
- **Fitness** = `quality_score` del evaluador (doc 08).
- **Descriptores del archivo** = (familia × dificultad estimada × operador dominante ×
  complejidad visual).

Por qué MAP-Elites y no "el mejor individuo": **no queremos el mejor ejercicio, queremos un
archivo bien cubierto**. Un test necesita ítems buenos *en cada nivel de dificultad y de cada
tipo*. MAP-Elites optimiza exactamente eso, y además preserva la diversidad, que es precisamente
lo que colapsa con un GA de élite única. Es el encaje más limpio entre problema y algoritmo de
todo el proyecto, y la razón de fondo por la que aquí **no hace falta una red neuronal**: el
espacio de búsqueda ya es simbólico, discreto y con una función de evaluación exacta y barata.

### Lo que el diseño daba por supuesto y no era gratis

Esta sección decía que «mutación y cruce son triviales». La mutación lo es; llegar a poder mutar
no lo era. El generador entraba por la seed y salía con un ejercicio, así que **el genoma de facto
era la seed** — y una seed no tiene localidad: es la entrada de una función de hash, y cambiarle un
carácter da un ejercicio sin ninguna relación con el anterior. Mutar seeds habría sido sorteo con
otro nombre, y encima más caro que el muestreo directo, porque paga la mutación además de la
evaluación.

Hizo falta partir `generate` en dos: muestrear un programa, y construir-y-validar A PARTIR DE UN
PROGRAMA DADO. Con eso el genoma pasa a ser el `RuleProgram`, que sí tiene localidad, y la
iluminación se limita a traer programas mutados a la misma puerta de entrada que usa el muestreo.

### El resultado, medido contra lo que sustituye

A igual presupuesto de evaluaciones (600 por familia), contando **tipos distintos de ejercicio**
—la terna (dificultad, lógicas efectivas, combinación de reglas)—:

| Familia | Tipos: rechazo → iluminación | Combinación más repetida |
|---|---|---|
| `series` | 61 → **70** | 14 % → **4 %** |
| `grid 3×3` | 62 → **101** | 7 % → **2 %** |
| `setgrid` | 6 → **10** | 38 % → **30 %** |

La segunda columna es el riesgo R9 atacado en el origen: no se trata de topar cuántas veces se
publica una combinación, sino de encontrar las demás.

Dos cosas que no salieron a la primera y conviene dejar escritas, porque las dos eran errores de
MEDICIÓN y no del algoritmo:

- **Cobrar las mutaciones inaplicables.** Un `axis` en una familia de un solo eje, o un `values`
  sobre un operador sin lista, no llegan al validador: cuestan un sorteo, no una evaluación.
  Cobrárselas hacía perder a la iluminación en `series` (52 celdas frente a 61) por pagar algo que
  nunca ocurrió.

  **Y ese acierto dejó un bucle infinito esperando su ocasión.** Si una mutación inaplicable no
  gasta presupuesto, «ninguna mutación es aplicable» no termina nunca. Durmió tres fases y despertó
  con la familia del intruso: su programa no tiene `bindings` que perturbar, `mutate` devolvía
  `null` siempre y `ensureBank` se colgaba al arrancar la aplicación — sin error, sin salida y sin
  nada que leer. Se arregló por los dos lados, porque los dos hacían falta: se escribieron las
  mutaciones que faltaban Y se puso un tope de sorteos, para que el siguiente descuido del mismo
  tipo dé un archivo pequeño en vez de colgar el proceso. I64 lo fija recorriendo **todas** las
  familias del registro, no una lista escrita a mano.
- **El archivo no sólo produce inventario: también dice qué no sabe producir.** Es la otra mitad
  del argumento de la fase 10 y tardó cuatro fases en escribirse (doc 10.3, fase 14). Requiere un
  mapa con ejes ENUMERABLES —el del archivo no lo es, su eje de firma se descubre— y saber separar
  cuatro motivos distintos por los que una celda puede estar vacía. `npm run cobertura`.

- **Vaciar el archivo por calidad.** Quien consume el archivo se queda con los primeros N, y
  ordenarlos por calidad concentraba esos N en unas pocas celdas: `series` caía de 13 combinaciones
  a 7 y su banda de dificultad de 1-10 a 4-7. El archivo estaba bien; lo que estaba mal era la forma
  de vaciarlo. Se recorre en **abanico** —el mejor de cada celda, luego el segundo de cada celda—
  intercalando dificultades para que cualquier corte deje representados los dos extremos.
- **Intercalar ordenando en vez de repartiendo.** El mismo fallo, cometido después en el otro eje.
  La primera versión del abanico ordenaba cada ronda por lo extremo de su dificultad, y eso entrega
  **bloques**: todos los de nivel 1, después todos los de nivel 10, después los de nivel 2… Un corte
  a quince se los come antes de llegar al medio. Medido sobre el banco sembrado, `grid3x3` guardaba
  uno de nivel 3, seis de 9 y ocho de 10 —**nada entre 4 y 8**— mientras su archivo tenía veintitrés
  ejemplares de nivel 5 sin usar. Intercalar es repartir de uno en uno, no ordenar: ahora la ronda se
  parte en cubos por nivel y se da una vuelta tomando uno de cada. El banco pasó a cubrir de 3 a 10
  en esa familia, con dos ejercicios por nivel. Lo guarda I55.

  Esto dice algo sobre la forma del error, no sólo sobre el error: el archivo tenía la cobertura las
  dos veces. Un algoritmo de calidad-diversidad puede estar funcionando perfectamente y entregar un
  banco monótono, porque **la cobertura no sobrevive sola al recorte**; hay que ordenarla para que
  sobreviva. Por eso la prueba de que la fase sirve no puede leerse en el archivo, sólo en lo que
  llega a la base de datos.

### Profundidad del archivo

MAP-Elites clásico guarda **un** ejemplar por celda, porque su objetivo es iluminar el espacio y no
producir inventario. Aquí el archivo ES el banco, y con uno por celda las familias de espacio
pequeño se quedaban sin material: `countgrid`, con dos operadores y una banda de dos niveles, daba
cuatro ejercicios en total. Se conservan los tres mejores de cada celda, distintos por contenido.
La garantía de cobertura no cambia; el volumen deja de depender del tamaño del mapa.

## 5.5 Reproducibilidad: qué se guarda y cómo se verifica

Se almacena:

```
exercise_id · seed · engine_version · config(JSON canónico) · program(JSON canónico) · content_hash
```

Y se materializan (caché) `board`, `options`, `keyIndex`, `derivations`.

### El ADN reproducible es el programa, no la seed

Hasta la fase 10 las dos cosas coincidían: la seed reproducía el programa, y el programa el
ejercicio. Un ejercicio del archivo viene de una cadena de mutaciones que la seed no reconstruye,
así que la propiedad pasa a enunciarse sobre lo que de verdad la sostiene:

> `program` + `seed` + `engine_version` reproducen el ejercicio exactamente.

La `seed` sigue haciendo falta porque gobierna los distractores y el barajado. Ambos campos se
guardan en la base desde la fase 5, así que no hubo que cambiar el esquema — sólo dejar de decir
una cosa más fuerte de la que era cierta. La invariante I51 lo comprueba.

**Verificación continua**: un job diario toma una muestra aleatoria de ejercicios publicados,
llama a `generateFrom(program, config, seed)` y compara `content_hash`. Cualquier discrepancia dispara alerta:
o bien el motor ha perdido el determinismo, o bien un cambio de versión no se declaró. Es barato
y detecta la clase de fallo más insidiosa del sistema.

**Serialización canónica**: claves ordenadas alfabéticamente, sin espacios, enteros sin signo
redundante, sin `undefined`. Implementada en `core/canonical.ts` y usada tanto para hashear como
para persistir, de modo que `JSON.stringify` nativo nunca toca el ADN.
