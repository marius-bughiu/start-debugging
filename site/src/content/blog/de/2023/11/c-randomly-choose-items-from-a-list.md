---
title: "C# Zufällig Elemente aus einer Liste auswählen"
description: "In C# können Sie mit Random.GetItems, einer in .NET 8 eingeführten Methode, zufällig Elemente aus einer Liste auswählen. Lernen Sie, wie es mit praktischen Beispielen funktioniert."
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
lang: "de"
translationOf: "2023/11/c-randomly-choose-items-from-a-list"
translatedBy: "claude"
translationDate: 2026-05-01
---
In .NET 8 nimmt [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) ein Array oder einen `ReadOnlySpan<T>` entgegen. Bei einer `List<string>` genügt es, einmal `ToArray()` aufzurufen. Das Array können Sie für weitere Ziehungen verwenden. Ist es leer, löst `GetItems` eine `ArgumentException` aus.

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

Die `2` gibt die Länge des neuen Arrays an. Da `GetItems` zweimal denselben Index wählen kann, ist auch `kiwi, kiwi` möglich.

Bei zehn Ziehungen aus vier Früchten kommt mindestens ein Name mehrfach vor.

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

Die letzte Zeile gibt immer `True` aus. `Distinct()` liefert jeden Namen nur einmal, also bleiben höchstens vier Namen übrig.

Für zwei verschiedene Positionen mischen Sie mit [Random.Shuffle](/de/2023/10/c-how-to-shuffle-an-array/) die Elemente direkt im Array `choices` und nehmen die ersten beiden. Steht `kiwi` zweimal in der Liste, können beide Elemente trotzdem denselben Wert haben.
