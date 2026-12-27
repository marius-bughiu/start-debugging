---
title: "Construindo um motor de banco de dados de latência de microssegundos em C#"
description: "A meta de Loic Baumann para o Typhon é de 1–2 µs por commit. Exemplos em C# mostram acesso a buffers, layout de memória e um cálculo portátil de CRC32C."
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
lang: "pt-br"
translationOf: "2026/04/building-a-microsecond-database-engine-in-csharp"
translatedBy: "claude"
translationDate: 2026-04-25
---

A suposição de que motores de banco de dados de alto desempenho exigem C, C++ ou Rust está profundamente enraizada. O [projeto Typhon](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) de Loic Baumann a desafia diretamente: um motor de banco de dados ACID embarcado escrito em C#, mirando commits transacionais de 1-2 microssegundos. O projeto recentemente [chegou à primeira página do Hacker News](https://news.ycombinator.com/item?id=47720060), provocando um debate animado sobre o que .NET moderno pode realmente fazer.

## O kit de desempenho em C# moderno

Baumann destaca o layout de memória e a localidade dos dados no cache. Os exemplos a seguir podem ser executados separadamente no .NET 10 e ilustram as técnicas de forma independente da implementação do Typhon.

Uma instância de `ref struct` não pode escapar para o heap gerenciado. Seu `Span<byte>` pode apontar para um array no heap. Escrever pelo span altera o array original sem copiá-lo.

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

`GCHandle.Alloc` com [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) fixa o endereço do array. O coletor de lixo ainda pode ser executado, e a fixação pode reduzir sua eficiência. Libere o handle com `Free()` em um bloco `finally` assim que o endereço fixo deixar de ser necessário.

O layout dos campos é definido separadamente. Aqui, `LayoutKind.Explicit` fixa os deslocamentos dentro do cabeçalho de página de 64 bytes.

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

## Intrínsecos de hardware para caminhos quentes

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) aceita dados do tipo `byte`, `ushort` ou `uint`. O exemplo de Baumann para x64 verifica `Sse42.X64.IsSupported` antes de usar [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) com dados do tipo `ulong`. Para calcular uma soma de verificação portátil e não criptográfica, [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0) deixa o .NET escolher entre instruções de hardware e uma implementação em software.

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

Cada leitura em little-endian coloca o primeiro byte nos bits menos significativos. Assim, a função processa os bytes na ordem em que aparecem na página, mesmo quando o trecho começa em um endereço desalinhado. Após o laço, sobram no máximo sete bytes, processados um a um.

`raw` começa em zero e omite o XOR final, como no exemplo anterior. Para `123456789`, o resultado é `0x58E3FA20`. O CRC32C padrão (Castagnoli) começa com `0xFFFFFFFF` e inverte todos os bits uma única vez no fim. O resultado é `0xE3069283` para `123456789` e zero para uma entrada vazia. Ao verificar valores armazenados, siga a convenção do formato da página.

## Impondo disciplina em tempo de compilação

Baumann descreve analisadores personalizados do Roslyn que detectam em tempo de compilação cópias de estruturas críticas para o desempenho e a ausência de chamadas a `Dispose()`.

`where T : unmanaged` impede que `T` contenha referências gerenciadas. A restrição não garante um layout binário específico nem [que seja blittable](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types). Por exemplo, `bool` é um tipo não gerenciado que exige conversão no marshalling padrão de interoperabilidade.

## O que isto significa para .NET

Baumann estabelece a meta de 1–2 µs por commit e apresenta resultados de uma versão alfa inicial para cargas de trabalho específicas. Estes exemplos não medem a latência das transações.

O [artigo completo](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) vale a pena ler pelos detalhes arquiteturais e benchmarks.
