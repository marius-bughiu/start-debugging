---
title: "C# Escolher itens aleatoriamente de uma lista"
description: "Em C#, você pode selecionar aleatoriamente itens de uma lista usando Random.GetItems, um método introduzido no .NET 8. Aprenda como funciona com exemplos práticos."
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
lang: "pt-br"
translationOf: "2023/11/c-randomly-choose-items-from-a-list"
translatedBy: "claude"
translationDate: 2026-05-01
---
No .NET 8, [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) aceita as opções em um array ou em um `ReadOnlySpan<T>`. Se você tem uma `List<string>`, chame `ToArray()` uma única vez e reutilize o array. Se o array estiver vazio, `GetItems` lança uma `ArgumentException`.

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

O `2` indica o tamanho do novo array. Como `GetItems` pode sortear o mesmo índice duas vezes, você pode obter `kiwi, kiwi`.

Em dez sorteios com apenas quatro frutas, pelo menos um nome se repete.

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

A última linha sempre exibe `True`. Como `Distinct()` mantém uma única cópia de cada nome, a contagem nunca passa de quatro.

Para escolher duas posições diferentes, use [Random.Shuffle](/pt-br/2023/10/c-how-to-shuffle-an-array/) para embaralhar o próprio array `choices` e pegue os dois primeiros elementos. Se `kiwi` aparecer duas vezes na lista, os dois elementos ainda podem ter o mesmo valor.
