---
title: "Os tipos de união do C# 15 chegam com o .NET 11 Preview 2"
description: "Teste as uniões do C# 15 no .NET 11. Veja quando o compilador emite o aviso CS8509, como tratar valores padrão e por que a ordem dos padrões importa."
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
lang: "pt-br"
translationOf: "2026/04/csharp-15-union-types-dotnet-11-preview-2"
translatedBy: "claude"
translationDate: 2026-04-25
---

O C# 15 introduziu a palavra-chave `union` no [.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/). Nessa versão preliminar, era preciso configurar `<LangVersion>preview</LangVersion>` e declarar `UnionAttribute` e `IUnion` no projeto.

> **28 de dezembro de 2026 · Versão estável do .NET 11** — Projetos que têm `net11.0` como destino [usam o C# 15 por padrão](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/). O runtime [inclui `UnionAttribute` e a interface não genérica `IUnion`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union) no namespace `System.Runtime.CompilerServices`. Você pode remover a configuração da versão preliminar e as duas declarações locais.

## Primeiros passos

Com o [SDK do .NET 11](https://dotnet.microsoft.com/download/dotnet/11.0), execute `dotnet new console -n Unions -f net11.0` e depois `cd Unions`.

Substitua o conteúdo de `Program.cs` por **um exemplo de cada vez**. Para testar cada exemplo, execute `dotnet build -warnaserror` e, em seguida, `dotnet bin/Debug/net11.0/Unions.dll`.

## Como declarar uma união

Uma união define quais tipos um valor pode assumir. A união `Shape` aceita `Circle`, `Rectangle` e `Triangle`. Como a conversão de cada um deles para `Shape` é implícita, você pode atribuir um `Circle` diretamente a uma variável do tipo `Shape` e passá-la para `Area`.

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

O programa exibe a área (cerca de 78,54) e depois `True`. O compilador gera uma estrutura para `Shape`. Mesmo que nenhum dos três tipos tenha sido declarado como anulável, `default(Shape)` contém `null`. Ao retornar `null`, `Area` diferencia a ausência de uma figura de uma figura com área zero.

## Quando o `switch` cobre todos os casos

Se você remover o caso `null`, o método ainda compila sem avisos, mas `Area(default)` [lança uma exceção `SwitchExpressionException`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions).

Declare `public sealed record Polygon(int Sides);` e adicione `Polygon` à lista de tipos de `Shape` sem alterar `Area`. Por padrão, `dotnet build` conclui a compilação, mas emite o aviso [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings). Nessa versão, a chamada `Area(new Polygon(5))` lança `SwitchExpressionException`.

Execute `dotnet build -warnaserror --no-incremental` para forçar uma nova compilação e tratar o aviso como erro. Se você trocar o último padrão, `null`, por `_`, ele também aceitará `Polygon` e o compilador deixará de avisar que falta esse caso.

## Métodos em uma união

Dentro de `Result<T>`, use `this` na expressão `switch` para que o compilador reconheça os tipos da união. A propriedade `Value` gerada pelo compilador é do tipo `object?`. Com `Value switch`, o compilador emite o aviso CS8509 mesmo que você inclua o caso `null`.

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

As duas primeiras linhas exibem `Success: 42` e `Error 404: Missing`. Tanto o valor nulo explícito quanto `default(Result<int>)` resultam em `Empty`.

O `switch` escolhe o primeiro padrão que corresponde ao valor. Em `Result<object>`, o padrão `T value` também aceita um `ErrorInfo`. Como o método verifica `ErrorInfo` antes de `T`, ele trata todo `ErrorInfo` como erro. Se uma operação bem-sucedida também puder retornar um `ErrorInfo`, encapsule os resultados de sucesso em um registro separado, como `Success<T>`.

## O que mudou em relação à proposta anterior

No [exemplo da proposta de janeiro de 2026](/pt-br/2026/01/csharp-proposal-discriminated-unions/), `Success` e `Error` eram declarados dentro da união. No C# 15, os tipos são declarados separadamente. Você pode usar `Circle` de forma independente ou como parte de `Shape`.
