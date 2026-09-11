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
d_struct =  1.20 · nº_lógicas_efectivas       (las que eliminan al menos una opción)
         +  0.55 · L_activo                   (MDL NO CONSTANTE de la lectura más simple)
         +  0.50 · nº_canales_con_variación
         +  1.20 · [existe una lógica de coste ≥ 5]   (ACCEL, SECOND_ORDER, MARKER_OP)
         +  0.60 · complejidad_visual_normalizada
         +  1.20 · (1 − distancia_media_distractores) (distractores próximos → más difícil)
         +  0.60 · [la incógnita es interior]  (familia missing_middle)
         −  1.00 · [alguna lógica es CONST]    (las constantes orientan)

difficulty = recortar(redondear(d_struct − 2.5), 1, 10)
```

**Dos detalles de calibración, ambos aprendidos midiendo y no supuestos:**

1. El término MDL usa la explicación **más simple hallada por el solver**, no
   `L(programa del generador)`. Un ítem generado con 3 reglas que admite una lectura
   equivalente de 1 regla **es fácil**. Usar el ADN sobreestimaría siempre la dificultad;
   es el error de calibración más probable en un sistema de este tipo.
2. Usa `L_activo` (los canales que **varían**) y no el MDL total. Los ocho canales
   constantes aportan un suelo idéntico en todos los ítems; con el total, la escala se
   comprimía entre 7 y 9 y no se generaba **ni un solo ejercicio fácil** (doc 06.2).
   «Varían» se decide mirando los datos, no el nombre del operador: la distinción es
   irrelevante con un solo eje y decisiva con dos (doc 06.2).

Efecto medido sobre 400 ejercicios de `series`: la correlación entre dificultad objetivo y
dificultad estimada pasó de **r = 0,62 a r = 0,87**, y el histograma pasó de ocupar sólo los
niveles 5–10 a cubrir de 1 a 10.

### Calibración por familia (400 ejercicios por familia, fase 6)

| Familia | r | Rango alcanzado | Cobertura |
|---|---|---|---|
| `series` | 0,87 | 1–10 | 10/10 |
| `grid 2×2` | 0,75 | 2–10 | 9/10 |
| `grid 3×3` | 0,78 | 3–10 | 8/10 |
| `analogy` | 0,89 | 2–10 | 9/10 |
| `setgrid` | 0,85 | 6–9 | 4/10 |
| `countgrid` | 0,60 | 6–8 | 2/10 |

Dos observaciones que la tabla hace visibles y conviene no maquillar:

- **Las matrices arrancan en 3, no en 1.** No es un defecto de la fórmula sino del formato: una
  matriz necesita al menos una regla por eje, o la primera columna se repite en todas las filas.
  Dos lógicas son su mínimo estructural. La palanca de dificultad cuenta por eso reglas
  *adicionales sobre el mínimo de la familia*: una serie va de 1 a 3 lógicas, una matriz de 2 a 4.
- **La escala es global a propósito.** Un 6 significa lo mismo en todas las familias. Normalizar
  por familia subiría la r de las matrices de inmediato, pero el número dejaría de ser comparable
  entre familias — y es justo la comparabilidad lo que necesitan el Elo y la selección adaptativa,
  que eligen el siguiente ítem del banco entero sin mirar de qué familia viene.

- **`countgrid` es la familia más estrecha: 6-8, dos niveles.** La dificultad sale casi entera del
  operador —sumar es la lectura que todos intentan primero, restar no— y el ancho de la fila apenas
  mueve la aguja: contar siete puntos en vez de cinco es algo más lento, no otro problema. Subir el
  peso de la complejidad visual daría un número mejor y sería exactamente el ajuste cosmético que
  este documento rechaza en la sección anterior. Su valor está en la variedad de TIPO de ejercicio.

- **`setgrid` ocupa 6-9 y no baja.** No es un defecto de calibración: un ítem conjuntista exige
  calcular una relación entre dos conjuntos, y eso no es una tarea de dificultad 2 por mucho que
  se simplifique. Su mando funciona (r = 0,83) dentro de la banda que la familia puede servir. Es
  también el caso donde el *a priori* tiene menos que decir y el Elo empírico más: la diferencia
  real entre una unión sobre seis posiciones y una diferencia sobre nueve es una pregunta sobre
  personas, no sobre estructura.

El tramo alto de las matrices estuvo mucho tiempo fuera de alcance, y la corrección ilustra bien
el criterio: **se amplió el catálogo, no se retocó la fórmula.** Con sólo dos canales capaces de
gobernar los dos ejes (`slot` y `rot`) una matriz no acumulaba complejidad suficiente y no producía
ni un ejercicio de dificultad 9 o 10 —cero de 75—. Con cuatro canales biaxiales y una quinta lógica
en el tramo más alto, recuperan la escala entera. Tocar los coeficientes habría movido el número
sin cambiar el ejercicio, que es exactamente lo que un ajuste cosmético hace.

### Dos términos que leían cero en silencio

Al añadir los programas conjuntistas, dos términos de la fórmula se quedaron a cero sin avisar,
porque los dos preguntaban por `program.bindings` y un programa conjuntista tiene esa lista vacía:
su única lógica vive en `ternary`.

- `effectiveRules` valía **0** en ítems que tienen exactamente una lógica.
- `hasExpensiveRule` valía **false** aunque un XOR (coste 6) o una diferencia (coste 7) están
  entre los operadores más caros del catálogo, que es justo lo que ese término existe para captar.

Corregidos, la banda de `setgrid` pasó de 5,0-6,3 a 6,0-8,7. Merece la pena señalar la forma del
error: no producía un fallo ni un número absurdo, sino números plausibles y sistemáticamente bajos.
Es la peor manera de equivocarse en una fórmula, y la única defensa razonable es medir por familia
en lugar de mirar sólo el agregado.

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
