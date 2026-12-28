---
title: "C# リストからランダムに項目を選ぶ"
description: ".NET 8 で導入された Random.GetItems を使うと、C# でリストからランダムに項目を選択できます。実用的な例とともに動作を解説します。"
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
lang: "ja"
translationOf: "2023/11/c-randomly-choose-items-from-a-list"
translatedBy: "claude"
translationDate: 2026-05-01
---
.NET 8 の [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) には、候補を配列または `ReadOnlySpan<T>` で渡します。`List<string>` の場合は、`ToArray()` を 1 回呼び出して、できた配列を使い回せます。配列が空だと `ArgumentException` が発生します。

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

`2` は戻り値の配列の長さです。2 回とも同じインデックスが選ばれることがあるので、`kiwi, kiwi` と表示されることもあります。

4 種類の果物から 10 回選ぶと、少なくとも 1 つの名前が必ず重複します。

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

最後の行では必ず `True` が表示されます。`Distinct()` で同じ名前を 1 つにまとめると、残る名前は最大でも 4 つです。

元の配列の異なる位置から 2 つ選ぶには、[Random.Shuffle](/ja/2023/10/c-how-to-shuffle-an-array/) で `choices` 自体をシャッフルし、先頭の 2 要素を取ります。リストに `kiwi` が 2 つあれば、位置が違っても値は同じになることがあります。
