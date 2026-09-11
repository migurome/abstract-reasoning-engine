# 12 · MVP y hoja de ruta

## 12.1 Criterio de alcance del MVP

El MVP debe demostrar **la tesis del proyecto**, no su superficie. La tesis es:

> Podemos generar ejercicios ilimitados, saber con certeza la respuesta, demostrar que es única y
> explicar por qué cada distractor es falso.

Por tanto el MVP incluye el validador completo (que es lo difícil) y prescinde de todo lo
accesorio: cuentas de usuario, adaptatividad, ML, familias exóticas.

## 12.2 Fases

### Fase 0 · Cimientos (`packages/engine/src/core`)

- PRNG determinista y divisible (`xoshiro128**` + `SplitMix64`).
- Retículos de atributos con `clamp` / `wrap` / `fail`.
- Modelo `Scene` / `Item` / `Glyph` / `Attrs`, inmutable.
- Serialización canónica y hash FNV-1a.
- `canonicalKey` con normalización por grupo de simetría.
- Correspondencia entre escenas por coste mínimo (sin usar ids).
- **Entregable verificable**: I1–I10 y I19–I21 en verde.

### Fase 1 · Reglas y familia `series`

- Interfaz `RuleOperator` y registro extensible.
- Operadores: `CONST`, `ALTERNATE`, `CYCLE`, `PROGRESSION`, `ACCEL_PROG`, `ROTATE`, `SLOT_SHIFT`,
  `REFLECT`, `COUNT_DELTA` → cubren las 25 primeras reglas del catálogo.
- Familia `series` (5 + incógnita, 5 opciones).
- `apply`, `holds`, `infer`, `perturb`, `cost`, `describe` para cada operador.
- **Entregable**: I11–I18 en verde; se genera una serie válida con solución conocida.

### Fase 2 · Generador, solver y distractores

- Muestreo de programas con la invariante de independencia de canales.
- CSP de escena semilla.
- Solver con descomposición por canales, `infer` dirigido por datos y poda MDL.
- Las cinco puertas G1–G5.
- Mutaciones M1–M11 y selección con restricciones (cobertura + anti-singleton).
- **Entregable**: gauntlet de 20 000 ítems sin violaciones (I22–I30).

### Fase 3 · Renderizado

- `scene → SVG` determinista, paleta negro/gris/blanco, tramas.
- Layouts `free`, `grid`, `ring`, `row`, `stack`.
- Rasterizado para la puerta perceptual G4.
- **Entregable**: I31–I35 y golden tests.

### Fase 4 · Aplicación web

- `/practice`: resolver, cronómetro, explicación tras responder.
- `/admin`: cola de revisión con ADN, derivación, puntuaciones y etiquetado.
- `/studio`: laboratorio — fijar seed y config, ver el ítem y su validación al detalle.
- API: `POST /api/generate`, `POST /api/attempts`, `GET /api/exercises/:id`.
- **Entregable**: se puede resolver un test de 20 ítems y revisarlos.

### Fase 5 · Persistencia y aprendizaje básico

- Prisma + Postgres con el esquema del doc 09.
- Registro de intentos con contexto completo.
- Elo online para usuario e ítem.
- `item_stats` y alarma por `r_pbis`.
- **Entregable**: la dificultad de un ítem se mueve con los datos reales.

### Fase 6+ · Evolución

| Fase | Contenido |
|---|---|
| 6 | Familias `grid` (2×2, 3×3) y `analogy`; operadores `SET_OP`, `DISTRIBUTE`, `COMBINE` |
| 7 | MAP-Elites sustituyendo al muestreo con rechazo; archivo de ítems por descriptores |
| 8 | IRT 2PL en lote (Python); selección adaptativa por información de Fisher |
| 9 | GBM de arranque en frío; logit de elección de distractor; diagnóstico por tipo de error |
| 10 | `missing_middle`, `odd_one_out`, `MARKER_OP`; ítems de dificultad extrema |

## 12.3 Alcance exacto del MVP (checklist del enunciado)

| Requisito | Estado en el MVP |
|---|---|
| Representación de figuras | Completa, con retículos y layouts |
| ≥ 10 reglas | **25** de las 30 del catálogo |
| ≥ 3 familias | `series`, `grid 2×2`, `grid 3×3`, `analogy` → **4** |
| Generación procedural | Sí, reproducible por seed |
| Solucionador | Sí, con las cinco puertas |
| Distractores | Sí, 11 tipos de mutación etiquetados |
| Validación automática | Sí, incluida unicidad de hipótesis |
| Renderizado SVG | Sí, exportable |
| Interfaz para resolver | Sí |
| Interfaz de administración | Sí |
| Almacenamiento de resultados | Sí, con contexto para reanálisis |
| Modelos neuronales | **Ninguno**, por diseño |

## 12.4 Qué queda deliberadamente fuera del MVP

- Autenticación real (basta sesión anónima con `session_id`).
- Adaptatividad (los ítems se sirven por dificultad a priori).
- Cualquier modelo entrenado (no hay datos todavía; entrenar sería ficción).
- Familias `missing_middle` y `odd_one_out` (alto riesgo de ambigüedad; requieren el validador ya
  maduro).
- Exportación a PDF, temporizadores de examen, ranking.

## 12.5 Indicadores de éxito del MVP

Medibles, no opinables:

| Indicador | Objetivo |
|---|---|
| Tasa de aceptación del generador | 20–70 % (banda revisada; ver nota) |
| Violaciones de invariantes en 10⁶ ítems | **0** |
| Ítems marcados "ambiguo" por revisor humano | < 3 % de los publicados |
| Reproducción por seed | 100 % |
| Tiempo de generación + validación por ítem | < 50 ms |
| Cobertura de dificultad | al menos 20 ítems válidos en cada nivel 1–10 |

El primero merece atención: **una tasa de aceptación demasiado alta es tan mala señal como una
demasiado baja.** Si el 90 % de lo generado pasa la validación, es casi seguro que alguna puerta
no está haciendo su trabajo.

La banda se fijó primero en 5–30 % y se corrigió al medir. Con un muestreador ingenuo, que sortea
parámetros y confía en que cuelen, una aceptación baja es lo normal. Al construir la escena
semilla resolviendo las precondiciones y al comprobar la condición de periodo antes de montar el
tablero, la aceptación sube al 56 % **sin relajar ninguna puerta**: los rechazos que quedan son
fallos de validación reales (`UNSOLVABLE`, `RULE_FAILED`), no ruido de muestreo.

Es un matiz que importa: una banda calibrada para un generador tonto habría acabado premiando al
generador tonto. El indicador de que las puertas funcionan no es la tasa en sí, sino que el
gauntlet no encuentre violaciones de invariantes entre los ítems aceptados.

Medición actual por nivel: d=2 → 23 %, d=4 → 37 %, d=6 → 51 %, d=8 → 42 %, d=10 → 59 %.
