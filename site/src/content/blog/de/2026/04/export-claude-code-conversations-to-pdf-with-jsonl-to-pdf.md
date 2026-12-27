---
title: "Claude Code Konversationen mit jsonl-to-pdf als PDF exportieren"
description: "Mit jsonl-to-pdf eine Claude-Code-Sitzung lokal als PDF speichern. Zwei erfundene Nachrichten zeigen den Ablauf und die Grenzen der Maskierung."
pubDate: 2026-04-29
tags:
  - "claude-code"
  - "ai-agents"
  - "cli"
  - "pdf"
lang: "de"
translationOf: "2026/04/export-claude-code-conversations-to-pdf-with-jsonl-to-pdf"
translatedBy: "claude"
translationDate: 2026-04-29
---

`jsonl-to-pdf convert` erstellt aus einer lokalen Claude-Code-Sitzung ein PDF. Echte Sitzungen können Terminalausgaben, Screenshots und Daten anderer Personen enthalten. Halten Sie vollständige Exporte privat und beschränken Sie den internen Zugriff auf Personen, die das Original lesen dürfen. **Verwenden Sie für öffentliche Beispiele erfundene Sitzungen.**

## Das erste PDF aus zwei Nachrichten erstellen

Speichern Sie diese beiden Zeilen in einem neuen, leeren Ordner als `demo.jsonl`. Jedes JSON-Objekt muss in einer eigenen Zeile stehen. Sie brauchen dafür keinen Claude-Code-Verlauf.

```text
{"type":"user","sessionId":"demo","message":{"role":"user","content":"What changed?"}}
{"type":"assistant","sessionId":"demo","message":{"role":"assistant","content":"Only the heading."}}
```

Führen Sie den Befehl in diesem Ordner aus. Wenn Sie Node.js ab Version 18 und npm haben, aber die CLI nicht installiert ist, ersetzen Sie in den Konvertierungsbeispielen `jsonl-to-pdf` durch `npx jsonl-to-pdf@1.0.3`. Beim ersten Aufruf lädt npx gegebenenfalls das Paket von npm herunter ([Metadaten zu 1.0.3](https://registry.npmjs.org/jsonl-to-pdf/1.0.3)). **Wählen Sie für jede Ausgabe einen neuen Dateinamen.** Version 1.0.3 aus npm kann vorhandene Dateien überschreiben.

```bash
jsonl-to-pdf convert demo.jsonl -o local.pdf
```

Öffnen Sie `local.pdf`. Auf einer Seite sollten „What changed?“ und „Only the heading.“ stehen. Für den privaten Export einer vorhandenen Datei ersetzen Sie `demo.jsonl` durch deren Pfad und wählen einen anderen Ausgabedateinamen.

## Wo Claude Code Ihre Konversationen ablegt

Standardmäßig speichert Claude Code Sitzungen unter `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`. Im Namen des Projektordners werden Pfadtrennzeichen durch `-` ersetzt. Aus `/work/demo` wird beispielsweise `-work-demo`. Jede Zeile enthält ein JSON-Objekt, das auch Sitzungsmetadaten enthalten kann.

Sitzungen von Sub-Agents können neben der Hauptdatei unter `<session-id>/subagents/` liegen. `jsonl-to-pdf` ohne Argumente öffnet eine lokale Auswahl. Schon ein aus dem Sitzungstitel erzeugter Dateiname kann die Aufgabe verraten. Mit `convert` und `-o` wählen Sie selbst einen neutralen Namen.

Mit `list` finden Sie eine Sitzung, mit `list --json` erhalten Sie die Daten für ein Skript. Beide Ausgaben können lokale Pfade enthalten. Übernehmen Sie die Liste nicht in öffentliche Protokolle.

```bash
jsonl-to-pdf list
jsonl-to-pdf list --json
```

## Was im PDF landet

Neben den Nachrichten kann ein vollständiger Export Thinking-Blöcke, Tool-Argumente und -Ergebnisse, Bilder und Sitzungen von Sub-Agents enthalten. Prüfen Sie die ursprüngliche JSONL-Datei, falls Zeichen fehlen oder falsch dargestellt werden. Für einen dunklen Hintergrund verwenden Sie `--dark`.

```bash
jsonl-to-pdf convert demo.jsonl -o dark.pdf --dark
```

## Sub-Agents inline oder als Anhang

Standardmäßig erscheinen verknüpfte Sitzungen von Sub-Agents direkt beim auslösenden Tool-Aufruf. Mit `appendix` lesen Sie zuerst den Hauptdialog. Beide Varianten können dieselben vertraulichen Inhalte enthalten. Im Beispiel mit zwei Nachrichten gibt es keine untergeordneten Sitzungen zu verschieben.

```bash
jsonl-to-pdf convert demo.jsonl -o inline.pdf --subagents-mode inline
jsonl-to-pdf convert demo.jsonl -o appendix.pdf --subagents-mode appendix
```

Version 1.0.3 aus npm kann `--no-subagents` und `--no-thinking` ignorieren. Auch wenn eine Version eine untergeordnete Sitzung auslässt, kann der Hauptdialog deren Ausgabe zitieren.

Das folgende Beispiel gilt **nur für die aus dem Quellstand ac3d4df gebaute CLI**. Es lässt Sitzungen von Sub-Agents und Thinking-Blöcke aus. Tool-Aufrufe und Ergebnisse des Hauptdialogs können weiterhin sichtbar sein.

```bash
jsonl-to-pdf convert demo.jsonl -o parent.pdf --no-subagents --no-thinking
```

## Was nach dem Kürzen und Maskieren sichtbar bleibt

`--compact` blendet Thinking-Blöcke aus und kürzt lange Ein- und Ausgaben von Tools. Auch die sichtbaren Zeilen können vertrauliche Daten enthalten.

`--redact` maskiert erkannte Muster. Persönliche Angaben und Pfade im Text können sichtbar bleiben. Prüfen Sie auch Bilder, Tool-Ausgaben, Sitzungen von Sub-Agents, Titel, PDF-Eigenschaften und Dateinamen. **Keine der beiden lokalen Kopien ist damit automatisch für den Versand geeignet.**

```bash
jsonl-to-pdf convert demo.jsonl -o compact.pdf --compact --redact
jsonl-to-pdf convert demo.jsonl -o masked.pdf --redact
```

## Prüfen, ob ein reiner Textauszug möglich ist

Die [aus dem Quellstand ac3d4df gebaute CLI](https://github.com/marius-bughiu/jsonl-to-pdf/blob/ac3d4df37fae73edc1001e8fddcbe167a2b75ef9/README.md#review-a-text-only-excerpt-before-sharing) unterstützt `review`. In Version 1.0.3 aus npm fehlt der Befehl. Beide melden `1.0.3`. Prüfen Sie deshalb genau die CLI, die Sie für den Export verwenden wollen.

```bash
jsonl-to-pdf --help
jsonl-to-pdf review --help
```

1. Suchen Sie in der ersten Ausgabe unter **COMMANDS** nach `review`.
2. In der zweiten Ausgabe muss unter **USAGE** der Befehl `jsonl-to-pdf review` stehen und `--output` als **(required)** gekennzeichnet sein.

**Brechen Sie ab, wenn eine der Prüfungen fehlschlägt.** Bei Version 1.0.3 aus npm endet der zweite Befehl erfolgreich, zeigt aber die Hilfe zu `convert` an. Verwenden Sie weder einen vollständigen Export als Ersatz noch `convert --review`. Ältere Versionen können unbekannte Optionen ohne Warnung ignorieren.

Wenn beide Prüfungen erfolgreich waren, geben Sie für `review` einen neuen Ausgabepfad an.

```bash
jsonl-to-pdf review demo.jsonl --output excerpt.pdf
```

Der Auszug enthält nur die Texte von Benutzer und Assistent im Hauptdialog und maskiert erkannte Muster. Tool-Aufrufe und -Ergebnisse, Thinking-Blöcke, Bilder, untergeordnete Sitzungen und Metadaten der Quelldatei entfallen. Eine Nachricht kann trotzdem ein vertrauliches Protokoll zitieren. **Lesen Sie vor jeder genehmigten Weitergabe alle Seiten und prüfen Sie Dateinamen und PDF-Eigenschaften.** Vergleichen Sie fehlende oder durch `◊` ersetzte Zeichen mit dem Original.

## Drucken und privat archivieren

Öffnen Sie die gespeicherte Datei zum Drucken in einem lokalen PDF-Reader. Bei Version 1.0.3 aus npm speichert `-o -` das PDF auf der Festplatte und gibt den Pfad aus. Eine Pipe zum Drucker überträgt dann nur den Pfad.

**Optionales internes CI-Archiv.** Lassen Sie bei einer [geplanten Claude-Code-Aufgabe](/de/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/) automatische Uploads standardmäßig deaktiviert. Klären Sie vor dem Hochladen eines echten Dialogs die Freigabe, die Zugriffsrechte auf Artefakt und Protokolle sowie die jeweilige Aufbewahrungsdauer. Bleibt etwas unklar, behalten Sie die Datei lokal.

Der [Leitfaden zu CLAUDE.md](/de/2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour/) zeigt, wie Sie Projektregeln dokumentieren. Setzen Sie Zugriffsrechte und Aufbewahrungsfristen im Archiv selbst durch.
