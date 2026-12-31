---
title: "C# 15 bringt Union-Typen in .NET 11 Preview 2"
description: "Union-Typen in C# 15 und .NET 11. Wann erscheint die Warnung CS8509? Wie behandelt man Standardwerte und warum kommt es auf die Reihenfolge der Muster an?"
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
lang: "de"
translationOf: "2026/04/csharp-15-union-types-dotnet-11-preview-2"
translatedBy: "claude"
translationDate: 2026-04-25
---

Mit [.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/) führte C# 15 das Schlüsselwort `union` ein. Damals musste man `<LangVersion>preview</LangVersion>` setzen und `UnionAttribute` und `IUnion` im eigenen Projekt deklarieren.

> **28. Dezember 2026 · Stabile Version von .NET 11** — Projekte mit dem Zielframework `net11.0` [verwenden standardmäßig C# 15](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/). Die Laufzeitumgebung [enthält `UnionAttribute` und die nicht generische Schnittstelle `IUnion`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union) im Namespace `System.Runtime.CompilerServices`. Sie können die Preview-Einstellung und die beiden eigenen Deklarationen entfernen.

## Erste Schritte

Führen Sie mit dem [.NET 11 SDK](https://dotnet.microsoft.com/download/dotnet/11.0) zunächst `dotnet new console -n Unions -f net11.0` und dann `cd Unions` aus.

Ersetzen Sie den Inhalt von `Program.cs` jeweils durch **eines der beiden Beispiele**. Führen Sie für jedes Beispiel erst `dotnet build -warnaserror` und dann `dotnet bin/Debug/net11.0/Unions.dll` aus.

## Wie Union-Typen aussehen

Ein Union-Typ legt fest, welche Typen ein Wert haben kann. Bei `Shape` sind das `Circle`, `Rectangle` und `Triangle`. Alle drei lassen sich implizit in `Shape` konvertieren. Sie können daher einer Variablen vom Typ `Shape` direkt einen `Circle` zuweisen und die Variable an `Area` übergeben.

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

Das Programm gibt zuerst den Flächeninhalt (rund 78,54) und dann `True` aus. Der Compiler erzeugt für `Shape` eine Struktur. Obwohl keiner der drei Typen als nullfähig deklariert ist, enthält `default(Shape)` den Wert `null`. Mit dem Rückgabewert `null` lässt sich eine fehlende Figur von einer Figur mit dem Flächeninhalt 0 unterscheiden.

## Wann deckt ein Mustervergleich alle Fälle ab?

Auch ohne den `null`-Zweig lässt sich die Methode ohne Warnung kompilieren. Der Aufruf `Area(default)` [löst dann eine `SwitchExpressionException` aus](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions).

Deklarieren Sie `public sealed record Polygon(int Sides);` und ergänzen Sie die Typliste von `Shape` um `Polygon`. Lassen Sie `Area` unverändert. Der Befehl `dotnet build` ist trotz der Warnung [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings) erfolgreich. In dieser Version löst `Area(new Polygon(5))` eine `SwitchExpressionException` aus.

Mit `dotnet build -warnaserror --no-incremental` erzwingen Sie eine Neukompilierung, bei der die Warnung als Fehler zählt. Ein `_` anstelle des abschließenden `null` würde auch auf `Polygon` passen. Die Warnung bliebe aus.

## Methoden in Union-Typen

In `Result<T>` kennt der Compiler die möglichen Typen, wenn der `switch`-Ausdruck `this` prüft. Die generierte Eigenschaft `Value` hat den Typ `object?`. Bei `Value switch` meldet der Compiler für dieselben Zweige CS8509, selbst mit dem `null`-Zweig.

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

Die ersten beiden Ausgaben sind `Success: 42` und `Error 404: Missing`. Sowohl beim explizit übergebenen Nullwert als auch bei `default(Result<int>)` erscheint `Empty`.

Es gilt der erste passende Zweig. Bei `Result<object>` passt das Muster `T value` auch auf `ErrorInfo`. Da die Methode `ErrorInfo` vor `T` prüft, wertet sie jedes `ErrorInfo`-Objekt als Fehler. Kann eine erfolgreiche Operation ebenfalls ein `ErrorInfo`-Objekt liefern, verwenden Sie für den Erfolgsfall einen eigenen Record wie `Success<T>`.

## Was hat sich gegenüber dem früheren Vorschlag geändert?

Im [Beispiel zum Vorschlag vom Januar 2026](/de/2026/01/csharp-proposal-discriminated-unions/) waren `Success` und `Error` innerhalb der Union deklariert. In C# 15 werden die Typen separat deklariert. Sie können `Circle` eigenständig oder als Teil von `Shape` verwenden.
