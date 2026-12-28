---
title: ".NET 11 Preview 2 で登場した C# 15 の共用体型"
description: ".NET 11 で C# 15 の共用体型を試します。警告 CS8509 が出る条件、既定値の扱い方、switch 式でパターンの順序が重要になる理由を解説します。"
pubDate: 2026-04-08
tags:
  - "csharp"
  - "dotnet"
  - "csharp-15"
  - "dotnet-11"
lang: "ja"
translationOf: "2026/04/csharp-15-union-types-dotnet-11-preview-2"
translatedBy: "claude"
translationDate: 2026-04-25
---

[.NET 11 Preview 2](https://devblogs.microsoft.com/dotnet/csharp-15-union-types/) で、C# 15 の `union` キーワードが使えるようになりました。当時は `<LangVersion>preview</LangVersion>` を指定し、プロジェクト内で `UnionAttribute` と `IUnion` を宣言する必要がありました。

> **2026 年 12 月 28 日追記 · .NET 11 正式版** — `net11.0` を対象とするプロジェクトでは、[既定で C# 15 が使われます](https://devblogs.microsoft.com/dotnet/announcing-dotnet-11/)。ランタイムの `System.Runtime.CompilerServices` 名前空間に [`UnionAttribute` と非ジェネリック インターフェイス `IUnion` が含まれています](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/union)。プレビュー版の設定と、プロジェクトに追加した 2 つの宣言は削除できます。

## サンプルの実行方法

[.NET 11 SDK](https://dotnet.microsoft.com/download/dotnet/11.0) をインストールし、`dotnet new console -n Unions -f net11.0`、`cd Unions` の順に実行します。

`Program.cs` の内容を、以下のサンプルの**どちらか一方**で置き換えてください。サンプルごとに `dotnet build -warnaserror` でビルドし、`dotnet bin/Debug/net11.0/Unions.dll` で実行します。

## 共用体型の宣言

共用体型の宣言では、保持できる値の型を列挙します。`Shape` の場合は `Circle`、`Rectangle`、`Triangle` の 3 つです。いずれの型からも `Shape` に暗黙的に変換できるので、`Shape` 型の変数に `Circle` を直接代入し、その変数を `Area` に渡せます。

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

円の面積（約 78.54）に続いて `True` が出力されます。コンパイラは `Shape` を構造体として生成します。3 つの型はいずれも null 非許容ですが、`default(Shape)` が保持する値は `null` です。このとき `Area` が `null` を返すようにすると、図形がない場合と面積が 0 の場合を区別できます。

## `switch` 式がすべてのケースを網羅しているか

`null` の分岐を削除しても、このメソッドは警告なしでコンパイルできます。ただし、`Area(default)` を呼び出すと [`SwitchExpressionException` が発生します](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/switch-expression#nonexhaustive-switch-expressions)。

`public sealed record Polygon(int Sides);` を宣言し、`Area` は変更せずに `Shape` のケースに `Polygon` を追加してみましょう。`dotnet build` では警告 [`CS8509`](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/pattern-matching-warnings) が出ますが、ビルドは成功します。この状態で `Area(new Polygon(5))` を呼び出すと `SwitchExpressionException` が発生します。

`dotnet build -warnaserror --no-incremental` を実行すると、再コンパイル時に警告がエラーとして扱われ、ビルドが失敗します。最後の `null` を `_` に置き換えると `Polygon` にも一致するため、処理の漏れを検出できません。

## 共用体型にメソッドを定義する

`Result<T>` の中で `this switch` と書くと、コンパイラは共用体の各ケースの型を把握できます。一方、コンパイラが生成する `Value` プロパティの型は `object?` です。`Value switch` と書くと、下の例と同じように `null` を含むすべての分岐を書いても、警告 CS8509 が出ます。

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

最初の 2 行には `Success: 42` と `Error 404: Missing` が出力されます。明示的に `null` を渡した場合も、`default(Result<int>)` の場合も、出力は `Empty` です。

`switch` 式では最初に一致した分岐が選ばれます。`Result<object>` の場合、`T value` は `ErrorInfo` にも一致します。`T` より先に `ErrorInfo` を判定することで、`ErrorInfo` 型の値をすべてエラーとして扱えます。成功時にも `ErrorInfo` を返したい場合は、成功時の値を `Success<T>` などの別のレコード型で包みます。

## 以前の提案との違い

[2026 年 1 月に紹介した提案の例](/ja/2026/01/csharp-proposal-discriminated-unions/)では、共用体の中で `Success` と `Error` を宣言していました。C# 15 では各ケースの型を個別に宣言します。たとえば `Circle` は単独でも、`Shape` のケースとしても使えます。
