---
title: "C# Randomly choose items from a list"
description: "In C#, you can randomly select items from a list using Random.GetItems, a method introduced in .NET 8. Learn how it works with practical examples."
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
---
In .NET 8, [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) takes an array or a `ReadOnlySpan<T>` of choices. For a `List<string>`, call `ToArray()` once and reuse the array. If the array is empty, `GetItems` throws `ArgumentException`.

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

The `2` tells `GetItems` to return a new array with two elements. It can pick the same index twice, so you might see `kiwi, kiwi`.

With ten picks from four fruits, at least one name must repeat.

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

The last line always prints `True`. `Distinct()` keeps one copy of each name, so there are at most four distinct values in the ten picks.

To pick two different positions, shuffle `choices` in place with [Random.Shuffle](/2023/10/c-how-to-shuffle-an-array/) and take the first two elements. If the list contains `kiwi` twice, those two positions can still give you the same value.
