# 01 · Arquitectura, stack y estructura del repositorio

## 1.1 Arquitectura en capas

El sistema es un **monolito modular**. No hay microservicios en la fase 1 y no deberían hacer
falta hasta tener volumen real de usuarios.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ apps/web  (Next.js)                                                      │
│  ├─ /practice      resolver ejercicios          ├─ /admin   revisión     │
│  └─ /api/*         generación, intentos, stats  └─ /studio  laboratorio  │
└───────────────┬──────────────────────────────────────────────────────────┘
                │  (import directo, mismo proceso — sin red)
┌───────────────▼──────────────────────────────────────────────────────────┐
│ packages/engine   ← TypeScript puro, 0 dependencias, determinista        │
│                                                                          │
│   core/      rng · lattices · scene · canonical · matching               │
│   rules/     registro de reglas · aplicación · inversión · coste         │
│   families/  series · grid(2x2,3x3) · analogy · oddOneOut                │
│   generate/  muestreo de programas · construcción de celdas              │
│   solve/     enumeración de hipótesis · consistencia · unicidad          │
│   distract/  mutaciones del programa · etiquetado de error               │
│   quality/   unicidad · ambigüedad · anti-pistas · distancias · score    │
│   explain/   derivación estructurada → texto por plantillas              │
└───────────────┬──────────────────────────────────────────────────────────┘
                │
┌───────────────▼──────────────┐   ┌──────────────────────────────────────┐
│ packages/render              │   │ packages/persistence                 │
│  scene → SVG (string y JSX)  │   │  Prisma · repos · esquema            │
│  scene → raster (bitmap)     │   │                                      │
└──────────────────────────────┘   └───────────────┬──────────────────────┘
                                                   │
                                   ┌───────────────▼──────────────────────┐
                                   │ PostgreSQL (JSONB para ADN)          │
                                   └───────────────┬──────────────────────┘
                                                   │  (lectura, offline)
                                   ┌───────────────▼──────────────────────┐
                                   │ ml/  (Python, fase 3) calibración    │
                                   │  Elo → IRT 2PL → GBM cold-start      │
                                   │  publica de vuelta: difficulty, a, b │
                                   └──────────────────────────────────────┘
```

**Regla de dependencias:** `engine` no importa nada (ni React, ni Node API, ni Prisma).
`render` importa `engine`. `web` importa ambos. `ml` sólo lee de Postgres y escribe estimaciones.
Esta disciplina es la que permite testear el motor con millones de casos en milisegundos y
ejecutarlo indistintamente en navegador, en servidor o en un script de calibración.

## 1.2 Flujo de un ejercicio, de principio a fin

```
 seed + GenConfig
   │
   ├─▶ 1. Sampler de programa        muestrea reglas compatibles con la familia y la dificultad
   │        │                        salida: RuleProgram (el "ADN")
   │        ▼
   ├─▶ 2. Constructor de celdas      aplica el programa a una escena semilla → celdas visibles
   │        │                        rechazo temprano: colisión, tinta excesiva, degeneración
   │        ▼
   ├─▶ 3. Clave                      la celda incógnita = aplicar el programa un paso más
   │        ▼
   ├─▶ 4. Distractores               mutaciones del programa; cada uno con etiqueta de error
   │        ▼
   ├─▶ 5. VALIDADOR (puerta dura)    a) el programa explica TODAS las transiciones
   │        │                        b) ninguna opción ≠ clave satisface el programa
   │        │                        c) enumeración de H: ninguna hipótesis alternativa
   │        │                           simple predice otra opción
   │        │                        d) todas las opciones son distintas (canónico + raster)
   │        ▼
   ├─▶ 6. EVALUADOR DE CALIDAD       anti-pistas, distancias, complejidad, MDL
   │        │                        → quality 0–100, difficulty 0–10, ambiguity 0–100
   │        ▼
   ├─▶ 7. Persistencia               ADN + celdas + opciones + derivaciones + hash
   │        ▼
   └─▶ 8. Publicación                borrador → (revisión humana) → publicado → calibrado
```

Los pasos 1–6 son **puros y deterministas**: mismo `(seed, config, engine_version)` produce
siempre el mismo resultado, bit a bit.

## 1.3 Stack propuesto

| Capa | Elección | Justificación |
|---|---|---|
| Lenguaje | **TypeScript** en todo el producto | El motor debe correr **en el navegador y en el servidor con el mismo código**. Con Python habría que duplicar geometría y reglas, o renderizar en servidor y perder la generación instantánea. Es el argumento decisivo. |
| Frontend | **Next.js 15 (App Router) + React 19** | Un solo despliegue sirve UI y API. Sin CORS, sin gateway, sin duplicar tipos. |
| Estilos | **Tailwind CSS** | Suficiente; la UI es funcional, no un producto de marca. |
| Backend | **Route handlers de Next + Zod** | No hace falta un servicio aparte. Zod valida en el borde y genera tipos. |
| Base de datos | **PostgreSQL 16** | `JSONB` + índices GIN para el ADN, y relacional estricto para intentos y estadísticas. Es la combinación exacta que pide este dominio. |
| ORM | **Prisma** | Migraciones ordenadas, tipado seguro, madurez. |
| Motor | **Paquete TS puro, cero dependencias** | Portabilidad total y tests ultrarrápidos. |
| Renderer | **SVG generado a mano** (sin librería) | Control absoluto sobre el marcado, salida determinista, exportable a fichero e idéntico en cliente y servidor. |
| Rasterizado | `@resvg/resvg-js` o canvas headless | Sólo para la puerta perceptual y las miniaturas. |
| Tests | **Vitest + fast-check** | `fast-check` (property-based) es **imprescindible** aquí: las invariantes del motor son universalmente cuantificadas. |
| Calidad | ESLint + `tsc --strict` + regla propia anti-`Math.random` | El determinismo se vigila en CI. |
| Infra | Un contenedor + Postgres gestionado (Fly.io, Railway o Vercel + Neon) | Para el MVP sobra. |
| ML (fase 3) | **Python**: pandas, `py-irt`/`girth`, LightGBM | Offline, en lote, leyendo de Postgres. Aquí Python sí es la herramienta correcta. |

### Por qué no otras opciones

- **Python para el motor**: obligaría a un round-trip de red por cada ejercicio y a duplicar la
  lógica para validar en cliente. Se descarta para el núcleo; se conserva para ML offline.
- **Rust/WASM**: tentador por velocidad, pero prematuro. Si la enumeración de hipótesis llega a
  ser el cuello de botella, el módulo `solve/` es portable a Rust de forma aislada, precisamente
  porque es puro. Queda como puerta de salida planificada.
- **Una librería de dibujo (D3, Konva, Fabric)**: añade no-determinismo y peso sin aportar nada;
  lo que generamos es marcado SVG trivial.
- **Microservicios**: no hay ningún eje de escalado independiente todavía. Sería coste puro.

## 1.4 Estructura del repositorio

```
abstract-reasoning-engine/
├─ package.json                  workspaces npm
├─ tsconfig.base.json
├─ docs/                         estos documentos
├─ packages/
│  ├─ engine/                    NÚCLEO — TS puro, 0 deps
│  │  ├─ src/
│  │  │  ├─ core/
│  │  │  │  ├─ rng.ts            PRNG determinista, divisible
│  │  │  │  ├─ lattices.ts       retículos de atributos
│  │  │  │  ├─ scene.ts          modelo de escena
│  │  │  │  ├─ canonical.ts      forma canónica + hash
│  │  │  │  ├─ matching.ts       correspondencia entre escenas (sin ids)
│  │  │  │  └─ geometry.ts       cajas, solapes, simetrías de glifos
│  │  │  ├─ rules/
│  │  │  │  ├─ types.ts          interfaz Rule
│  │  │  │  ├─ registry.ts       registro extensible
│  │  │  │  └─ defs/             una regla por fichero
│  │  │  ├─ families/
│  │  │  │  ├─ types.ts          interfaz Family
│  │  │  │  ├─ registry.ts
│  │  │  │  └─ defs/             series.ts, grid.ts, analogy.ts, oddOneOut.ts
│  │  │  ├─ generate/
│  │  │  ├─ solve/
│  │  │  ├─ distract/
│  │  │  ├─ quality/
│  │  │  ├─ explain/
│  │  │  └─ index.ts
│  │  └─ test/
│  │     ├─ unit/ · property/ · gauntlet/ · golden/
│  ├─ render/                    scene → SVG / raster
│  └─ persistence/               Prisma + repositorios
├─ apps/
│  └─ web/                       Next.js: /practice, /admin, /studio, /api
├─ ml/                           Python offline (fase 3)
└─ scripts/                      generación en lote, revalidación, exportación
```

**`packages/engine` es el activo real del proyecto.** Todo lo demás es reemplazable.

## 1.5 Versionado del motor

`ENGINE_VERSION` es semántico y se almacena con cada ejercicio:

- **patch**: correcciones que no alteran ninguna salida. Los ejercicios siguen siendo válidos.
- **minor**: se añaden reglas o familias. `H` crece: hay que **revalidar la unicidad** de los
  ejercicios publicados en lote (`scripts/revalidate.ts`). Puede retirar ítems.
- **major**: cambia la semántica de una regla o del modelo de escena. Los ejercicios antiguos se
  regeneran desde su `seed` o se congelan con su contenido materializado.

Cada ejercicio guarda `content_hash`. Al arrancar, un job de verificación toma una muestra,
regenera desde `seed` y compara el hash: si no coincide, el determinismo se ha roto y hay que
saberlo de inmediato.
