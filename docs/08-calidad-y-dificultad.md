# 08 · Evaluador de calidad y modelo de dificultad

## 8.1 Tres puntuaciones, tres naturalezas distintas

| Puntuación | Rango | Naturaleza | Fuente |
|---|---|---|---|
| `quality_score` | 0–100 | **Determinista** | Estructura del ítem |
| `ambiguity_score` | 0–100 | **Determinista** | Salida del solver (G5) |
| `difficulty_score` | 0–10 | **Híbrida** | A priori estructural → calibrada con usuarios |

No conviene mezclarlas. Un ítem puede ser excelente (`quality` 90) y muy difícil
(`difficulty` 9); otro puede ser fácil e igualmente excelente. La dificultad **no** es un defecto;
la ambigüedad sí.

## 8.2 `quality_score` — composición

```
quality = 100
        − penalización_ambiguedad        (0..40)
        − penalización_distractores      (0..20)
        − penalización_anti_pista        (0..20)
        − penalización_visual            (0..10)
        − penalización_degeneracion      (0..10)
```

| Componente | Métrica determinista | Penalización |
|---|---|---|
| Ambigüedad | nº de hipótesis rivales con `L ≤ L_min + ε` | 0 si 1 · 40 si ≥3 |
| Cobertura de lógicas | ¿toda columna de `E` tiene un 1? | 10 por lógica decorativa |
| Diversidad de etiquetas | nº de etiquetas distintas entre los 4 distractores | 3 por repetición |
| Proporción de M11 | distractores por perturbación aleatoria | 5 cada uno |
| Perfil de distancias | desviación respecto al escalonado objetivo (doc 07.4) | 0..8 |
| Similitud excesiva | `min` distancia perceptual entre opciones | 20 si por debajo de τ |
| Singleton de la clave | test de 8 canales superficiales | **rechazo directo** |
| Complejidad visual | fórmula del doc 02.7 frente al presupuesto | 0..10 |
| Degeneración | celdas repetidas, canal sin variación real, regla inactiva | 0..10 |

**Umbrales de admisión por rigor:**

| `strictness` | `quality` mín. | `ambiguity` máx. | Uso |
|---|---|---|---|
| `draft` | 45 | 40 | Laboratorio, exploración |
| `normal` | 65 | 15 | Práctica |
| `exam` | 80 | **0** | Simulacro con puntuación |

## 8.3 `ambiguity_score`

```
ambiguity = 100 · ( 1 − 1/|P| ) · w_evidencia(familia)
          + 25 · [correspondencia entre celdas no única]     (ver doc 02.6)
          + 15 · [la clave no es la lectura de MDL mínimo]
```

Con `|P|` = número de opciones distintas predichas por hipótesis consistentes. `|P| = 1` da 0.
El segundo término captura la ambigüedad **perceptual**: si el emparejamiento óptimo entre
elementos de dos celdas tiene empates, el ítem admite dos lecturas de "qué objeto es cuál" aunque
las reglas sean impecables. Es una fuente real de ambigüedad que rara vez se modela.

## 8.4 `difficulty_score` — el sistema híbrido

### Fase A · A priori estructural (desde el día 1, sin usuarios)

```
d_struct =  1.6 · nº_lógicas_efectivas         (las que eliminan ≥1 opción)
         +  0.9 · log₂(L_min)                  (MDL de la explicación MÁS SIMPLE)
         +  0.7 · nº_canales_con_variación
         +  1.2 · [existe una lógica de coste ≥ 5]   (ACCEL, SECOND_ORDER, MARKER_OP)
         +  0.8 · complejidad_visual_normalizada
         +  1.1 · (1 − distancia_media_distractores) (distractores próximos → más difícil)
         +  0.6 · [la incógnita es interior]    (familia missing_middle)
         −  1.0 · [alguna lógica es CONST]      (las constantes orientan)
```

normalizado a 0–10 con una sigmoide calibrada.

**Detalle crucial:** el término MDL usa `L_min`, la longitud de la explicación **más simple
hallada por el solver**, no `L(programa del generador)`. Un ítem generado con 3 reglas que admite
una lectura equivalente de 1 regla **es fácil**, y sólo `L_min` lo refleja. Usar el ADN del
generador sobreestimaría sistemáticamente la dificultad. Es el error de calibración más probable
en un sistema de este tipo, y esta línea lo evita.

### Fase B · Elo online (desde el primer usuario)

Elo es la mejor relación coste/beneficio para arrancar: online, O(1) por intento, sin
reentrenamiento, y **matemáticamente equivalente a una aproximación por gradiente estocástico del
modelo de Rasch (1PL)**. Es decir: no es un parche, es el modelo psicométrico correcto en su
forma incremental.

```
P(acierto) = 1 / (1 + 10^((b_item − θ_user)/400))

θ_user ← θ_user + K_u · (resultado − P)
b_item ← b_item − K_i · (resultado − P)

K_u = 40 si n_u < 30, si no 20         // convergencia rápida al principio
K_i = 30 si n_i < 50, si no 10
```

Inicialización `b_item` desde `d_struct` (mapeo lineal 0–10 → 800–2000). Esto **resuelve el
arranque en frío**: un ítem nuevo no empieza en el vacío, empieza en su predicción estructural y
se corrige con datos.

### Fase C · IRT 2PL en lote (a partir de ~200 respuestas por ítem)

```
P(acierto | θ) = c + (1 − c) / (1 + exp(−a·(θ − b)))
```

Aporta lo que Elo no puede:

- **`a` (discriminación)**: cuánto separa el ítem a fuertes de débiles. **`a` baja o negativa es
  la firma de un ítem defectuoso** — típicamente doble solución o pista superficial. Es el
  detector empírico de los fallos que escaparon a la validación simbólica.
- **`c` (adivinación)**: debe rondar 0.20 con 5 opciones. Si sale muy por encima, hay descarte
  fácil: algún distractor es rechazable de un vistazo.
- **Error estándar** de cada estimación, para saber en qué ítems confiar.

### Fase D · Regresión de arranque en frío

Con unos cientos de ítems calibrados se entrena `features(ADN) → b_IRT` (LightGBM, tabular, unas
40 features derivadas del programa y del evaluador). Todo ítem nuevo recibe una `b` predicha con
intervalo de confianza, sin necesidad de exponerlo a usuarios.

**El bucle se cierra aquí**: el generador puede entonces apuntar a una dificultad objetivo y
acertar, en lugar de generar a ciegas y medir después. Ése es el punto en el que el ML empieza a
pagar su coste, y no antes.

## 8.5 Estadísticos de vigilancia de ítems

Calculados en lote sobre `attempts`, son el control de calidad *a posteriori*:

| Estadístico | Definición | Alarma |
|---|---|---|
| `p` | proporción de aciertos | `p < 0.15` o `p > 0.95` |
| `r_pbis` | correlación biserial puntual ítem–total | **`< 0.10` → revisión obligatoria** |
| Distribución de opciones | frecuencia de cada opción | un distractor con más peso que la clave |
| `r_pbis` por distractor | correlación de cada distractor con la puntuación total | **positiva → distractor probablemente correcto** |
| Tiempo mediano | latencia | muy bajo con `p` alto → pista superficial |
| Tasa de abandono | sin responder | alta → ítem desmoralizante o roto |

`r_pbis` negativa en la clave, o positiva en un distractor, significa que **los mejores usuarios
eligen otra cosa**: es la señal empírica de ítem corrupto, y dispara retirada automática
(`status → quarantined`) y reapertura del caso en el validador con `ε` ampliado.

## 8.6 Bucle de retroalimentación completo

```
        generación
            │
            ▼
      validación simbólica ──rechazo──▶ telemetría de rechazos ──▶ ajuste de operadores
            │
            ▼
      calidad + d_struct
            │
            ▼
      revisión humana (muestra) ──▶ etiquetas ──▶ (fase 3) clasificador de "ítem sospechoso"
            │
            ▼
        publicación
            │
            ▼
        intentos ──▶ Elo ──▶ IRT 2PL ──▶ r_pbis ──▶ cuarentena de ítems malos
            │                  │
            │                  └──▶ regresión de arranque en frío ──▶ mejor targeting
            ▼
      selección adaptativa (máxima información de Fisher)
```

Cada flecha de vuelta mejora la generación. Ése es el sentido de "aprender progresivamente qué
ejercicios tienen dificultad y calidad adecuadas": no es un modelo, es un ciclo cerrado, y la
mayoría de sus etapas no requieren aprendizaje automático en absoluto.
