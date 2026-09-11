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

## 5.4 De búsqueda aleatoria a búsqueda dirigida (fase 2)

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

## 5.5 Reproducibilidad: qué se guarda y cómo se verifica

Se almacena:

```
exercise_id · seed · engine_version · config(JSON canónico) · program(JSON canónico) · content_hash
```

Y se materializan (caché) `board`, `options`, `keyIndex`, `derivations`.

**Verificación continua**: un job diario toma una muestra aleatoria de ejercicios publicados,
llama a `generate(seed, config)` y compara `content_hash`. Cualquier discrepancia dispara alerta:
o bien el motor ha perdido el determinismo, o bien un cambio de versión no se declaró. Es barato
y detecta la clase de fallo más insidiosa del sistema.

**Serialización canónica**: claves ordenadas alfabéticamente, sin espacios, enteros sin signo
redundante, sin `undefined`. Implementada en `core/canonical.ts` y usada tanto para hashear como
para persistir, de modo que `JSON.stringify` nativo nunca toca el ADN.
