---
title: "Создание движка базы данных с микросекундной задержкой на C#"
description: "Цель Лоика Бауманна для Typhon — 1–2 мкс на коммит. Примеры на C# показывают работу с буферами, раскладку полей и переносимый расчёт CRC32C для страницы."
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
lang: "ru"
translationOf: "2026/04/building-a-microsecond-database-engine-in-csharp"
translatedBy: "claude"
translationDate: 2026-04-25
---

Предположение, что высокопроизводительные движки баз данных требуют C, C++ или Rust, глубоко укоренилось. [Проект Typhon](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) Лоика Бауманна бросает этому прямой вызов: встраиваемый ACID-движок базы данных, написанный на C#, нацеленный на транзакционные коммиты за 1-2 микросекунды. Проект недавно [попал на главную страницу Hacker News](https://news.ycombinator.com/item?id=47720060), вызвав оживлённую дискуссию о том, что современный .NET действительно может делать.

## Инструментарий производительности в современном C#

Бауманн подчёркивает важность расположения данных в памяти и локальности обращений к ним. Эти приёмы показаны на отдельных примерах для .NET 10, независимых от реализации Typhon.

Экземпляр `ref struct` не может попасть в управляемую кучу. При этом его поле `Span<byte>` может ссылаться на массив в куче. Запись через этот срез меняет исходный массив без копирования.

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

`GCHandle.Alloc` с параметром [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) закрепляет массив по определённому адресу. Сборщик мусора по-прежнему может запускаться, а закрепление может снизить эффективность его работы. Как только фиксированный адрес больше не нужен, освободите дескриптор вызовом `Free()` в блоке `finally`.

Расположение полей задаётся отдельно. Здесь `LayoutKind.Explicit` фиксирует смещения полей внутри 64-байтового заголовка страницы.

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

## Аппаратные интринсики для горячих путей

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) принимает данные типа `byte`, `ushort` или `uint`. В примере для x64 Бауманн проверяет `Sse42.X64.IsSupported` перед вызовом [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) для данных типа `ulong`. Для переносимого расчёта некриптографической контрольной суммы подходит [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0). Среда .NET сама выбирает между аппаратными инструкциями и программной реализацией.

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

При чтении в порядке little-endian первый байт попадает в младшие биты числа. Поэтому байты обрабатываются в порядке их расположения на странице, даже если срез начинается с невыровненного адреса. После цикла остаётся не более семи байтов, которые обрабатываются по одному.

Для `raw`, как и в прежнем примере, начальное значение равно нулю, а финальная операция XOR пропускается. Для `123456789` получается `0x58E3FA20`. Стандартный CRC32C (Castagnoli) начинается с `0xFFFFFFFF`, а в конце все биты инвертируются один раз. Для `123456789` получается `0xE3069283`, для пустого ввода — ноль. При проверке сохранённых значений следуйте соглашению, принятому в формате страницы.

## Принуждение дисциплины во время компиляции

Бауманн описывает собственные анализаторы Roslyn, которые при компиляции выявляют копирование критичных для производительности структур и пропущенные вызовы `Dispose()`.

Ограничение `where T : unmanaged` исключает управляемые ссылки в `T`. Оно не гарантирует ни конкретной раскладки в памяти, ни того, что тип будет [blittable](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types). Например, `bool` — неуправляемый тип, но при стандартном маршалинге он требует преобразования.

## Что это значит для .NET

Бауманн ставит цель в 1–2 мкс на коммит и приводит результаты тестов ранней альфа-версии при конкретных нагрузках. В этих примерах задержка транзакций не измеряется.

[Полный материал](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) стоит прочитать ради архитектурных деталей и бенчмарков.
