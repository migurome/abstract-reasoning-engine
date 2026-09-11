# 04 · Familias de ejercicios

## 4.1 La abstracción: una familia es un tablero y un conjunto de transiciones

Una familia **no** define reglas ni figuras. Define únicamente:

1. la **geometría del tablero** (cuántas celdas, cómo se disponen, cuál es la incógnita);
2. los **ejes** disponibles y qué pares de celdas debe explicar cada eje;
3. las **restricciones** sobre qué operadores admite.

Esto es lo que permite añadir familias sin tocar el núcleo: el generador, el solver, el generador
de distractores y el evaluador de calidad trabajan sobre `Transition[]`, no sobre "series" ni
"matrices".

```ts
export interface Family {
  readonly id: FamilyId;
  readonly board: BoardSpec;              // celdas y posición de la incógnita
  readonly axes: readonly Axis[];
  readonly allowedArity: readonly ('unary' | 'binary' | 'matricial')[];
  readonly optionCount: number;           // 5 por defecto (formato EPSO)

  /** Pares (origen → destino) que TODA regla del eje debe explicar. */
  transitions(axis: Axis): readonly Transition[];

  /** Construye el tablero completo aplicando el programa. */
  build(program: RuleProgram, ctx: Ctx): Result<Board>;

  /** Texto del enunciado. */
  prompt(): string;
}
```

La propiedad clave: `transitions()` devuelve **todas** las transiciones, no sólo la que lleva a la
incógnita. Es la formalización de la advertencia del manual EPSO: *"si la lógica que has
descubierto no explica los 5 dibujos + solución, es que no vale"*.

## 4.2 Las 5 familias

### F1 · `series` — Serie lineal (familia insignia, formato EPSO)

```
[ C1 ][ C2 ][ C3 ][ C4 ][ C5 ][ ?? ]        opciones: A B C D E
```

- **Celdas visibles**: 5 (configurable 3–6). **Incógnita**: la última.
- **Eje**: `seq`. **Transiciones**: `(C1→C2), (C2→C3), (C3→C4), (C4→C5), (C5→?)` — **5 transiciones**.
- **Aridad**: unaria.
- **Nota de diseño**: con 5 transiciones la restricción es fuerte, y eso es bueno. Una hipótesis
  espuria tiene que acertar cinco veces seguidas para sobrevivir, lo que reduce drásticamente la
  ambigüedad frente a una matriz 2×2 (una sola transición por eje).
- **Reglas típicas**: `ROT_*`, `ORBIT_*`, `GRID_SHIFT`, `CYCLE_TONE3`, `SIZE_PROG`, `COUNT_*`.
- **Dificultad natural**: 3–9 según el número de lógicas simultáneas (2 lógicas ≈ 4/10,
  3 lógicas con una acelerada ≈ 8/10).

### F2 · `missing_middle` — Serie con hueco interior

```
[ C1 ][ C2 ][ ?? ][ C4 ][ C5 ]
```

- Idéntica a F1 salvo que la incógnita es **interior**.
- **Por qué merece ser una familia propia**: elimina la estrategia de extrapolación ciega. El
  candidato debe verificar la regla **hacia atrás y hacia adelante** simultáneamente. Sube la
  dificultad sin subir la complejidad del programa, que es exactamente lo que se quiere para
  generar ítems difíciles pero limpios.
- **Consecuencia técnica**: los operadores deben ser **invertibles** o al menos verificables
  bidireccionalmente. `PROGRESSION` con `clamp` no es invertible en los bordes; el generador debe
  excluir esos casos. Esta familia es, por tanto, el mejor test de corrección del motor.

### F3 · `grid` — Matriz r×c (cubre 2×2 y 3×3)

```
2×2:  [A][B]        3×3:  [A][B][C]
      [C][?]              [D][E][F]
                          [G][H][?]
```

- **Ejes**: `row`, `col`, y opcionalmente `diag`.
- **Transiciones**: para 3×3, eje `row` = `{A→B, B→C, D→E, E→F, G→H, H→?}`.
- **Aridad**: unaria, binaria (`A ⊕ B = C`) y matricial (`DISTRIBUTE`).
- **2×2 tiene sólo 2 transiciones por eje**: es intrínsecamente propensa a la ambigüedad, así que
  el umbral de unicidad debe ser **más estricto** aquí, y el presupuesto de hipótesis alternativas
  se amplía. No es una familia "fácil": es una familia *frágil*.
- **3×3** es el terreno natural de `SET_OP` y `DISTRIBUTE`.

### F4 · `analogy` — A : B :: C : ?

```
[ A ] → [ B ]        [ C ] → [ ? ]
```

- **Transiciones**: `{A→B, C→?}`. Sólo **una** transición observable.
- Es la familia con **menos evidencia** y, por tanto, la de mayor riesgo de ambigüedad. Mitigación
  obligatoria: `A` y `C` deben diferir lo bastante como para que la transformación `A→B` sólo
  admita una lectura. Se impone una comprobación adicional: si `A→B` admite ≥2 hipótesis de coste
  similar que difieren al aplicarse a `C`, se rechaza.
- Compensación: es excelente para aislar **una** regla con nitidez, ideal para ítems de
  diagnóstico ("¿domina el usuario la rotación?").

### F5 · `odd_one_out` — El intruso

```
[ 1 ][ 2 ][ 3 ][ 4 ][ 5 ]   → ¿cuál no encaja?
```

- **Mecánica invertida**: no hay incógnita; la respuesta *es* una de las celdas mostradas.
- 4 celdas satisfacen un predicado `P` (invariante estructural: mismo nº de lados, simetría
  bilateral, tono constante...); una lo viola.
- **Riesgo específico y severo**: es trivialmente fácil que *varias* celdas sean "la rara" por
  criterios distintos. La validación debe comprobar que **ningún otro predicado del espacio `H_pred`
  señala a otra celda**. Es una condición más dura que la de las demás familias.
- Se implementa en fase 2 precisamente por eso.

## 4.3 Cuadro resumen

| Familia | Celdas | Transiciones | Evidencia | Riesgo ambigüedad | Fase |
|---|---|---|---|---|---|
| `series` | 5+1 | 5 | Alta | Bajo | **MVP** |
| `grid 2×2` | 3+1 | 2 por eje | Baja | **Alto** | **MVP** |
| `grid 3×3` | 8+1 | 6 por eje | Alta | Bajo-medio | **MVP** |
| `analogy` | 3+1 | 1 | **Muy baja** | **Muy alto** | **MVP** |
| `missing_middle` | 4+1 | 4 (bidireccional) | Alta | Bajo | Fase 2 |
| `odd_one_out` | 5 | n/a (predicado) | n/a | **Muy alto** | Fase 2 |

La columna "evidencia" es el mejor predictor de problemas: **a menos transiciones observables,
más estricta debe ser la puerta de unicidad**. El sistema ajusta automáticamente el presupuesto
de búsqueda de hipótesis alternativas en función de ella.

## 4.4 Cómo se añade una familia nueva

1. Crear `families/defs/miFamilia.ts` implementando `Family`.
2. Registrarla en `families/registry.ts`.
3. Añadir un caso en el renderer de tablero (disposición visual).
4. Añadir su fila a la tabla de presupuestos de validación.

**No se toca** el generador, ni el solver, ni los distractores, ni la calidad, ni la base de
datos. Eso es el criterio de éxito del diseño de esta capa.
