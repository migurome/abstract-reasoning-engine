# CLAUDE.md

Guía para cualquier agente que trabaje **en** este repositorio o lo use **como herramienta**.

Motor procedimental de ejercicios de razonamiento abstracto (formato EPSO) con validación formal
de respuesta única. Existe para servir a la plataforma de preparación EPSO
(`C:\Users\migur\Desktop\Proyectos\EPSO_Test`), que consume el banco que exporta la CLI de este repositorio.

Prioridad del proyecto, tal como se fijó al empezar: **corrección lógica, reproducibilidad,
extensibilidad y calidad de los ejercicios** por encima de usar IA por el mero hecho de usarla.

## Si vienes a usarlo como herramienta

No hace falta leer el código: pregúntale a la herramienta.

```bash
npm run -s are -- manifest      # órdenes, opciones, salidas y códigos de salida, en JSON
npm run -s are -- families      # familias que sabe generar
```

- **stdout lleva siempre un único documento JSON**, también en los errores
  (`{ ok: false, error: { code, message } }`). stderr lleva sólo progreso.
- **`-s` es obligatorio** con npm: sin él, npm escribe su cabecera en stdout.
- Códigos de salida: `0` correcto · `1` incumple el contrato · `2` uso incorrecto ·
  `3` el motor rechazó la seed (normal en `generate`) · `4` error interno.
- Las rutas relativas se resuelven desde donde lanzaste npm (`INIT_CWD`), no desde este repo.
- Las opciones desconocidas son un error: no se ignoran ni se adivinan.

Producir el banco para la plataforma EPSO:

```bash
git status                                            # export se niega con cambios sin commitear
npm run -s are -- export --out <ruta>/abstract-bank.json
npm run -s are -- validate <ruta>/abstract-bank.json --deep
```

Después, mira `report.families[].shortfall`: una familia que no llega a su cupo lo declara ahí.
El export **no** baja el rigor para rellenar.

- El contrato está en [packages/cli/src/contract.ts](packages/cli/src/contract.ts). No tiene
  dependencias y se puede copiar tal cual. Las razones de cada regla están en
  [docs/14-herramienta-para-agentes.md](docs/14-herramienta-para-agentes.md).
- **No reordenes opciones ni edites textos o SVG de un banco exportado.** `validate --deep`
  regenera cada pregunta y exige igualdad exacta: detectarlo es el objetivo.
- Si cambia la versión del motor, `--deep` no puede verificar los bancos antiguos: hay que
  volver a exportar.

## Si vienes a trabajar en él

Todo en **español**: documentación, comentarios, mensajes de commit. Los textos que ve un
candidato son **bilingües** (`LocalizedText { es, en }`).

```bash
npm test             # motor · psicometría · persistencia · web · cli
npm run typecheck    # los cinco paquetes
npm run dev          # web interna en http://localhost:3000 (practicar, revisar, laboratorio)
npm run build
```

```
packages/engine       TypeScript puro, cero dependencias, determinista, sin coma flotante
packages/render       escena → SVG; tableros por filas
packages/psych        IRT, calibración, selección adaptativa, diagnóstico
packages/persistence  node:sqlite, SQL explícito
packages/cli          la herramienta: contrato del banco, export, validación, manifiesto
apps/web              Next.js: herramienta interna en español
docs/00–14            diseño; el 13 es la auditoría de QA y el 14 esta integración
```

### Lo que ya ha roto cosas, y cómo no repetirlo

1. **Hay cuatro clases de programa: `serial`, `ternary`, `marker` e `invariant`.** Todo `switch`
   sobre la clase debe ser exhaustivo (`programKindOf`). Una clase olvidada cae en silencio en la
   rama serial, que está vacía, y ha pasado cinco veces: descriptor del archivo, mutador,
   anti-pistas, almacenamiento e interfaz.
2. **Texto visible = `LocalizedText`, con los dos idiomas no vacíos.** Nunca copies un idioma en
   el hueco del otro. Al cambiar un tipo a `LocalizedText`, busca con grep las interpolaciones
   `${…}` y los `JSON.parse(...) as X`: el compilador no ve ninguna de las dos cosas, y así se
   colaron un `[object Object]` en la demo y las explicaciones en blanco de las filas antiguas.
3. **Determinismo.** Nada de `Math.random` ni `Date` en el motor: todo sale de `makeRng(seed)`.
   Mismos argumentos y mismo commit dan los mismos bytes.
4. **Contra píxeles, no contra claves.** `canonicalKey` debe dar la misma clave a escenas
   visualmente idénticas. Un test que comparaba dos claves entre sí fijó una creencia falsa
   durante fases; el que la cazó compara imágenes.
5. **El validador no puede usar identificadores de elemento.** Si demostrara la unicidad mirando
   el ADN, demostraría que el generador resuelve el ejercicio, no que lo resuelve una persona.
6. **Una comprobación que no puede fallar no comprueba nada.** Al añadir una, rómpela a propósito
   y mira que falla.
7. **Scripts de parcheo:** escríbelos con la herramienta de ficheros, no con heredoc ni con
   `python -c`, porque bash se come las barras invertidas. Pon un `assert` en cada reemplazo.
   Una cadena de Python sin prefijo `r` convirtió `\b` en un byte 0x08 dentro de una regex de
   test, y ese test pasaba sin comprobar nada.
8. Fuera de Next, `node:sqlite` y `server-only` necesitan los shims de
   `vitest.scripts.config.ts`.
