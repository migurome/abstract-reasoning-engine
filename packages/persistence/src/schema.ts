/**
 * Esquema de persistencia (doc 09).
 *
 * Va como cadena en un módulo TS y no como fichero .sql leído por ruta: un
 * empaquetador (Next) mueve el código pero no los ficheros sueltos, e
 * `import.meta.url` dejaría de apuntar donde está el .sql. El DDL equivalente de
 * PostgreSQL, que es el objetivo de producción, está en `docs/09-modelo-de-datos.md`.
 *
 * Correspondencia SQLite -> PostgreSQL:
 *   TEXT con JSON  ->  jsonb (+ índices GIN)
 *   TEXT ISO-8601  ->  timestamptz
 *   INTEGER 0/1    ->  boolean
 *   AUTOINCREMENT  ->  bigserial
 * La capa de repositorios aísla estas diferencias: ningún consumidor ve SQL.
 */

export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- El ADN (seed + engine_version + config) basta para reproducir el ejercicio
-- entero. Todo lo demás es caché verificable por content_hash (principio P4).
CREATE TABLE IF NOT EXISTS exercises (
  id                TEXT PRIMARY KEY,
  seed              TEXT NOT NULL,
  engine_version    TEXT NOT NULL,
  family_id         TEXT NOT NULL,
  config            TEXT NOT NULL,
  program           TEXT NOT NULL,
  board             TEXT NOT NULL,
  visual_rows       TEXT NOT NULL,
  unknown_index     INTEGER NOT NULL,
  prompt            TEXT NOT NULL,
  options           TEXT NOT NULL,
  key_index         INTEGER NOT NULL,
  derivation        TEXT NOT NULL,
  content_hash      TEXT NOT NULL,
  quality_score     REAL NOT NULL,
  ambiguity_score   REAL NOT NULL,
  difficulty_prior  REAL NOT NULL,
  rule_signature    TEXT NOT NULL,
  n_rules           INTEGER NOT NULL,
  mdl_min           REAL NOT NULL,
  mdl_intended      REAL NOT NULL,
  mdl_intended_rules REAL NOT NULL DEFAULT 0,
  mdl_active_min    REAL NOT NULL DEFAULT 0,
  visual_complexity REAL NOT NULL,
  -- Vector de características del ADN, calculado UNA VEZ al guardar el ítem.
  --
  -- Se almacena en vez de recalcularse al entrenar porque el fallo silencioso
  -- más común de un sistema con modelo es que las variables del entrenamiento y
  -- las de la predicción se calculen por caminos distintos: el modelo sigue
  -- dando números razonables y acierta menos, sin que nada falle. Guardándolas
  -- sólo hay un camino.
  features          TEXT,
  elo               REAL NOT NULL DEFAULT 1200,
  elo_n             INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'published',
  status_reason     TEXT,
  created_at        TEXT NOT NULL,
  UNIQUE (seed, engine_version, family_id)
);

CREATE INDEX IF NOT EXISTS ix_ex_status ON exercises (status, family_id, difficulty_prior);
CREATE INDEX IF NOT EXISTS ix_ex_sig    ON exercises (rule_signature);
-- UNIQUE y no un índice cualquiera: dos seeds distintas PUEDEN producir el mismo
-- ejercicio, y servirlo dos veces al mismo usuario es un defecto. Con
-- INSERT OR IGNORE, el segundo se descarta solo y de forma atómica.
--
-- Sólo es seguro desde que content_hash tiene 64 bits: con los 32 de antes, la
-- paradoja del cumpleaños daba colisiones hacia los 77.000 ítems, y cada colisión
-- habría descartado en silencio un ejercicio legítimo.
CREATE UNIQUE INDEX IF NOT EXISTS ix_ex_hash ON exercises (content_hash);
CREATE INDEX IF NOT EXISTS ix_ex_elo    ON exercises (status, elo);

-- Unión N:M ejercicio-regla: permite preguntar qué operadores resultan difíciles.
CREATE TABLE IF NOT EXISTS exercise_rules (
  exercise_id  TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  binding_idx  INTEGER NOT NULL,
  rule_id      TEXT NOT NULL,
  channel      TEXT NOT NULL,
  axis         TEXT NOT NULL,
  params       TEXT NOT NULL,
  eliminates   TEXT NOT NULL,
  PRIMARY KEY (exercise_id, binding_idx)
);
CREATE INDEX IF NOT EXISTS ix_exrules_rule ON exercise_rules (rule_id);

-- La habilidad se guarda por ámbito (global, familia, operador): son habilidades
-- distintas, y separarlas habilita el diagnóstico por tipo de lógica.
CREATE TABLE IF NOT EXISTS user_ability (
  user_key    TEXT NOT NULL,
  scope       TEXT NOT NULL,
  theta       REAL NOT NULL DEFAULT 1200,
  n_attempts  INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (user_key, scope)
);

-- Se registra el CONTEXTO del momento (habilidad, dificultad, versión del motor):
-- sin eso los datos no son reanalizables cuando el modelo cambie.
CREATE TABLE IF NOT EXISTS attempts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key         TEXT NOT NULL,
  session_id       TEXT NOT NULL,
  exercise_id      TEXT NOT NULL REFERENCES exercises(id),
  chosen_idx       INTEGER,
  is_correct       INTEGER,
  latency_ms       INTEGER,
  n_changes        INTEGER NOT NULL DEFAULT 0,
  abandoned        INTEGER NOT NULL DEFAULT 0,
  error_label      TEXT,
  theta_at         REAL,
  difficulty_at    REAL,
  position_in_set  INTEGER,
  engine_version   TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_att_ex   ON attempts (exercise_id, created_at);
CREATE INDEX IF NOT EXISTS ix_att_user ON attempts (user_key, created_at);
CREATE INDEX IF NOT EXISTS ix_att_lbl  ON attempts (error_label);

-- Parámetros IRT calibrados en lote (doc 08.4, fase C).
--
-- Tabla aparte, y no columnas de exercises, por PROVENIENCIA. El Elo cambia en
-- cada intento y estos sólo cuando se recalibra; juntarlos en la misma fila haría
-- imposible saber, mirando un número, de qué estimador vino. Además así se puede
-- borrar una calibración entera sin tocar los ítems.
--
-- b está en LOGITS, no en puntos Elo. Las dos escalas son la misma salvo un
-- factor 400/ln(10) —ver packages/psych/src/model.ts— pero guardar cada una en
-- su unidad natural evita convertir de ida y vuelta en cada consulta.
CREATE TABLE IF NOT EXISTS item_irt (
  exercise_id  TEXT PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
  a            REAL NOT NULL,
  b            REAL NOT NULL,
  c            REAL NOT NULL,
  se_a         REAL,
  se_b         REAL,
  n_responses  INTEGER NOT NULL,
  -- Correlación con la habilidad. Se guarda junto a los parámetros porque es el
  -- estadístico que decide si el ítem sigue en circulación (doc 08.5).
  r_pbis       REAL,
  run_id       INTEGER,
  fitted_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_irt_b ON item_irt (b);

-- Corridas de calibración: mismo papel que generation_runs. Sin esto, una
-- calibración que empeore las cosas no se puede ni diagnosticar ni deshacer.
CREATE TABLE IF NOT EXISTS calibration_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  n_responses    INTEGER NOT NULL,
  n_persons      INTEGER NOT NULL,
  n_items        INTEGER NOT NULL,
  n_calibrated   INTEGER NOT NULL,
  n_quarantined  INTEGER NOT NULL,
  iterations     INTEGER NOT NULL,
  converged      INTEGER NOT NULL,
  log_lik        REAL NOT NULL,
  min_responses  INTEGER NOT NULL,
  duration_ms    INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);

-- Dificultad PREDICHA para ítems que aún no tienen datos (doc 08.4, fase D).
--
-- Tabla aparte de item_irt por lo mismo que item_irt lo es de exercises: son
-- estimaciones de distinta procedencia y mezclarlas haría imposible saber, ante
-- un número, si viene de haber medido o de haber predicho. La selección las
-- ordena por precedencia — medido, predicho, estructural — y esa precedencia es
-- legible precisamente porque las tres viven en sitios distintos.
CREATE TABLE IF NOT EXISTS item_coldstart (
  exercise_id  TEXT PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
  b            REAL NOT NULL,
  model        TEXT NOT NULL,
  run_id       INTEGER,
  fitted_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coldstart_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  n_train        INTEGER NOT NULL,
  n_predicted    INTEGER NOT NULL,
  model          TEXT NOT NULL,
  cv_rmse        REAL NOT NULL,
  baseline_rmse  REAL NOT NULL,
  worth_it       INTEGER NOT NULL,
  duration_ms    INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);

-- Coeficientes del logit de elección de distractor (doc 10.1). Una fila por
-- variable: se consulta para explicar, no para calcular, así que conviene que
-- sea legible de un vistazo en vez de un blob.
CREATE TABLE IF NOT EXISTS choice_coefficients (
  run_id     INTEGER NOT NULL,
  name       TEXT NOT NULL,
  beta       REAL NOT NULL,
  se         REAL,
  PRIMARY KEY (run_id, name)
);

CREATE TABLE IF NOT EXISTS choice_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  n_choices      INTEGER NOT NULL,
  log_lik        REAL NOT NULL,
  converged      INTEGER NOT NULL,
  duration_ms    INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exercise_id   TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  reviewer_key  TEXT NOT NULL,
  verdict       TEXT NOT NULL,
  notes         TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_rev_ex ON reviews (exercise_id);

-- El histograma de rechazos es el instrumento de diagnóstico más útil del sistema.
CREATE TABLE IF NOT EXISTS generation_runs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  base_seed      TEXT NOT NULL,
  config         TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  n_attempted    INTEGER NOT NULL,
  n_accepted     INTEGER NOT NULL,
  reject_reasons TEXT NOT NULL,
  duration_ms    INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);
`;
