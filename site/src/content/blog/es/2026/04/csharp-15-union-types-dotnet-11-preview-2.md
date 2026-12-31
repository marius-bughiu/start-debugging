---
title: "Los tipos de unión de C# 15 llegan con .NET 11 Preview 2"
description: "Prueba las uniones de C# 15 en .NET 11. Aprende cuándo aparece la advertencia CS8509, cómo tratar los valores predeterminados y en qué orden evaluar los patrones."
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
lang: "es"
translationOf: "2026/04/csharp-15-union-types-dotnet-11-preview-2"
translatedBy: "claude"
translationDate: 2026-04-25
---

C# 15 incorporó la palabra clave `union` en [.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/). En esa versión preliminar había que configurar `<LangVersion>preview</LangVersion>` y declarar `UnionAttribute` e `IUnion` en el proyecto.

> **28 de diciembre de 2026 · Versión estable de .NET 11** — Los proyectos que tienen como destino `net11.0` [usan C# 15 de forma predeterminada](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/). El entorno de ejecución [incluye `UnionAttribute` y la interfaz no genérica `IUnion`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union) en `System.Runtime.CompilerServices`. Ya puedes quitar la opción de versión preliminar y las dos declaraciones locales.

## Primeros pasos

Con el [SDK de .NET 11](https://dotnet.microsoft.com/download/dotnet/11.0), ejecuta `dotnet new console -n Unions -f net11.0` y después `cd Unions`.

Copia **un solo ejemplo a la vez** en `Program.cs`, sustituyendo todo el contenido del archivo. Para probar cada uno, ejecuta `dotnet build -warnaserror` y luego `dotnet bin/Debug/net11.0/Unions.dll`.

## Cómo se declara una unión

Una unión especifica los tipos que puede tener un valor. En el caso de `Shape`, son `Circle`, `Rectangle` y `Triangle`. Los tres se convierten implícitamente en `Shape`, por lo que puedes asignar un `Circle` directamente a una variable de tipo `Shape` y pasarla a `Area`.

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

El programa muestra el área (aproximadamente 78,54) y luego `True`. El compilador genera una estructura para `Shape`. Aunque ninguno de los tres tipos se ha declarado como anulable, `default(Shape)` contiene `null`. Al devolver `null`, `Area` distingue entre la ausencia de una figura y una figura de área cero.

## Cuándo cubre un `switch` todos los casos

Si quitas la rama `null`, el método se sigue compilando sin advertencias, pero `Area(default)` [lanza una excepción `SwitchExpressionException`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions).

Declara `public sealed record Polygon(int Sides);` y añade `Polygon` a la lista de tipos de `Shape` sin modificar `Area`. Con `dotnet build`, la compilación se completa con la advertencia [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings). En esa versión, `Area(new Polygon(5))` lanza `SwitchExpressionException`.

Ejecuta `dotnet build -warnaserror --no-incremental` para forzar una nueva compilación y tratar la advertencia como un error. Si sustituyes el último patrón, `null`, por `_`, esa rama también aceptará `Polygon` y no recibirás la advertencia.

## Métodos en una unión

Dentro de `Result<T>`, usa `this` en la expresión `switch` para que el compilador conozca los tipos de la unión. La propiedad `Value` que genera el compilador es de tipo `object?`. Con `Value switch`, esas mismas ramas dan lugar a la advertencia CS8509 aunque incluyas `null`.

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

Las dos primeras líneas muestran `Success: 42` y `Error 404: Missing`. Tanto el valor nulo explícito como `default(Result<int>)` producen `Empty`.

Se elige la primera rama cuyo patrón coincide con el valor. En `Result<object>`, el patrón `T value` también acepta un `ErrorInfo`. Al comprobar `ErrorInfo` antes que `T`, el método trata cualquier valor de ese tipo como un error. Si `ErrorInfo` también puede ser un resultado válido, usa un registro aparte como `Success<T>` para los casos de éxito.

## Diferencias con la propuesta anterior

En el [ejemplo de la propuesta de enero de 2026](/es/2026/01/csharp-proposal-discriminated-unions/), `Success` y `Error` se declaraban dentro de la unión. En C# 15 los tipos se declaran por separado. Puedes usar `Circle` por sí solo o como parte de `Shape`.
