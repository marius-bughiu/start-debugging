---
title: "Was ist der Unterschied zwischen einem Megabyte (MB) und einem Mebibyte (MiB)?"
description: "1 MB sind 1.000.000 Byte, 1 MiB sind 1.048.576 Byte. So rechnen Sie in beide Richtungen um, prüfen ein Uploadlimit von 10 MB und zählen UTF-8-Bytes in C#."
pubDate: 2020-08-07
updatedDate: 2026-12-28
tags:
  - "technology"
lang: "de"
translationOf: "2020/08/mib-vs-mb"
translatedBy: "claude"
translationDate: 2026-05-01
---
**1 MB (Megabyte) entspricht 1.000.000 Byte, 1 MiB (Mebibyte) entspricht 1.048.576 Byte.** Ein MiB umfasst damit 48.576 Byte oder rund 4,86 % mehr als ein MB.

Beim [Megabyte](/de/2023/08/what-does-megabyte-mean/) steht der dezimale Vorsatz *Mega* für 10⁶. Der binäre Vorsatz *Mebi* steht für 2²⁰. Dieselbe [Unterscheidung zwischen dezimalen und binären Vorsätzen](https://physics.nist.gov/cuu/Units/binary.html) gilt für Kilobyte (kB) und Kibibyte (KiB).

| Dezimal | Binär |
| --- | --- |
| 1 kB = 1.000 B | 1 KiB = 1.024 B |
| 1 MB = 1.000 kB | 1 MiB = 1.024 KiB |

Das große **B** steht für Byte. Ein Byte besteht aus acht Bit. Daher entspricht 1 MB genau 8 Megabit (8 Mbit).

## MB in MiB umrechnen und umgekehrt

Es gilt exakt **1 MiB = 1,048576 MB**. In der Gegenrichtung ergibt sich gerundet **1 MB ≈ 0,953674 MiB**.

- **MB in MiB** – Teilen Sie durch 1,048576. Zum Beispiel sind 10 MB genau 10.000.000 Byte. Teilen Sie diese Bytezahl durch 1.048.576, erhalten Sie rund **9,54 MiB**.
- **MiB in MB** – Multiplizieren Sie mit 1,048576. Eine Datei mit 10 MiB enthält 10 × 1.048.576 = 10.485.760 Byte, also genau **10,48576 MB**.

Angenommen, ein Formular erlaubt Uploads bis **10 MB (10.000.000 Byte)** pro Datei. Die Datei mit 10 MiB überschreitet das Limit um **485.760 Byte**. Vergleichen Sie die genauen Bytezahlen und runden Sie erst für die Anzeige. Bei zwei Nachkommastellen erscheint selbst eine Datei mit 10.000.001 Byte als 10,00 MB.

## 1.000 und 1.024 Byte in C# zählen

Verwenden Sie den folgenden Code als Inhalt von `Program.cs` in einem neuen .NET-Konsolenprojekt und führen Sie `dotnet run` aus. [GetByteCount](https://learn.microsoft.com/en-us/dotnet/api/system.text.encoding.getbytecount?view=net-10.0) ermittelt im Arbeitsspeicher, wie viele Byte die Codierung jeder Zeichenfolge benötigt. Das Beispiel schreibt nur auf die Konsole.

```csharp
using System;
using System.Text;

void Show(char c, int n)
{
    string s = new(c, n);
    int size = Encoding.UTF8
        .GetByteCount(s);
    Console.WriteLine(size);
}

Show('A', 1000); // 1000
Show('A', 1024); // 1024
Show('é', 1000); // 2000
```

In UTF-8 belegt das ASCII-Zeichen `A` ein Byte. 1.000 Wiederholungen ergeben 1 kB, 1.024 ergeben 1 KiB. Ein `é` (U+00E9) belegt zwei Byte, also ergeben 1.000 Wiederholungen 2.000 Byte. In .NET zählt `string.Length` die UTF-16-Codeeinheiten und liefert sowohl für die erste als auch für die letzte Zeichenfolge den Wert 1.000.

Die Zeichenfolgen enthalten weder Zeilenumbruch noch Byte Order Mark (BOM). Fügt ein Editor am Ende einen Zeilenumbruch ein, kommt in UTF-8 bei LF ein Byte hinzu, bei CRLF sind es zwei. Eine UTF-8-BOM belegt drei zusätzliche Byte.

## Warum steht im Screenshot 1.00 KB?

![Windows-Dateieigenschaften mit 1.00 KB (1.024 Byte) unter Size und 4.00 KB (4.096 Byte) unter Size on disk](/wp-content/uploads/2020/08/image-2.png)

In diesem Windows-Dialog gibt **Size** die logische Dateigröße an. Hier steht `1.00 KB` für 1.024 Byte, also genau 1 KiB oder 1,024 kB. Bei einer mehrdeutigen Anzeige hilft die Bytezahl in Klammern.

Unter **Size on disk** sehen Sie die 4.096 Byte (4 KiB), die das Dateisystem für diese Datei reserviert hat. Ein Dateisystem kann Speicherplatz in ganzen Blöcken zuweisen. Der ungenutzte Platz gehört nicht zum Dateiinhalt und wird beim Upload nicht mit übertragen.
