---
title: "C# でマイクロ秒レイテンシのデータベースエンジンを構築する"
description: "Loic Baumann が Typhon で目指すのは、コミット 1 回あたり 1～2 マイクロ秒です。C# の例でバッファーの参照、メモリレイアウト、移植性のある CRC32C の計算方法を解説します。"
pubDate: 2026-04-14
tags:
  - "csharp"
  - "dotnet"
  - "performance"
  - "database"
lang: "ja"
translationOf: "2026/04/building-a-microsecond-database-engine-in-csharp"
translatedBy: "claude"
translationDate: 2026-04-25
---

高性能データベースエンジンには C、C++、または Rust が必要であるという前提は深く根付いています。Loic Baumann の [Typhon プロジェクト](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) はそれに直接挑戦しています。1-2 マイクロ秒のトランザクションコミットを目指す、C# で書かれた組み込み ACID データベースエンジンです。プロジェクトは最近 [Hacker News のトップページに到達](https://news.ycombinator.com/item?id=47720060) し、現代の .NET が実際に何ができるかについて活発な議論を巻き起こしました。

## 現代 C# のパフォーマンスツールキット

Baumann はメモリレイアウトとキャッシュの局所性を重視しています。以下は、各手法を説明するために Typhon の実装とは別に用意した例です。それぞれ .NET 10 で単独で実行できます。

`ref struct` のインスタンスはマネージドヒープに格納できません。一方、フィールドの `Span<byte>` はヒープ上の配列を参照できます。スパンを通じて書き込むと、配列をコピーせずに元の配列を変更できます。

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

`GCHandle.Alloc` に [`GCHandleType.Pinned`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.interopservices.gchandletype?view=net-10.0) を指定すると、配列のアドレスが固定されます。その間も GC は実行可能で、ピン留めで回収効率が下がることがあります。アドレスを固定する必要がなくなったら、すぐに `finally` ブロックでハンドルの `Free()` を呼び出します。

フィールドの配置は別に指定します。ここでは `LayoutKind.Explicit` で 64 バイトのページヘッダー内のオフセットを固定します。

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

## ホットパスのためのハードウェア組み込み関数

[`Sse42.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.crc32?view=net-10.0) がデータとして受け取れるのは `byte`、`ushort`、`uint` です。Baumann の x64 向けの例では、`Sse42.X64.IsSupported` を確認してから `ulong` のデータに [`Sse42.X64.Crc32`](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.intrinsics.x86.sse42.x64.crc32?view=net-10.0) を使っています。移植性のある非暗号学的チェックサムには [`BitOperations.Crc32C`](https://learn.microsoft.com/en-us/dotnet/api/system.numerics.bitoperations.crc32c?view=net-10.0) が使えます。ハードウェア命令を使うか、ソフトウェアで計算するかは .NET が選択します。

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

リトルエンディアンで読み取ると、先頭のバイトが最下位の 8 ビットに入ります。開始位置が 8 バイト境界に揃っていない場合でも、ページ内の順序どおりに処理できます。ループの後に残った最大 7 バイトは 1 バイトずつ処理します。

`raw` は以前の例と同じく、初期値を 0 とし、最後の XOR を省きます。`123456789` の場合は `0x58E3FA20` になります。標準の CRC32C (Castagnoli) は `0xFFFFFFFF` から始め、最後に一度だけ全ビットを反転します。結果は `123456789` なら `0xE3069283`、空の入力なら 0 です。保存済みの値を検証するときは、ページ形式の規約に合わせてください。

## コンパイル時に規律を強制する

Baumann は、パフォーマンスに影響する構造体のコピーや `Dispose()` の呼び出し忘れをコンパイル時に検出する独自の Roslyn アナライザーを紹介しています。

`where T : unmanaged` は `T` にマネージド参照が含まれないことを保証します。特定のバイナリレイアウトや [blittable であること](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/best-practices#blittable-types) は保証しません。たとえば `bool` はアンマネージド型ですが、既定の相互運用マーシャリングでは変換が必要です。

## これが .NET にとって何を意味するか

Baumann はコミット 1 回あたりの目標を 1～2 マイクロ秒とし、特定のワークロードでの初期アルファ版のベンチマーク結果を紹介しています。この記事の例ではトランザクションのレイテンシは測定していません。

[全文](https://nockawa.github.io/blog/why-building-database-engine-in-csharp/) はアーキテクチャの詳細とベンチマークのために読む価値があります。
