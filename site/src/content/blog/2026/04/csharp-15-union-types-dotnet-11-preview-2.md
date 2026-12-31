---
title: "C# 15 Union Types Are Here: Type Unions Ship in .NET 11 Preview 2"
description: "Try C# 15 unions on .NET 11. See when a switch triggers warning CS8509, how to handle default values and why pattern order matters in a generic result."
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
---

C# 15 introduced `union` in [.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/). That preview required `<LangVersion>preview</LangVersion>` and local declarations for `UnionAttribute` and `IUnion`.

> **28 December 2026 · .NET 11 stable** — Projects targeting `net11.0` [use C# 15 by default](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/). The runtime [provides `UnionAttribute` and the non-generic `IUnion` interface](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union) in `System.Runtime.CompilerServices`. You can remove the preview setting and both local declarations.

## Getting started

With the [.NET 11 SDK](https://dotnet.microsoft.com/download/dotnet/11.0), run `dotnet new console -n Unions -f net11.0` and then `cd Unions`.

Replace `Program.cs` with **one example at a time**. For each example, run `dotnet build -warnaserror` followed by `dotnet bin/Debug/net11.0/Unions.dll`.

## What type unions look like

A type union lists the types a value can hold. Here `Shape` accepts a `Circle`, a `Rectangle` or a `Triangle`. Each converts implicitly to `Shape`, so you can assign a `Circle` directly.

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

The program prints the area (about 78.54), then `True`. The compiler generates a struct for `Shape`. Even though all three case types are non-nullable, `default(Shape)` contains `null`. Returning `null` keeps a missing shape distinct from one with zero area.

## Exhaustive pattern matching

Without the `null` arm, this method still compiles without a warning, but `Area(default)` [throws `SwitchExpressionException`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions).

To try a missing case, declare `public sealed record Polygon(int Sides);` and add `Polygon` to the list in `Shape`. Leave `Area` as shown. A normal `dotnet build` succeeds with warning [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings). In that build, `Area(new Polygon(5))` throws `SwitchExpressionException`.

Run `dotnet build -warnaserror --no-incremental` to force a rebuild. This time CS8509 is an error and the build fails. Replacing the final `null` pattern with `_` would also match `Polygon` and hide the omission.

## Unions can carry logic

Inside `Result<T>`, switch on `this` so the compiler knows the case types. The generated `Value` property has type `object?`. Changing `this switch` to `Value switch` produces CS8509 even though the `null` arm is present.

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

The first two lines are `Success: 42` and `Error 404: Missing`. Both the explicit null and `default(Result<int>)` print `Empty`.

The first matching arm wins. For `Result<object>`, `T value` also matches an `ErrorInfo`. Testing `ErrorInfo` before `T` reserves every such value for failures. If an `ErrorInfo` can also be a successful result, wrap successes in a separate record such as `Success<T>`.

## How this differs from the earlier proposal

The [example in our January 2026 article on discriminated unions](/2026/01/csharp-proposal-discriminated-unions/) declared `Success` and `Error` inside the union. In C# 15, the case types are declared separately. You can use `Circle` on its own or as part of `Shape`.
