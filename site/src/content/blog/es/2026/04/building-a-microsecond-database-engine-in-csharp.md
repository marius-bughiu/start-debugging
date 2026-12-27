---
title: "Construyendo un motor de base de datos de latencia de microsegundos en C#"
description: "El objetivo de Loic Baumann para Typhon es de 1–2 µs por commit. Los ejemplos en C# muestran el acceso a búferes y un cálculo portable de CRC32C."
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
lang: "es"
translationOf: "2026/04/building-a-microsecond-database-engine-in-csharp"
translatedBy: "claude"
translationDate: 2026-04-25
---

La suposición de que los motores de base de datos de alto rendimiento requieren C, C++ o Rust está profundamente arraigada. El [proyecto Typhon](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) de Loic Baumann la desafía directamente: un motor de base de datos ACID embebido escrito en C#, apuntando a commits transaccionales de 1-2 microsegundos. El proyecto recientemente [llegó a la portada de Hacker News](https://news.ycombinator.com/item?id=47720060), provocando un debate animado sobre lo que .NET moderno puede hacer realmente.

## El kit de herramientas de rendimiento en C# moderno

Baumann destaca la importancia de la disposición en memoria y la localidad de los datos en caché. Los siguientes ejemplos para .NET 10 se pueden ejecutar por separado e ilustran las técnicas de forma independiente de la implementación de Typhon.

Una instancia de `ref struct` no puede escapar al montón administrado. Su `Span<byte>` sí puede apuntar a un array del montón. Al escribir a través del span se modifica el array original sin copiarlo.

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

`GCHandle.Alloc` con [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) fija la dirección del array. El recolector de basura puede seguir ejecutándose y la fijación puede dificultar su trabajo. Libera el identificador con `Free()` en un bloque `finally` en cuanto dejes de necesitar una dirección fija.

La disposición de los campos se define por separado. Aquí `LayoutKind.Explicit` fija los desplazamientos dentro de una cabecera de página de 64 bytes.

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

## Intrínsecos de hardware para rutas calientes

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) acepta datos de tipo `byte`, `ushort` o `uint`. El ejemplo para x64 de Baumann comprueba `Sse42.X64.IsSupported` antes de usar [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) con datos de tipo `ulong`. Para calcular una suma de comprobación portable y no criptográfica, [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0) deja que .NET elija entre instrucciones de hardware y una implementación por software.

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

Cada lectura en orden little-endian coloca el primer byte en los bits menos significativos. Así se procesan los bytes en el orden de la página, incluso si el segmento empieza en una dirección no alineada. Tras el bucle quedan como máximo siete bytes, que se procesan de uno en uno.

`raw` empieza en cero y omite el XOR final, como en el ejemplo anterior. Para `123456789` da `0x58E3FA20`. El CRC32C estándar (Castagnoli) empieza en `0xFFFFFFFF` e invierte todos los bits una sola vez al final. El resultado es `0xE3069283` para `123456789` y cero para una entrada vacía. Al comprobar valores almacenados, usa la convención del formato de página.

## Forzando la disciplina en tiempo de compilación

Baumann describe analizadores personalizados de Roslyn que detectan en tiempo de compilación copias de estructuras críticas para el rendimiento y llamadas omitidas a `Dispose()`.

`where T : unmanaged` impide que `T` contenga referencias administradas. No garantiza una disposición binaria concreta ni [que sea blittable](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types). Por ejemplo, `bool` es un tipo no administrado que requiere conversión con el marshalling predeterminado de interoperabilidad.

## Lo que esto significa para .NET

Baumann fija un objetivo de 1–2 µs por commit y presenta resultados de una versión alfa temprana para cargas de trabajo concretas. Estos ejemplos no miden la latencia de las transacciones.

El [análisis completo](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) vale la pena leerlo por los detalles arquitectónicos y los benchmarks.
