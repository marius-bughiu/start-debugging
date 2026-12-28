---
title: "C# Elegir aleatoriamente elementos de una lista"
description: "En C#, puedes seleccionar aleatoriamente elementos de una lista usando Random.GetItems, un método introducido en .NET 8. Aprende cómo funciona con ejemplos prácticos."
pubDate: 2023-11-12
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-8"
lang: "es"
translationOf: "2023/11/c-randomly-choose-items-from-a-list"
translatedBy: "claude"
translationDate: 2026-05-01
---
En .NET 8, [`Random.GetItems`](https://learn.microsoft.com/en-us/dotnet/api/system.random.getitems?view=net-8.0) acepta las opciones en un arreglo o en un `ReadOnlySpan<T>`. Si tienes una `List<string>`, llama a `ToArray()` una sola vez y reutiliza el arreglo. Si está vacío, `GetItems` lanza una `ArgumentException`.

```cs
using System;
using System.Collections.Generic;
using System.Linq;

var fruits = new List<string> { "apple", "banana", "orange", "kiwi" };
string[] choices = fruits.ToArray();

string[] pair = Random.Shared.GetItems(choices, 2);
Console.WriteLine(string.Join(", ", pair));
```

El `2` indica la longitud del nuevo arreglo. El mismo índice puede salir las dos veces, así que podrías obtener `kiwi, kiwi`.

Al elegir diez veces entre cuatro frutas, al menos un nombre se repite.

```cs
string[] ten = Random.Shared.GetItems(choices, 10);
bool hasDuplicates = ten.Distinct().Count() < ten.Length;
Console.WriteLine(hasDuplicates);
```

La última línea siempre imprime `True`. `Distinct()` conserva una sola copia de cada nombre, así que el recuento nunca pasa de cuatro.

Para elegir dos posiciones distintas, mezcla los elementos de `choices` con [Random.Shuffle](/es/2023/10/c-how-to-shuffle-an-array/) y toma los dos primeros. Si `kiwi` aparece dos veces en la lista, ambos elementos pueden tener el mismo valor.
