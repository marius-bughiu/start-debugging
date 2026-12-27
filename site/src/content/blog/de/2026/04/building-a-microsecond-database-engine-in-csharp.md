---
title: "Eine Datenbank-Engine mit Mikrosekunden-Latenz in C# bauen"
description: "Loic Baumanns Ziel für Typhon sind 1–2 µs pro Commit. C#-Beispiele zeigen Speicherlayout, Pufferzugriff und eine portable CRC32C-Prüfsumme für Datenbankseiten."
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
lang: "de"
translationOf: "2026/04/building-a-microsecond-database-engine-in-csharp"
translatedBy: "claude"
translationDate: 2026-04-25
---

Die Annahme, dass Hochleistungs-Datenbank-Engines C, C++ oder Rust erfordern, ist tief verwurzelt. Loic Baumanns [Typhon-Projekt](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) stellt das direkt in Frage: eine eingebettete ACID-Datenbank-Engine in C# geschrieben, die auf Transaktions-Commits in 1-2 Mikrosekunden abzielt. Das Projekt hat kürzlich [die Titelseite von Hacker News erreicht](https://news.ycombinator.com/item?id=47720060) und eine lebhafte Debatte darüber ausgelöst, was modernes .NET tatsächlich leisten kann.

## Das Performance-Toolkit in modernem C#

Baumann betont, wie wichtig Speicherlayout und Cache-Lokalität sind. Die folgenden Beispiele für .NET 10 lassen sich einzeln ausführen und veranschaulichen die Techniken unabhängig von Typhons Implementierung.

Eine `ref struct`-Instanz kann nicht auf den verwalteten Heap gelangen. Ihr `Span<byte>` kann aber auf ein Array auf dem Heap verweisen. Ein Schreibzugriff über den Span ändert das ursprüngliche Array, ohne es zu kopieren.

```csharp
using System;

byte[] page = new byte[64];
var tx = new TransactionContext { WriteBuffer = page, PageIndex = 0 };
tx.WriteBuffer[0] = 42;
tx.IsDirty = true;
Console.WriteLine(page[0]); // 42

ref struct TransactionContext
{
    public Span<byte> WriteBuffer;
    public int PageIndex;
    public bool IsDirty;
}
```

`GCHandle.Alloc` mit [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) fixiert die Adresse des Arrays. Der Garbage Collector kann weiterhin laufen, und das Fixieren kann seine Arbeit erschweren. Geben Sie das Handle mit `Free()` in einem `finally`-Block frei, sobald Sie die feste Adresse nicht mehr benötigen.

Das Feldlayout ist davon unabhängig. `LayoutKind.Explicit` legt hier die Offsets innerhalb des 64 Byte großen Seitenkopfs fest.

```csharp
using System;
using System.Runtime.InteropServices;

Console.WriteLine(Marshal.SizeOf<PageHeader>()); // 64

[Flags]
enum PageFlags : uint { None = 0, Dirty = 1 }

[StructLayout(LayoutKind.Explicit, Size = 64)]
struct PageHeader
{
    [FieldOffset(0)]  public long PageId;
    [FieldOffset(8)]  public long TransactionId;
    [FieldOffset(16)] public int RecordCount;
    [FieldOffset(20)] public PageFlags Flags;
}
```

## Hardware-Intrinsics für heiße Pfade

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) akzeptiert Daten vom Typ `byte`, `ushort` oder `uint`. Baumanns x64-Beispiel prüft `Sse42.X64.IsSupported`, bevor es [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) für `ulong` aufruft. Für eine portable, nicht kryptografische Prüfsumme überlässt [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0) die Wahl zwischen Hardwarebefehlen und Softwareimplementierung der .NET-Laufzeit.

```csharp
using System;
using System.Buffers.Binary;
using System.Numerics;

ReadOnlySpan<byte> page = "123456789"u8;
uint raw = UpdateCrc32C(0, page);
uint checksum = ~UpdateCrc32C(uint.MaxValue, page);
Console.WriteLine($"{raw:X8} {checksum:X8}"); // 58E3FA20 E3069283

static uint UpdateCrc32C(uint crc, ReadOnlySpan<byte> data)
{
    while (data.Length >= 8)
    {
        ulong word = BinaryPrimitives.ReadUInt64LittleEndian(data);
        crc = BitOperations.Crc32C(crc, word);
        data = data[8..];
    }

    foreach (byte value in data)
        crc = BitOperations.Crc32C(crc, value);

    return crc;
}
```

Beim Lesen im Little-Endian-Format landet das erste Byte in den niederwertigsten Bits. So verarbeitet die Funktion die Bytes auch bei einem nicht ausgerichteten Ausschnitt in der Reihenfolge, in der sie auf der Seite stehen. Nach der Schleife bleiben höchstens sieben Bytes übrig, die einzeln verarbeitet werden.

`raw` verwendet wie im früheren Beispiel den Startwert null ohne abschließendes XOR. Für `123456789` ergibt das `0x58E3FA20`. Die Standardvariante CRC32C (Castagnoli) beginnt mit `0xFFFFFFFF` und invertiert am Ende einmal alle Bits. Damit ergibt `123456789` den Wert `0xE3069283` und eine leere Eingabe null. Verwenden Sie beim Prüfen gespeicherter Werte die Konvention des Seitenformats.

## Disziplin zur Compilezeit erzwingen

Baumann beschreibt eigene Roslyn-Analyzer, die beim Kompilieren Kopien performancekritischer Strukturen und fehlende `Dispose()`-Aufrufe melden.

`where T : unmanaged` schließt verwaltete Referenzen in `T` aus. Die Einschränkung garantiert weder ein bestimmtes Binärlayout noch [Blittability](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types). So ist `bool` zwar ein nicht verwalteter Typ, beim standardmäßigen Interop-Marshalling wird der Wert aber konvertiert.

## Was das für .NET bedeutet

Baumann nennt 1–2 µs pro Commit als Ziel und berichtet über Benchmarks mit bestimmten Arbeitslasten aus der frühen Alpha-Phase. Die Beispiele hier messen keine Transaktionslatenz.

Der [vollständige Artikel](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) ist wegen der architektonischen Details und Benchmarks lesenswert.
