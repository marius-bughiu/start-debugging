---
title: "Типы-объединения C# 15 появились в .NET 11 Preview 2"
description: "Примеры объединений C# 15 для .NET 11. Когда возникает предупреждение CS8509, как обработать значение по умолчанию и почему важен порядок образцов в switch."
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
lang: "ru"
translationOf: "2026/04/csharp-15-union-types-dotnet-11-preview-2"
translatedBy: "claude"
translationDate: 2026-04-25
---

Ключевое слово `union` в C# 15 появилось в [.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/). В той предварительной версии нужно было указать `<LangVersion>preview</LangVersion>` и объявить `UnionAttribute` и `IUnion` в самом проекте.

> **28 декабря 2026 года · Стабильная версия .NET 11** — В проектах для `net11.0` [по умолчанию используется C# 15](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/). Среда выполнения [уже содержит `UnionAttribute` и необобщённый интерфейс `IUnion`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union) в пространстве имён `System.Runtime.CompilerServices`. Настройку предварительной версии языка и оба локальных объявления можно удалить.

## С чего начать

Установите [SDK .NET 11](https://dotnet.microsoft.com/download/dotnet/11.0) и выполните `dotnet new console -n Unions -f net11.0`, а затем `cd Unions`.

Замените содержимое `Program.cs` кодом **одного из примеров**. Для каждого примера выполните `dotnet build -warnaserror`, а затем `dotnet bin/Debug/net11.0/Unions.dll`.

## Как объявить объединение

Объединение задаёт список возможных типов значения. Для `Shape` это `Circle`, `Rectangle` и `Triangle`. Каждый из них неявно преобразуется в `Shape`, поэтому переменной типа `Shape` можно сразу присвоить экземпляр `Circle` и передать её в `Area`.

```csharp
Shape shape = new Circle(Radius: 5.0);
Console.WriteLine(Area(shape));
Console.WriteLine(Area(default) is null);

static double? Area(Shape shape) => shape switch
{
    Circle c    => Math.PI * c.Radius * c.Radius,
    Rectangle r => r.Width * r.Height,
    Triangle t  => 0.5 * t.Base * t.Height,
    null        => null,
};

public sealed record Circle(double Radius);
public sealed record Rectangle(double Width, double Height);
public sealed record Triangle(double Base, double Height);
public union Shape(Circle, Rectangle, Triangle);
```

Программа выводит площадь круга (примерно 78,54), а затем `True`. Для `Shape` компилятор создаёт структуру. Хотя все три типа объявлены без `?`, внутри `default(Shape)` хранится `null`. Возвращая `null`, метод `Area` позволяет отличить отсутствие фигуры от фигуры с нулевой площадью.

## Когда выражение `switch` охватывает все случаи

Если убрать ветвь `null`, метод по-прежнему скомпилируется без предупреждений, но вызов `Area(default)` [приведёт к исключению `SwitchExpressionException`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions).

Объявите тип `public sealed record Polygon(int Sides);` и добавьте `Polygon` в список типов `Shape`. Оставьте `Area` без изменений. По умолчанию `dotnet build` завершит сборку с предупреждением [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings). В этой версии вызов `Area(new Polygon(5))` приведёт к исключению `SwitchExpressionException`.

Команда `dotnet build -warnaserror --no-incremental` запустит сборку заново и превратит предупреждение в ошибку. Если в последней ветви заменить `null` на `_`, она сработает и для `Polygon`, поэтому компилятор о пропуске не предупредит.

## Методы объединения

Внутри `Result<T>` используйте `this switch`, чтобы компилятор знал, какие типы входят в объединение. Компилятор создаёт свойство `Value` типа `object?`. Если заменить `this switch` на `Value switch`, появится предупреждение CS8509, хотя ветвь `null` уже есть.

```csharp
Result<int> ok = 42;
Result<object> failed = new ErrorInfo(404, "Missing");
Result<string?> empty = (string?)null;

Console.WriteLine(ok.Describe());
Console.WriteLine(failed.Describe());
Console.WriteLine(empty.Describe());
Console.WriteLine(default(Result<int>).Describe());

public sealed record ErrorInfo(int Code, string Message);

public union Result<T>(T, ErrorInfo)
{
    public string Describe() => this switch
    {
        null        => "Empty",
        ErrorInfo e => $"Error {e.Code}: {e.Message}",
        T value     => $"Success: {value}",
    };
}
```

Первые две строки вывода — `Success: 42` и `Error 404: Missing`. И для явно переданного `null`, и для `default(Result<int>)` программа выводит `Empty`.

Выбирается первая подходящая ветвь. В `Result<object>` образцу `T value` соответствует и экземпляр `ErrorInfo`. Поскольку метод проверяет `ErrorInfo` перед `T`, он считает любое значение типа `ErrorInfo` ошибкой. Если успешная операция тоже может вернуть `ErrorInfo`, оберните её результат в отдельную запись, например `Success<T>`.

## Что изменилось по сравнению с ранним предложением

В [примере из январской статьи 2026 года](/ru/2026/01/csharp-proposal-discriminated-unions/) `Success` и `Error` объявлялись внутри объединения. В C# 15 типы объявляются отдельно. Поэтому `Circle` можно использовать как самостоятельно, так и в составе `Shape`.
