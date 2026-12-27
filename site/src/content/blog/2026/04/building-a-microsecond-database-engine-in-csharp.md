---
title: "Building a Microsecond-Latency Database Engine in C#"
description: "Loic Baumann's Typhon targets 1–2 microsecond transaction commits. Explore C# buffer views, explicit memory layout and a portable CRC32C page checksum."
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
---

The assumption that high-performance database engines require C, C++, or Rust is deeply ingrained. Loic Baumann's [Typhon project](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) challenges that directly: an embedded ACID database engine written in C#, targeting 1-2 microsecond transaction commits. The project recently [hit the front page of Hacker News](https://news.ycombinator.com/item?id=47720060), sparking a lively debate about what modern .NET can actually do.

## The Performance Toolkit in Modern C#

Baumann emphasizes memory layout and cache locality. The following .NET 10 console programs illustrate these techniques with synthetic data. Each runs on its own.

For the buffer-view part of that toolkit, [how `Span<T>` avoids allocations and copies](/2026/06/what-is-span-and-when-does-it-make-my-code-faster/) explains the mechanics and the cases where it does not improve performance.

A `ref struct` can’t escape to the managed heap. Its `Span<byte>` can still refer to an array on the heap. Writing through the span changes the original array without copying it.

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

`GCHandle.Alloc` with [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) keeps the array at a fixed address. The GC can still run, and pinning can reduce its efficiency. Call `Free()` on the handle in a `finally` block as soon as the address is no longer needed.

Field layout is a separate choice. `LayoutKind.Explicit` fixes the offsets inside this 64-byte header.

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

## Hardware Intrinsics for Hot Paths

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) accepts `byte`, `ushort` or `uint` data. Baumann’s x64 example checks `Sse42.X64.IsSupported` before using [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) for `ulong` data. For a portable, non-cryptographic checksum, [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0) lets .NET choose between hardware instructions and a software fallback.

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

Each little-endian read puts the first byte in the low bits so the update processes the bytes in page order, even for an unaligned slice. The loop leaves at most seven bytes for the byte-by-byte update.

`raw` uses the earlier example’s zero seed and no final XOR, giving `0x58E3FA20` for `123456789`. Standard CRC32C (Castagnoli) starts at `0xFFFFFFFF` and complements the result once at the end. That gives `0xE3069283` for `123456789` and zero for empty input. Match the convention of the page format when checking stored values.

## Enforcing Discipline at Compile Time

Baumann describes custom Roslyn analyzers that flag copies of performance-critical structs and missing calls to `Dispose()` at compile time.

`where T : unmanaged` rules out managed references in `T`. It guarantees neither a specific binary layout nor [blittability](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types). For example, `bool` is unmanaged but requires conversion under default interop marshalling.

## What This Means for .NET

Baumann sets a target of 1–2 µs per commit and reports early alpha benchmarks for specific workloads. The examples here don’t measure transaction latency.

The [full write-up](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) is worth reading for the architectural details and benchmarks.
