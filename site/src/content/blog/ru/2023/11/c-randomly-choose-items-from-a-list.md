---
title: "C# Случайный выбор элементов из списка"
description: "В C# можно случайным образом выбирать элементы из списка с помощью Random.GetItems — метода, появившегося в .NET 8. Узнайте, как это работает, на практических примерах."
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
lang: "ru"
translationOf: "2023/11/c-randomly-choose-items-from-a-list"
translatedBy: "claude"
translationDate: 2026-05-01
---
В .NET 8 метод [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) принимает массив или `ReadOnlySpan<T>`. Если у вас `List<string>`, вызовите `ToArray()` один раз и используйте полученный массив для всех выборок. Если массив пуст, `GetItems` выбрасывает исключение `ArgumentException`.

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

Число `2` задаёт длину нового массива. Оба раза может выпасть один и тот же индекс, поэтому возможен результат `kiwi, kiwi`.

Если десять раз выбирать из четырёх фруктов, хотя бы одно название обязательно повторится.

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

Последняя строка всегда выводит `True`. Метод `Distinct()` возвращает каждое название только один раз, поэтому разных названий будет не больше четырёх.

Чтобы выбрать две разные позиции, перемешайте сам массив `choices` с помощью [Random.Shuffle](/ru/2023/10/c-how-to-shuffle-an-array/) и возьмите первые два элемента. Если в списке дважды встречается `kiwi`, значения этих элементов всё равно могут совпасть.
