# 09 · Modelo de datos

## 9.1 Criterios

1. **El ADN es la verdad; el contenido es caché.** `seed + config + program` reproduce todo; las
   celdas y opciones se materializan por rendimiento y se validan por hash.
2. **Las estimaciones nunca se sobrescriben.** `difficulty_estimates` es un histórico con método y
   fecha. Poder responder "qué creíamos en marzo" es imprescindible para auditar el aprendizaje.
3. **Las reglas viven en el código, no en la base de datos.** `rule_catalog` es un espejo para
   análisis y unión con estadísticas, no la definición ejecutable. Una regla es código con tests;
   guardarla como datos interpretables sería un motor de reglas dinámico, y eso es una fuente
   inagotable de fallos silenciosos.
4. **Todo lo que un usuario hace se registra con su contexto temporal** (habilidad en ese momento,
   versión del motor), porque sin eso los datos no son reanalizables.

## 9.2 Esquema (PostgreSQL)

### Catálogo y ejercicios

```sql
-- Espejo del registro de operadores del motor (se sincroniza en el arranque)
CREATE TABLE rule_catalog (
  rule_id        text PRIMARY KEY,          -- 'SLOT_SHIFT', 'CYCLE_TONE3'
  operator_id    text NOT NULL,
  category       text NOT NULL,
  channel        text NOT NULL,
  base_cost      real NOT NULL,
  engine_version text NOT NULL,
  spec           jsonb NOT NULL
);

CREATE TABLE exercise_family (
  family_id   text PRIMARY KEY,             -- 'series', 'grid', 'analogy'
  params      jsonb NOT NULL DEFAULT '{}',  -- { rows, cols }
  board_spec  jsonb NOT NULL
);

CREATE TABLE exercises (
  id              uuid PRIMARY KEY,
  -- ── ADN: suficiente para reproducir el ejercicio ──────────────────
  seed            text    NOT NULL,
  engine_version  text    NOT NULL,
  family_id       text    NOT NULL REFERENCES exercise_family,
  config          jsonb   NOT NULL,         -- GenConfig canónico
  program         jsonb   NOT NULL,         -- RuleProgram (bindings + seedScene)
  dna_hash        text    NOT NULL,         -- hash(seed, engine_version, config)
  -- ── caché materializada ───────────────────────────────────────────
  board           jsonb   NOT NULL,         -- celdas visibles
  key_index       smallint NOT NULL,        -- posición de la clave tras barajar
  derivation      jsonb   NOT NULL,         -- explicación estructurada
  content_hash    text    NOT NULL,         -- hash del contenido materializado
  -- ── evaluación ────────────────────────────────────────────────────
  quality_score   real    NOT NULL,
  ambiguity_score real    NOT NULL,
  difficulty_prior real   NOT NULL,         -- d_struct, 0..10
  rule_signature  text    NOT NULL,         -- firma de la COMBINACIÓN de operadores
  n_rules         smallint NOT NULL,
  -- Las cuatro magnitudes MDL. Sólo son comparables DOS A DOS, y confundirlas
  -- costó una interfaz que invitaba a comparar 7,8 con 13,8 como si midieran lo
  -- mismo: el solver cobra los ~9 canales, incluidos los constantes que forman el
  -- fondo; el generador sólo las reglas que escribió.
  mdl_min             real NOT NULL,   -- solver, TODO incluido el fondo
  mdl_intended        real NOT NULL,   -- generador, con la escena semilla
  mdl_active_min      real NOT NULL,   -- solver, SÓLO las reglas   ─┐ comparables
  mdl_intended_rules  real NOT NULL,   -- generador, SÓLO las reglas ─┘ entre sí
  visual_complexity real  NOT NULL,
  -- ── ciclo de vida ─────────────────────────────────────────────────
  status          text    NOT NULL DEFAULT 'draft',
                  -- draft | review | published | quarantined | retired
  status_reason   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  UNIQUE (seed, engine_version, family_id)
);

CREATE INDEX ON exercises USING gin (program jsonb_path_ops);
CREATE INDEX ON exercises (status, family_id, difficulty_prior);
CREATE INDEX ON exercises (rule_signature);        -- control de sobreexposición (R9)
CREATE INDEX ON exercises (content_hash);          -- detección de duplicados reales

CREATE TABLE exercise_options (
  exercise_id  uuid NOT NULL REFERENCES exercises ON DELETE CASCADE,
  idx          smallint NOT NULL,           -- 0..4  (A..E)
  scene        jsonb NOT NULL,
  canonical_key text NOT NULL,
  is_key       boolean NOT NULL,
  error_label  text,                        -- NULL en la clave; 'RULE_INVERTED', etc.
  mutation     jsonb,                       -- programa mutado que lo generó
  dist_struct  real NOT NULL,               -- distancia estructural a la clave
  dist_percept real NOT NULL,               -- distancia perceptual (raster)
  PRIMARY KEY (exercise_id, idx)
);

-- Unión N:M: permite preguntar "¿qué operadores resultan difíciles?"
CREATE TABLE exercise_rules (
  exercise_id uuid NOT NULL REFERENCES exercises ON DELETE CASCADE,
  rule_id     text NOT NULL,
  binding_idx smallint NOT NULL,
  axis        text NOT NULL,
  channel     text NOT NULL,
  selector    jsonb NOT NULL,
  params      jsonb NOT NULL,
  eliminates  smallint[] NOT NULL,          -- qué opciones elimina (matriz E, doc 06)
  PRIMARY KEY (exercise_id, binding_idx)
);
CREATE INDEX ON exercise_rules (rule_id);
```

### Usuarios e intentos

```sql
CREATE TABLE users (
  id          uuid PRIMARY KEY,
  email       citext UNIQUE,
  role        text NOT NULL DEFAULT 'user',   -- user | reviewer | admin
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Habilidad por dominio: global y por familia (son habilidades distintas)
CREATE TABLE user_ability (
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  scope      text NOT NULL,                  -- 'global' | 'family:series' | 'op:SLOT_SHIFT'
  theta      real NOT NULL DEFAULT 1200,     -- escala Elo
  rd         real NOT NULL DEFAULT 350,      -- desviación (incertidumbre)
  n_attempts integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope)
);

CREATE TABLE attempts (
  id              bigserial PRIMARY KEY,
  user_id         uuid REFERENCES users,     -- NULL si es anónimo
  session_id      uuid NOT NULL,
  exercise_id     uuid NOT NULL REFERENCES exercises,
  -- respuesta
  chosen_idx      smallint,                  -- NULL = abandono
  is_correct      boolean,
  latency_ms      integer,
  n_changes       smallint NOT NULL DEFAULT 0, -- veces que cambió de opción antes de enviar
  abandoned       boolean NOT NULL DEFAULT false,
  hint_used       boolean NOT NULL DEFAULT false,
  -- contexto en el momento (imprescindible para reanalizar)
  theta_at        real,
  difficulty_at   real,
  position_in_set smallint,                  -- para modelar fatiga
  engine_version  text NOT NULL,
  client          jsonb,                     -- viewport, dispositivo (sesgo de tamaño de pantalla)
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON attempts (exercise_id, created_at);
CREATE INDEX ON attempts (user_id, created_at);
```

`n_changes` y `position_in_set` no son adorno: la duda medida (cambios de opción) es un predictor
de dificultad más fino que el acierto binario, y la posición en la serie permite separar
dificultad real de fatiga.

### Evaluación, revisión y telemetría

```sql
-- Histórico: NUNCA se actualiza una fila, se inserta una nueva
CREATE TABLE difficulty_estimates (
  id           bigserial PRIMARY KEY,
  exercise_id  uuid NOT NULL REFERENCES exercises,
  method       text NOT NULL,       -- 'structural' | 'elo' | 'irt_2pl' | 'gbm_coldstart'
  model_version text,
  b            real NOT NULL,       -- dificultad
  a            real,                -- discriminación (IRT)
  c            real,                -- adivinación (IRT)
  se           real,
  n_obs        integer,
  computed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON difficulty_estimates (exercise_id, computed_at DESC);

-- Vista materializada: estadísticos clásicos de ítem
CREATE MATERIALIZED VIEW item_stats AS
SELECT exercise_id,
       count(*)                            AS n,
       avg(is_correct::int)                AS p_correct,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS median_ms,
       avg(abandoned::int)                 AS abandon_rate,
       corr(is_correct::int, theta_at)     AS r_pbis   -- proxy de discriminación
FROM attempts WHERE chosen_idx IS NOT NULL
GROUP BY exercise_id;

CREATE TABLE reviews (
  id          bigserial PRIMARY KEY,
  exercise_id uuid NOT NULL REFERENCES exercises,
  reviewer_id uuid NOT NULL REFERENCES users,
  verdict     text NOT NULL,        -- valid | invalid | ambiguous | too_easy | too_hard
                                    -- | bad_distractor | logic_error | visual_defect
  tags        text[] NOT NULL DEFAULT '{}',
  notes       text,
  edited_program jsonb,             -- edición manual del ADN
  time_spent_ms integer,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE generation_runs (
  id            uuid PRIMARY KEY,
  base_seed     text NOT NULL,
  config        jsonb NOT NULL,
  engine_version text NOT NULL,
  n_attempted   integer NOT NULL,
  n_accepted    integer NOT NULL,
  reject_reasons jsonb NOT NULL,    -- { "AMBIGUOUS": 412, "SINGLETON_KEY": 88, ... }
  duration_ms   integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
```

`generation_runs.reject_reasons` es el instrumento de diagnóstico más útil del sistema: dice
exactamente qué operador está mal parametrizado o qué familia necesita ajuste, sin tener que
inspeccionar ítems uno a uno.

## 9.9 Parámetros IRT: por qué en su propia tabla

```sql
CREATE TABLE item_irt (
  exercise_id  TEXT PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
  a REAL NOT NULL, b REAL NOT NULL, c REAL NOT NULL,
  se_a REAL, se_b REAL,
  n_responses INTEGER NOT NULL,
  r_pbis REAL,
  run_id INTEGER,
  fitted_at TEXT NOT NULL
);
CREATE TABLE calibration_runs (...);
```

La tentación era añadir `irt_a` e `irt_b` junto a `elo` en `exercises`. Se descarta por
**procedencia**: el Elo se mueve en cada intento y estos parámetros sólo cuando se recalibra, así
que en la misma fila serían dos números indistinguibles con historias distintas, y a la tercera
consulta nadie sabría de cuál venía qué. Separados, una calibración entera se puede borrar sin
tocar los ítems, y `calibration_runs` cumple el mismo papel que `generation_runs`: una calibración
que empeore las cosas hay que poder diagnosticarla y deshacerla.

`b` se guarda en **logits** y `elo` en puntos Elo, aunque sean la misma escala salvo un factor
`400/ln(10)`. Guardar cada una en su unidad natural evita convertir en cada consulta; lo que no se
puede hacer nunca es mezclarlas, porque el resultado sale plausible y silenciosamente equivocado.
La conversión vive en un solo sitio, con nombre (`ELO_PER_LOGIT`), y P01 la comprueba contra las
dos fórmulas de probabilidad.

## 9.10 Características guardadas, y por qué no se recalculan

`exercises.features` guarda el vector del ADN calculado **una sola vez, al guardar el ítem**. La
alternativa obvia —recalcularlo al entrenar, a partir del programa que ya está en la fila— abre dos
caminos para lo mismo, y ése es el fallo silencioso más común de un sistema con modelo: las
variables del entrenamiento y las de la predicción se calculan por rutas distintas, nada falla,
y el modelo simplemente acierta menos.

La precedencia de dificultad queda repartida en tres sitios, y a propósito:

| Origen | Dónde | Qué aporta |
|---|---|---|
| Medido | `item_irt` | `a` y `b` de respuestas reales |
| Predicho | `item_coldstart` | `b` del ADN; `a` se deja en 1 |
| Estructural | `exercises.elo` | la fórmula del doc 08.3, corregida por Elo |

Juntarlas en columnas de la misma fila haría imposible saber, ante un número, de cuál de los tres
vino. Separadas, la precedencia se lee en cuatro líneas de `toCandidate`. El arranque en frío no
predice discriminación, así que la pendiente se queda en 1: inventarla sería peor que no tenerla,
porque la información de Fisher es proporcional a `a²` y una pendiente falsa movería el orden de
entrega sin nada que lo sostenga.

## 9.3 Sobre la entidad `Figure`

El enunciado proponía una tabla `Figure`. **Se descarta deliberadamente.** Las escenas son
estructuras anidadas, inmutables y sin identidad propia fuera de su ejercicio: normalizarlas en
tablas produciría *joins* costosos sin ninguna consulta que los justifique. Viven como `jsonb`
dentro de `exercises.board` y `exercise_options.scene`.

Lo que sí necesita identidad es el **`canonical_key`**, que está indexado y permite todas las
consultas interesantes ("¿hay dos ejercicios con la misma clave?", "¿se repite esta escena?").

Igualmente, `Solution` no es una entidad: la solución es `key_index` más `derivation`, ambos
atributos del ejercicio. Crear una tabla para una relación 1:1 obligatoria sólo añade ceremonia.


## 9.8 Por qué el hash de contenido tiene 64 bits, y por qué es UNIQUE

El doc declaraba desde el principio que el banco es «caché verificable por
`content_hash`». Durante mucho tiempo eso fue una frase: el hash se escribía, se
indexaba y **no se consultaba nunca**, y además era de 32 bits.

Los 32 bits no daban. Por la paradoja del cumpleaños, con 2³² valores se esperan
colisiones alrededor de los **77.000 ítems**, y el sistema promete generación
prácticamente ilimitada. Peor aún: una vez que el hash se usa para deduplicar, cada
colisión descarta en silencio un ejercicio legítimo. Con 64 bits el mismo cálculo
sitúa las colisiones cerca de los 4.000 millones, holgura suficiente para la vida
del sistema. Comprobado sobre 200.000 claves sin una sola colisión (invariante I46).

Hay dos funciones de hash a propósito y **no deben unificarse**:

| Función | Para qué | Ancho | ¿Se puede cambiar? |
|---|---|---|---|
| `hashString` (`core/rng.ts`) | sembrar el PRNG | 32 bits | **No.** Cambiarla altera el flujo de toda seed existente: cada ejercicio del banco pasaría a ser otro |
| `hash64` (`core/hash.ts`) | identificar contenido | 64 bits | Sí, es sólo una etiqueta |

Con el hash ya fiable, el índice pasa a ser `UNIQUE`. Dos seeds distintas **pueden**
producir el mismo ejercicio, y servirlo dos veces al mismo usuario es un defecto;
con `INSERT OR IGNORE` el segundo se descarta solo y de forma atómica. El índice
deja así de ser decoración y empieza a hacer el trabajo que el documento le
atribuía.
