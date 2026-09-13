# 14 · El motor como herramienta: el banco para la plataforma EPSO

## 14.1 Para qué

Este proyecto sirve a la plataforma de preparación EPSO (`EPSO_Test`). Su bloque de
razonamiento abstracto tenía 156 preguntas, y de ellas **120 eran recortes escaneados de un
libro** con copyright; el resto se redibujaba desde una notación Unicode con un intérprete de
1.911 líneas. Era un banco finito, ajeno y de papel, que es justo el problema que este motor
resuelve.

La fase deja el motor usable **por otro agente sin leer su código**. Otra sesión de Claude
trabaja en EPSO en paralelo y es la que importa el banco; esta fase se coordinó con ella y el
contrato quedó congelado entre las dos.

## 14.2 Dónde está la frontera

**Un fichero generado.** La CLI vive en este repositorio y escribe un JSON autocontenido; EPSO lo
ejecuta, lo verifica y lo commitea en su árbol. Ninguno de los dos proyectos escribe en el otro.

Se descartaron dos alternativas:

- **Publicar el motor como paquete y generar dentro de EPSO.** Permitiría ejercicios infinitos,
  pero EPSO es un sitio estático en GitHub Pages cuyo CI no ve este repositorio, y quedaría atado
  a tipos que cambian en cada fase.
- **Exportar a la notación Unicode de EPSO.** Es la tentación obvia y la peor. Ver 14.3.

## 14.3 Por qué las figuras viajan pintadas

Las cinco puertas, la unicidad por MDL y el anti-pistas se calculan sobre la **escena del motor**.
Si la escena viajara como `▲(flecha ↘)` y la redibujara otro renderizador —con su propio
vocabulario de formas, su modelo de relleno y su rejilla 3×3—, lo que ve el candidato ya no sería
aquello sobre lo que se demostró que hay una sola respuesta defendible. Se perdería en la
traducción lo único que este proyecto aporta.

Por eso las figuras van como SVG. Es la misma idea que el recorte escaneado de EPSO, pero
vectorial, ligero y sin script de extracción.

## 14.4 La CLI

```bash
npm run -s are -- <orden> [opciones]
```

| Orden | Qué hace |
|---|---|
| `manifest` | Describe la herramienta en JSON: órdenes, opciones, salidas, códigos de salida. |
| `families` | Familias que sabe generar, con etiqueta y enunciado en los dos idiomas. |
| `generate` | Un ejercicio con forma de pregunta del banco, o el motivo del rechazo (salida 3). |
| `export` | El banco completo por iluminación; lo valida antes de escribirlo. |
| `validate` | Contrato de la plataforma; con `--deep`, regeneración e igualdad exacta. |

Convenciones, pensadas para quien llama siendo un programa:

- **stdout lleva un único documento JSON**, también en los errores; stderr, sólo progreso.
- **Códigos de salida con significado:** `0` correcto · `1` contrato · `2` uso · `3` seed
  rechazada · `4` interno.
- **Las opciones desconocidas son un error.** Una errata en `--seed` no debe generar un banco con
  la semilla por defecto sin que nadie lo note.
- **El analizador de argumentos se construye a partir del manifiesto.** Si fueran dos listas, el
  manifiesto podría anunciar una opción que no existe o callar una que sí, y es lo único que un
  manifiesto no puede hacer. Un test comprueba además que los valores por defecto anunciados son
  los reales.
- Toda la E/S entra por una interfaz (`Io`), así que los tests ejercitan la CLI entera —errores de
  uso y negativa a exportar incluidos— sin disco ni procesos.

## 14.5 Contrato, formato 1

Los tipos están en [packages/cli/src/contract.ts](../packages/cli/src/contract.ts). El fichero no
importa nada, para que EPSO pueda copiarlo sin depender del motor. Las reglas congeladas:

| Regla | Por qué |
|---|---|
| `id = abs-gen-<contentHash>` | Estable entre exports y único: el motor ya deduplica por contenido. |
| Cinco opciones A–E, una correcta, explicación bilingüe **en todas** | El consumidor no tiene que juntar razones ni remapear índices. |
| La clave se **intercambia** con la opción de la letra asignada; el resto conserva su orden | Una regla determinista que `--deep` puede reproducir. |
| Cupo de letras: difieren como mucho en una, en el banco y en cada familia | Medido: el motor reparte mal dentro de una familia (en `analogy` la A salía correcta el 27 % de las veces), y EPSO rechaza un bloque con una letra ≥ 45 %. El flujo A…E continúa de una familia a la siguiente y se baraja con semilla dentro de cada una. |
| Dificultad 1–3 / 4–7 / 8–10 → `easy` / `medium` / `hard` | El valor numérico va también en la procedencia. |
| `figureOnly: true` y rótulo `Figura A` / `Figure A` | EPSO exige texto en cada opción, pero una descripción inventada podría ser falsa o dar pistas. |
| `null` en el tablero es la incógnita; `rows: []` en el intruso | El «?» no forma parte de lo demostrado: lo pinta el consumidor. |
| `provenance.program` y `.config` son **opacos** | Son para `--deep`, no para interpretarse. |
| `engine.commit` y `engine.dirty`; `export` se niega con el árbol sucio | Un banco commiteado en otro repositorio tiene que poder reproducirse desde su commit. |
| Un texto incompleto **aborta** el export | Copiar el español en el hueco del inglés pasaría la comprobación de EPSO enseñando español a quien practica en inglés. |

## 14.6 Qué garantiza la validación, y qué no

`validate` comprueba lo mismo que EPSO al importar, para que nada que pase aquí se rechace allí:

- forma, y que cada SVG sea XML bien formado;
- textos no vacíos;
- una sola correcta;
- reparto de letras;
- tablero con exactamente una incógnita;
- SVG sin `<script>`, `<foreignObject>`, atributos `on*` ni referencias externas, y con `viewBox`.

`validate --deep` hace además lo que EPSO no puede hacer: **regenera cada pregunta** desde su
programa, su configuración y su seed, vuelve a pasar por la misma función de presentación y exige
igualdad exacta. Cuando falla, dice la primera ruta que difiere (`options[2].explanation`). Con eso
se detectan a la vez:

- una edición a mano;
- un SVG retocado;
- un cambio de la opción correcta;
- un motor que ya no aceptaría el ítem.

Que esto funcionara no estaba garantizado: la iluminación saca ejercicios de programas **mutados**,
y el programa viaja serializado en JSON. Se midió antes de construirlo (8 de 8 regenerados
idénticos en cada familia) y un test lo fija para todas.

Lo que **no** garantiza:

- **Revisión humana.** El export genera desde semillas; no lee la cola de revisión de la web.
  Un ítem lógicamente único puede seguir siendo pedagógicamente pobre.
- **Bancos de otra versión del motor.** `--deep` los rechaza porque no puede verificarlos; hay que
  volver a exportar.

## 14.7 El texto bilingüe vive en el motor

La plataforma rechaza cualquier campo con un idioma vacío. Había dos sitios donde poner el inglés:
en el exportador, reconstruyéndolo a partir del programa, o en el propio motor. En el exportador
habría sido una **segunda implementación de cada `describe()`**, capaz de divergir de la primera
en silencio. En el motor, el tipo obliga: un operador nuevo sin su inglés no compila.

La mayoría de las frases tienen la misma estructura en los dos idiomas, así que se escriben con una
sola plantilla y el idioma se elige en los huecos:

```ts
localized((t, L) => sentence(`${channelText(channel, L)} ${ofSelector(selector, L)} ${t('no cambia', 'does not change')}.`))
```

Cuando el orden de las palabras difiere, la plantilla ramifica por `L`. Que el tipo sea
`LocalizedText` sólo obliga a que el campo exista, no a que tenga texto: `{ es: '…', en: '' }`
compila igual. Por eso los tests exigen cuatro cosas:

- los dos idiomas no vacíos en cada operador;
- que las dos versiones **no sean iguales** (un español copiado pasaría la comprobación anterior);
- concordancia verbal también en inglés («all the elements rotate»);
- los dos idiomas completos en cada campo de cada intruso.

La web interna sigue en español: aplana al español en la frontera del servidor
(`WEB_LOCALE`), en un solo sitio.

## 14.8 Medido: el banco con los valores por defecto

`npm run -s are -- export`, con rigor `exam`, 300 evaluaciones y 10 preguntas por familia:

| Familia | Seleccionadas | Archivo | Tiempo |
|---|---|---|---|
| `series` | 10 | 83 | 3,4 s |
| `missing_middle` | 10 | 86 | 3,8 s |
| `grid2x2` | 10 | 143 | 4,6 s |
| `grid3x3` | 10 | 113 | 10,2 s |
| `analogy` | 10 | 167 | 5,1 s |
| `setgrid` | 10 | 29 | 24,1 s |
| `countgrid` | 10 | 12 | 0,6 s |
| `odd_one_out` | 10 | 51 | 0,2 s |

- **80 preguntas sin déficit**, 16 por letra, y 53 s en total.
- **Bandas:** 15 fáciles, 26 medias y 39 difíciles.
- **`validate --deep`** sobre el fichero: 5 s, cero incidencias.

Una predicción que falló: se anunció que `countgrid` no llegaría al cupo por el tope de firma, y
con 12 ejercicios de archivo y un tope de 3 por firma llegó a 10. Por eso el informe **mide** el
déficit en vez de suponerlo.

El fichero pesa 1,44 MB:

| Parte | Peso |
|---|---|
| Figuras | 689 KB |
| Procedencia | 333 KB |
| Textos | 144 KB |
| Sangría JSON | 275 KB |

La procedencia pesa sobre todo en `setgrid`, `countgrid` y el intruso (6–10 KB por pregunta),
porque sus programas llevan escenas dentro. Sólo la necesita `--deep` sobre el JSON: el consumidor
puede dejarla fuera de su bundle.

Las bandas se inclinan hacia lo difícil (39 de 80). Una parte es estructural: `setgrid` y
`countgrid` no bajan de 6 (ver README). Cuánto aporta el rigor `exam` no se ha medido.

## 14.9 Hallazgos de la fase

| Hallazgo | Consecuencia |
|---|---|
| Un script de parcheo en Python sin prefijo `r` convirtió `\b` en un **byte 0x08** dentro de la regex del test «los plurales con tilde se forman bien» | La regex no podía casar con nada: el test pasaba sin comprobar. Restaurado; un barrido del repositorio no encontró más caracteres de control. |
| `${e.prompt}` y `r.text` interpolados en `scripts/demo` e `inspect` | Habrían escrito `[object Object]`. El compilador no ve dentro de una plantilla. |
| Las filas de `data/are.db` guardan la derivación con `text` como cadena | La web habría pintado en blanco todas las explicaciones existentes. Persistencia normaliza las filas antiguas a `{ es, en: '' }`, nunca copiando. Test I77. |
| «todas las figuras son **blancos**» | Las listas de tono y tamaño del intruso estaban en masculino; el sujeto es femenino. |
| «los elementos de tipo «arrow»» | La derivación en español mostraba el identificador interno del glifo. |
| El Laboratorio pintaba en el HTML del servidor el tiempo medido en Node | Error de hidratación, y además falso: la frase prometía el tiempo del navegador. |
| El pintado de tableros vivía en la web | El exportador no puede depender de Next. Pasa a `@are/render`, con una sola copia. |
| El tope de firma (R9) era una constante de la web | Pasa al motor (`signatureCap`), que lo comparten web y exportador. |
| **Lo cazó EPSO, no esta fase:** `arrow`, `cross` y `arc` salían con dos atributos `fill` | 30 de las 790 figuras del banco de `0bb87a4` no eran XML y ningún navegador las pintaba como imagen. Pasó todo: I31 contaba `<` y `>`, `validate` no parseaba y `--deep` regeneraba los mismos bytes rotos. Como HTML gana el primer atributo, así que en la web interna un arco con relleno salía relleno, contra lo que dice el modelo canónico. El renderizador decide ahora el relleno una sola vez con `isFillableKind`. `validate` y los tests exigen XML bien formado sobre todo el catálogo de glifos y atributos. El comprobador, sin dependencias, se contrastó con el parser estricto de .NET: coinciden en 1.430 de 1.430 documentos, incluidos 20 tipos de mutación. |

## 14.10 Fuera de esta fase

- **Descripción textual de las figuras**, por accesibilidad. Hoy el rótulo es neutro a propósito:
  una descripción generada debería validarse igual que la respuesta.
- **Exportar desde el banco revisado** en vez de generar desde semillas, para que la revisión
  humana de la web sea una puerta del banco EPSO.
- **Servidor MCP.** La CLI con salida JSON ya la puede usar cualquier agente con una terminal. Un
  MCP sería una capa fina sobre `run()`, útil sólo si hace falta llamarla desde un entorno sin
  shell.
