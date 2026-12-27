---
title: "Exporta tus conversaciones de Claude Code a PDF con jsonl-to-pdf"
description: "Convierte un archivo JSONL de Claude Code en un PDF local con jsonl-to-pdf. Prueba con dos mensajes ficticios y comprueba qué datos pueden quedar visibles."
pubDate: 2026-04-29
tags:
  - "claude-code"
  - "ai-agents"
  - "cli"
  - "pdf"
lang: "es"
translationOf: "2026/04/export-claude-code-conversations-to-pdf-with-jsonl-to-pdf"
translatedBy: "claude"
translationDate: 2026-04-29
---

`jsonl-to-pdf convert` convierte una conversación local de Claude Code en un PDF. Una sesión real puede incluir salidas de terminal, capturas de pantalla y datos de otras personas. Mantén en privado las exportaciones completas y limita el acceso interno a quienes tengan permiso para leer el original. **Usa sesiones ficticias para los ejemplos públicos.**

## Crea tu primer PDF con dos mensajes

En una carpeta nueva y vacía, guarda estas dos líneas en `demo.jsonl`. Cada objeto JSON debe ocupar una sola línea. No necesitas un historial de Claude Code.

```text
{"type":"user","sessionId":"demo","message":{"role":"user","content":"What changed?"}}
{"type":"assistant","sessionId":"demo","message":{"role":"assistant","content":"Only the heading."}}
```

Ejecuta el comando en esa carpeta. Si tienes Node.js 18 o posterior y npm, pero no has instalado la CLI, sustituye `jsonl-to-pdf` por `npx jsonl-to-pdf@1.0.3` en los ejemplos de conversión. La primera ejecución puede descargar el paquete de npm ([metadatos de la versión 1.0.3](https://registry.npmjs.org/jsonl-to-pdf/1.0.3)). **Elige un nombre de salida nuevo cada vez.** La versión 1.0.3 de npm puede sobrescribir archivos existentes.

```bash
jsonl-to-pdf convert demo.jsonl -o local.pdf
```

Abre `local.pdf`. Deberías ver «What changed?» y «Only the heading.» en una página. Para convertir un archivo existente en privado, sustituye `demo.jsonl` por su ruta y elige otro nombre de salida.

## Dónde guarda Claude Code tus conversaciones

De forma predeterminada, Claude Code guarda las sesiones en `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`. En el nombre de la carpeta del proyecto, los separadores de ruta se sustituyen por `-`. Por ejemplo, `/work/demo` se convierte en `-work-demo`. Cada línea contiene un objeto JSON que puede incluir metadatos de la sesión.

Las sesiones de los subagentes pueden estar junto al archivo principal, en `<session-id>/subagents/`. Si ejecutas `jsonl-to-pdf` sin argumentos, se abre un selector local. Un nombre de archivo derivado del título de la sesión puede revelar la tarea. Usa `convert` con `-o` para elegir un nombre neutro.

Busca una sesión con `list` o usa `list --json` para procesar la lista en un script. Ambas salidas pueden mostrar rutas locales. Evita que aparezcan en registros públicos.

```bash
jsonl-to-pdf list
jsonl-to-pdf list --json
```

## Qué termina en el PDF

Además de los mensajes, una exportación completa puede incluir bloques de razonamiento, argumentos y resultados de herramientas, imágenes y sesiones de subagentes. Consulta el JSONL original si falta algo o aparecen caracteres ilegibles. Añade `--dark` para obtener un fondo oscuro.

```bash
jsonl-to-pdf convert demo.jsonl -o dark.pdf --dark
```

## Subagentes en línea o como apéndice

Por defecto, las conversaciones de los subagentes aparecen junto a las llamadas a herramientas que las iniciaron. Usa `appendix` para leer primero la conversación principal. Ambas opciones pueden incluir el mismo contenido privado. El ejemplo de dos mensajes no tiene sesiones de subagentes que mover.

```bash
jsonl-to-pdf convert demo.jsonl -o inline.pdf --subagents-mode inline
jsonl-to-pdf convert demo.jsonl -o appendix.pdf --subagents-mode appendix
```

La versión 1.0.3 de npm puede ignorar `--no-subagents` y `--no-thinking`. Aunque una versión omita una sesión de un subagente, el diálogo principal puede citar su salida.

El siguiente ejemplo se aplica **solo a la CLI compilada a partir de ac3d4df**. Omite las sesiones de los subagentes y los bloques de razonamiento. Las llamadas y los resultados de herramientas de la conversación principal pueden seguir apareciendo.

```bash
jsonl-to-pdf convert demo.jsonl -o parent.pdf --no-subagents --no-thinking
```

## Qué queda visible al compactar y enmascarar

`--compact` oculta los bloques de razonamiento y acorta las entradas y salidas largas de las herramientas. Las líneas visibles aún pueden incluir datos privados.

`--redact` enmascara los patrones que reconoce. Puede pasar por alto datos personales y rutas en el texto. Revisa también las imágenes, las salidas de herramientas, las sesiones de los subagentes, los títulos, las propiedades del PDF y los nombres de archivo. **Ninguna de estas dos copias locales queda lista para enviar sin revisión.**

```bash
jsonl-to-pdf convert demo.jsonl -o compact.pdf --compact --redact
jsonl-to-pdf convert demo.jsonl -o masked.pdf --redact
```

## Comprueba si puedes generar un extracto de solo texto

La [CLI compilada a partir de ac3d4df](https://github.com/marius-bughiu/jsonl-to-pdf/blob/ac3d4df37fae73edc1001e8fddcbe167a2b75ef9/README.md#review-a-text-only-excerpt-before-sharing) admite `review`. La versión 1.0.3 de npm carece de ese comando. Ambas indican `1.0.3`, así que comprueba la CLI exacta que vas a usar.

```bash
jsonl-to-pdf --help
jsonl-to-pdf review --help
```

1. En el primer resultado, busca `review` en **COMMANDS**.
2. En el segundo, **USAGE** debe indicar `jsonl-to-pdf review` y `--output` debe llevar la marca **(required)**.

**Si falla alguna comprobación, detente.** En la versión 1.0.3 de npm, el segundo comando termina correctamente pero muestra la ayuda de `convert`. No lo sustituyas por una exportación completa ni pruebes `convert --review`. Las versiones antiguas pueden ignorar opciones desconocidas sin avisar.

Si ambas comprobaciones pasan, indica una ruta de salida nueva para `review`.

```bash
jsonl-to-pdf review demo.jsonl --output excerpt.pdf
```

El extracto conserva solo el texto del usuario y del asistente en la conversación principal y enmascara los patrones reconocidos. Omite las llamadas y los resultados de herramientas, los bloques de razonamiento, las imágenes, las sesiones de los subagentes y los metadatos de origen. Un mensaje aún puede citar un registro privado. **Antes de compartirlo con autorización, lee cada página y revisa el nombre del archivo y las propiedades del PDF.** Consulta el original si faltan caracteres o aparece `◊` en su lugar.

## Impresión y archivos privados

Para imprimir, abre el PDF guardado en un lector local. En la versión 1.0.3 de npm, `-o -` guarda el PDF en disco y muestra la ruta. Si rediriges esa salida a una impresora, solo llegará la ruta.

**Archivo interno opcional en CI.** En una [tarea programada de Claude Code](/es/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/), deja desactivadas las subidas automáticas por defecto. Antes de subir una transcripción real, confirma que tienes autorización, quién puede descargar el artefacto o leer los registros y cuánto tiempo se conserva cada uno. Si hay dudas, mantén el archivo en local.

La [guía de CLAUDE.md](/es/2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour/) explica cómo documentar las reglas de un proyecto. Aplica los permisos y los plazos de conservación en el propio sistema de archivo.
