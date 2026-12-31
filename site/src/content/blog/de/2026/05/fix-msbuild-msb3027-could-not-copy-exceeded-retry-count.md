---
title: "Fix: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed"
description: "MSB3027 bedeutet, dass MSBuild alle Kopierversuche ausgeschöpft hat. Prüfen Sie die Pfade und die Systemmeldung auf Sperren und Schreibfehler."
pubDate: 2026-05-11
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "csproj"
lang: "de"
translationOf: "2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count"
translatedBy: "claude"
translationDate: 2026-05-11
---

MSB3027 bedeutet, dass MSBuild beim Kopieren einer Datei alle Wiederholungsversuche ausgeschöpft hat. Suchen Sie in der Buildausgabe nach **Quelle, Ziel und Betriebssystemmeldung** für diesen Kopiervorgang. Wenn laut Meldung `out` bereits existiert, prüfen Sie, ob eine Datei den Platz des Verzeichnisses belegt. Dann genügt es oft, den Ausgabepfad zu korrigieren.

## Welche Meldung erklärt den Fehler?

Achten Sie darauf, dass das Projekt und beide Pfade übereinstimmen. Bei parallelen Builds können sich die Meldungen verschiedener Kopiervorgänge abwechseln.

- [MSB3026](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3026) ist eine Warnung, die den nächsten Versuch und die Wartezeit ankündigt. Ob die Kopie gelingt, ist noch offen.
- [MSB3027](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3027) meldet, dass auch der letzte Versuch fehlgeschlagen ist. `Exceeded retry count of 10` steht für einen ersten Versuch und zehn weitere Versuche für diese Datei.
- [MSB3021](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3021) meldet einen Kopierfehler und enthält meist die Systemmeldung. Der Fehler kann auch bei einem aktuellen SDK allein auftreten.

## Was sollten Sie vor dem nächsten Build prüfen?

- **Datei unter Windows in Gebrauch.** Nennt die Meldung einen Prozess, prüfen Sie dessen PID und den vollständigen Dateipfad zum Fehlerzeitpunkt. Suchen Sie in [Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer) unter den offenen Handles und geladenen DLLs nach dem Dateinamen. Ein Treffer allein belegt noch nicht, dass der Prozess den Schreibzugriff verhindert hat. Warten Sie bei Ihrer eigenen Debugsitzung, bis sie regulär endet. Lassen Sie unbekannte Prozesse und Handles unangetastet.
- **Pfad bereits vorhanden oder nicht gefunden.** Prüfen Sie, ob die Quelldatei existiert und alle bereits vorhandenen Pfadbestandteile vor dem Zieldateinamen Verzeichnisse sind. Belegt eine Datei einen dieser Namen, korrigieren Sie den Ausgabepfad. Schreiben zwei Builds an denselben vollständigen Pfad, verwenden Sie getrennte Ausgabeverzeichnisse oder führen Sie die Schreibvorgänge nacheinander aus.
- **Zugriff verweigert.** Prüfen Sie die Rechte des Buildkontos an Quelle und Ziel sowie den Schreibschutz der Dateien. Wählen Sie ein zugelassenes Ausgabeverzeichnis, in das das Konto schreiben darf. Vermuten Sie eine Sicherheitssoftware als Ursache, vergleichen Sie deren Ereignisse mit Pfad und Zeitpunkt des Fehlers. Lassen Sie den Schutz aktiviert und ziehen Sie bei Bedarf die Administration hinzu.
- **Datenträger voll oder Netzwerkfreigabe nicht erreichbar.** Prüfen Sie freien Speicherplatz und Kontingent auf dem Ziellaufwerk oder den Zugriff des Buildkontos auf die Freigabe. Stellen Sie den Zugriff wieder her oder wählen Sie ein Ziel mit ausreichend Platz.

Erstellen Sie das betroffene Projekt erneut und prüfen Sie die Datei am erwarteten Pfad. Falls der Build gelingt, die veröffentlichte Anwendung aber eine Assembly nicht findet, [prüfen Sie den Veröffentlichungsordner und die Abhängigkeiten](/de/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

## Wie viele Versuche unternimmt MSBuild?

Bei einem Fehler, der einen erneuten Versuch zulässt, erlaubt die [Schleife in `Copy`](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L991-L1115) pro Datei bis zu `1 + Retries` Versuche. `RetryDelayMilliseconds` legt die Pause vor jeder Wiederholung fest. Zehn Pausen von je 1.000 ms ergeben rund zehn Sekunden Wartezeit zuzüglich der Zeit für Ein- und Ausgabe. Der Build kann länger dauern. Bei manchen Fehlern entfällt jeder weitere Versuch.

Die [Dokumentation der Aufgabe](https://learn.microsoft.com/en-us/visualstudio/msbuild/copy-task) nennt null als Standardwert für `Retries`. Im [MSBuild-Quellcode](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L114-L130) stehen als Anfangswerte 10 Wiederholungen und 1.000 ms Wartezeit. Unter macOS arm64 mit den .NET SDKs 10.0.301, 10.0.302, 10.0.403 und 11.0.100 meldeten sowohl ein direkter Aufruf von `Copy` ohne diese Parameter als auch ein SDK-Projekt mit `CopyToOutputDirectory="Always"` zehn Wiederholungen mit je 1.000 ms Pause.

Prüfen Sie das Target, das `Copy` aufruft. [Das SDK-Target für die Ausgabedateien](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Microsoft.Common.CurrentVersion.targets#L5516-L5533) übergibt `CopyRetryCount` und `CopyRetryDelayMilliseconds` an die Aufgabe. Im Testprojekt ergab die Auswertung beider Eigenschaften jeweils eine leere Zeichenfolge. Ein eigenes Target kann die Eigenschaften ignorieren. Setzen Sie nur bei nachweislich vorübergehenden Fehlern eine niedrige, explizite Grenze. Eine Erhöhung für das gesamte Repository kann konkurrierende Schreibzugriffe verdecken.

## Den Fehler ohne Dateisperre reproduzieren

Legen Sie in einem neuen temporären Verzeichnis zwei gewöhnliche Textdateien namens `input.txt` und `out` an (letztere ohne Erweiterung). Speichern Sie den folgenden Inhalt daneben als `Copy.proj`.

```xml
<Project>
  <Target Name="Probe">
    <Copy SourceFiles="input.txt" DestinationFiles="out/result.txt"
          Retries="$(CopyRetryCount)"
          RetryDelayMilliseconds="$(CopyRetryDelayMilliseconds)" />
  </Target>
</Project>
```

Führen Sie diesen Befehl im Testverzeichnis aus. Für diese Kopie sind damit höchstens drei Versuche und insgesamt bis zu 200 ms an geplanten Wartezeiten vorgesehen.

```text
dotnet msbuild Copy.proj -nologo -p:CopyRetryCount=2 -p:CopyRetryDelayMilliseconds=100
```

Bei den getesteten SDKs kündigte MSB3026 die Wiederholungen 1 und 2 mit je 100 ms Pause an. Darauf folgten MSB3027 und MSB3021. Den entscheidenden Hinweis lieferte die letzte Meldung mit `The file '…/out' already exists`. Mit `CopyRetryCount=0` blieb es beim ersten Versuch und es erschien nur MSB3021.

Verwenden Sie für diesen Test `DestinationFiles="out/result.txt"`. Mit `DestinationFolder="out"` erkannte `Copy`, dass am Pfad des Zielverzeichnisses eine Datei lag, und meldete sofort MSB3021, obwohl zwei Wiederholungen konfiguriert waren.

Benennen Sie nur die Testdatei `out` in `note.txt` um und wiederholen Sie den ursprünglichen Befehl. Jetzt gelingt die Kopie und `out/result.txt` hat denselben Inhalt wie `input.txt`.
