# 11 · Estrategia de tests

El motor tiene una propiedad poco habitual: **casi todas sus afirmaciones son universalmente
cuantificadas**. "Una regla produce siempre la transformación esperada", "nunca hay dos respuestas
correctas". Los tests de ejemplo verifican casos; lo que aquí hace falta son tests que verifiquen
**para todo**. De ahí que `fast-check` (property-based testing) no sea un extra, sino la
herramienta principal.

## 11.1 Las cinco capas

```
1. Unitarios          casos concretos, incluidos los bordes conocidos
2. De propiedades     invariantes sobre entradas generadas (fast-check)
3. Golden / snapshot  SVG y ADN congelados: detectan deriva del determinismo
4. Gauntlet           decenas de miles de ejercicios aleatorios; ninguno viola las invariantes
5. Métamórficos       transformaciones que deben preservar (o cambiar) la respuesta
```

## 11.2 Invariantes del núcleo (capa 2)

Cada una es un test `fc.assert` sobre generadores arbitrarios de escenas, reglas y parámetros.

### Sobre retículos y RNG

```
I1  clamp/wrap nunca producen un índice fuera del retículo
I2  wrap es cíclico:   wrap(v + n·k, n) == wrap(v, n)
I3  mismo seed → misma secuencia, en cualquier plataforma y ejecución
I4  derive(a) y derive(b) con a ≠ b son secuencias independientes
I5  añadir consumo a un flujo derivado NO altera los demás flujos
```

### Sobre canonicalización

```
I6   canonicalKey es estable bajo permutación del array de items
I7   canonicalKey es estable bajo renombrado de ids          ← garantiza P3
I8   rotar un glifo de orden k en 360/k grados NO cambia la clave   ← R3, el bug del círculo
I9   rotar un glifo de orden k en menos de 360/k SÍ cambia la clave
I10  claves iguales ⟹ rasters iguales (con tolerancia)       ← coherencia símbolo/píxel
```

I8 e I10 son las que evitan el fallo más peligroso del sistema.

### Sobre reglas (para todo operador, para todo parámetro válido)

```
I11  apply es total: devuelve Scene o un Fail explícito, jamás lanza ni devuelve undefined
I12  apply es determinista: mil llamadas idénticas → mil resultados idénticos
I13  apply es puro: la escena de entrada no se modifica (congelada en tests)
I14  COHERENCIA:  holds(apply(s, p), p) == true        ← apply y holds no pueden divergir
I15  infer encuentra lo que apply generó:
        p ∈ infer( [s, apply(s,p), apply²(s,p), ...] )  ← el solver no se pierde su propia regla
I16  cost es monótona: parámetros más complejos no cuestan menos
I17  operadores invertibles: apply(apply(s, p), inv(p)) == s
I18  CONST es punto fijo: apply(s, CONST) == s
```

**I14 e I15 son los tests más valiosos del proyecto.** I14 impide que `apply` y `holds` se
desincronicen (el fallo que produciría ítems con clave incorrecta). I15 garantiza que el validador
siempre encuentra la regla que el generador usó: si falla, hay ítems válidos rechazados o —peor—
una unicidad que no se está comprobando de verdad.

### Sobre la correspondencia entre escenas

```
I19  match(s, s) es la identidad y tiene coste 0
I20  match es simétrica en coste: cost(match(a,b)) == cost(match(b,a))
I21  si match tiene solución óptima empatada → se marca ambiguo (nunca se elige en silencio)
```

### Sobre el ejercicio completo (la puerta de oro)

```
I22  exactamente una opción es la clave
I23  la clave satisface TODOS los bindings
I24  ningún distractor satisface TODOS los bindings
I25  las 5 canonicalKey son distintas dos a dos
I26  las 5 opciones difieren perceptualmente por encima del umbral
I27  cada binding elimina al menos una opción          ← "cada lógica descarta una opción"
I28  la clave no es singleton en ningún canal superficial
I29  generate(seed, cfg) == generate(seed, cfg)        ← reproducibilidad
I30  toda regla explica TODAS las transiciones, no sólo la última
```

## 11.3 El gauntlet (capa 4)

```ts
test('gauntlet: 20 000 ejercicios, cero violaciones', () => {
  const violations: Violation[] = [];
  for (let i = 0; i < 20_000; i++) {
    const r = generate(`gauntlet:${i}`, randomConfig(i));
    if (!r.ok) { stats.reject(r.reason); continue; }
    violations.push(...checkAllInvariants(r.value));   // I22..I30
  }
  expect(violations).toEqual([]);
  expect(stats.acceptRate).toBeGreaterThan(0.05);      // si rechaza el 99 %, algo va mal
});
```

Dos afirmaciones, no una: cero violaciones **y** una tasa de aceptación razonable. Un generador
que rechaza todo pasaría trivialmente el primer test. El gauntlet largo (10⁶ ítems) corre en CI
nocturna; la versión de 20 000 corre en cada commit.

## 11.4 Tests metamórficos (capa 5)

Relaciones que deben cumplirse sin conocer la respuesta esperada de antemano — especialmente
útiles cuando calcular el resultado correcto es tan difícil como el propio código:

```
M1  Renombrar todos los glifos de forma consistente (círculo↔cuadrado en todo el ítem)
    → el índice de la respuesta correcta NO cambia
M2  Reflejar todo el ítem (tablero y opciones) sobre el eje vertical
    → la respuesta correcta NO cambia
M3  Invertir la paleta (negro↔blanco) en todo el ítem
    → la respuesta correcta NO cambia
M4  Barajar las opciones con otra seed
    → cambia key_index, NO cambia la escena correcta
M5  Añadir un binding CONST sobre un canal no usado
    → el ítem y su respuesta son idénticos (CONST es neutro)
M6  Aumentar ε en el validador
    → el conjunto de hipótesis crece de forma monótona (nunca decrece)
```

M1–M3 son potentes porque comprueban que el motor razona sobre **estructura** y no sobre
particularidades de la representación. Si M2 falla, hay una asimetría oculta en el código
geométrico.

## 11.5 Golden tests y determinismo (capa 3)

```
test/golden/
  series-001.json     ADN + tablero + opciones + key_index congelados
  series-001.svg      SVG renderizado congelado
  ...
```

Se regeneran desde la seed y se comparan byte a byte. Cualquier diferencia obliga a una decisión
consciente: o es un bug, o es un cambio de versión que hay que declarar en `ENGINE_VERSION` y que
dispara la revalidación del banco.

Se añade además una **regla de ESLint propia** que prohíbe en `packages/engine`:
`Math.random`, `Date.now`, `new Date()`, `toLocaleString`, `Intl`, `process.env` y la iteración
sobre `Object.keys` sin ordenación explícita. El determinismo se vigila estáticamente, no por
disciplina.

## 11.6 Tests del renderer

```
I31  toda escena válida produce SVG sintácticamente válido (se parsea)
I32  ningún elemento se dibuja fuera del viewBox
I33  escenas con la misma canonicalKey → rasters casi idénticos (IoU > 0.98)
I34  escenas con canonicalKey distinta → rasters distinguibles (IoU < 0.97)
I35  el SVG no contiene valores NaN, Infinity ni coordenadas indefinidas
```

I33 e I34 son la unión formal entre el mundo simbólico y el visual: **son los tests que garantizan
que lo que el motor demuestra es lo que el usuario ve**. Sin ellos, todo el rigor del solver puede
quedar invalidado por un renderer que dibuje dos cosas distintas igual.

## 11.8 Invariantes de los operadores conjuntistas

Lo que hay que demostrar de un operador ternario es distinto de lo que se demuestra de uno serial.
Uno serial promete «dada la serie, éste es el siguiente valor»; uno conjuntista promete «dadas dos
casillas, ésta es la tercera», y las trampas son otras.

```
I36  las cuatro relaciones cumplen las identidades de la teoría de conjuntos
     |A∪B| = |A|+|B|−|A∩B| · A∩B ⊆ A,B · A△B = (A∖B)∪(B∖A) · A∖B ⊆ A
I37  con SOLAPE PROPIO (A∩B, A∖B y B∖A no vacíos), las cuatro relaciones dan
     resultados distintos dos a dos
I38  sin solape propio (operandos disjuntos), unión y XOR son indistinguibles
I39  en un tablero conjuntista todos los elementos tienen la misma apariencia
```

I37 e I38 son las dos caras de la misma moneda y juntas justifican la condición que el generador
impone a cada fila (doc 03.4). I36 no es burocracia: si `combine` no es lo que su nombre dice, la
explicación que el ejercicio le muestra al usuario es literalmente falsa, y eso es peor que un
ejercicio mal generado.

Se comprueban con `fast-check` sobre conjuntos arbitrarios de hasta nueve posiciones, más un test
de extremo a extremo: el solver debe recuperar **la relación que construyó el tablero** sin ver el
ADN. Si encontrara otra más barata que también lo explicara, el ítem sería ambiguo y el defecto
estaría en el muestreador.

## 11.7 Cobertura objetivo

| Módulo | Cobertura mínima | Tipo dominante |
|---|---|---|
| `core/` | 100 % ramas | Propiedades |
| `rules/` | 100 % ramas, todos los operadores en I11–I18 | Propiedades |
| `solve/` | 95 % | Propiedades + gauntlet |
| `distract/`, `quality/` | 90 % | Propiedades + unitarios |
| `render/` | 85 % | Golden + metamórficos |
| `web/` | Sin objetivo | E2E de los flujos críticos |

La asimetría es deliberada: el motor exige cobertura total porque sus fallos son silenciosos; la
interfaz falla de forma visible y no necesita la misma red.
