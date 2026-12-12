---
title: "How to let a C# implicit conversion operator accept a bare null"
description: "A struct with implicit conversions from both string and StringBuilder rejects a bare null with CS0037. Why the compiler cannot pick a source type for the null literal, which tie-breakers actually work on SDK 11.0.100, and which workarounds change behaviour for non-null calls."
pubDate: 2026-12-12
tags:
  - "csharp"
  - "csharp-15"
  - "dotnet-11"
  - "conversions"
  - "operators"
---

**Short answer:** you can't, as long as the struct has implicit conversions from two unrelated reference types such as `string` and `StringBuilder`. The `null` literal has no type, so the compiler has to pick the "most-encompassed" source type among all the operators that could accept it, and neither `string` nor `StringBuilder` converts to the other. The conversion is ambiguous, and Roslyn reports it as the misleading `CS0037: Cannot convert null to 'StringParam' because it is a non-nullable value type`. No attribute, nullability annotation or extra operator fixes that on SDK 11.0.100 (C# 15). What works: write `default` instead of `null`, expose a `StringParam.Null` property, add a method overload that takes `string?` and forwards, or take `StringParam?` if the type does not need to be a `ref struct`. Every case below was compiled and run on SDK 11.0.100, and the core error was cross-checked on SDK 10.0.302 (C# 14), which behaves identically.

The question comes from a Stack Overflow thread, [Is there a way to have an implicit conversion operator from null without specifying the type of null?](https://stackoverflow.com/questions/79837337), where a `ref struct StringParam` wraps either a `string` or a `StringBuilder`. The accepted answer correctly says "no" and suggests `default`, but it does not find the spec rule that causes the error ("I can't pinpoint exact part of the spec"), and it does not test which designs would make `null` work. This post does both, with a matrix of 22 small programs.

## The repro: two operators, one bare null

```csharp
// .NET 11, SDK 11.0.100, C# 15. Run with: dotnet run case.cs
#:property PublishAot=false
#:property Nullable=enable
using System;
using System.Text;

StringParam p = null;                 // CS0037
Console.WriteLine(p.ToString());

public ref struct StringParam
{
    private string? v;
    public static implicit operator StringParam(string? s) => new StringParam { v = "from string: " + (s ?? "null") };
    public static implicit operator StringParam(StringBuilder? sb) => new StringParam { v = "from StringBuilder: " + (sb?.ToString() ?? "null") };
    public override string ToString() => v ?? "<default>";
}
```

```text
case.cs(7,17): error CS0037: Cannot convert null to 'StringParam' because it is a non-nullable value type
```

Delete either operator and the same line compiles and prints `from string: null`. That asymmetry is the whole story: with one operator, `null` converts; with two, it doesn't. The `ref struct` is not the cause. A plain `struct` gives the identical error, and so does passing `null` to a `StringParam` method parameter or writing an explicit cast `(StringParam)null`.

## Why the compiler cannot pick an operator for `null`

The rules live in [§10.5.4 User-defined implicit conversions](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#1054-user-defined-implicit-conversions) of the C# standard. Paraphrased, for an expression `E` converted to type `T`:

1. If `E` has a type, call it `S`. The `null` literal has no type, so there is no `S`.
2. Collect `U`, every implicit operator on `T` (and on `S`, if there is one) that converts "from a type encompassing `E`". The null literal converts to any reference type or nullable value type ([§10.2.7](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#1027-null-literal-conversions)), so both `operator(string?)` and `operator(StringBuilder?)` are in `U`.
3. Pick the most-specific source type `Sₓ`. If `S` exists and an operator converts from `S`, that wins. Otherwise `Sₓ` is the **most-encompassed type** among the operators' source types, which is "the one type that can be implicitly converted to each of the other types". If there isn't exactly one, the conversion is ambiguous.

With a typed argument, step 3 is trivial: a `string` argument matches the `string` operator exactly. With `null`, step 3 has to compare `string` and `StringBuilder` against each other. Neither converts to the other, so there is no most-encompassed type, and the conversion is ambiguous. Roslyn reports that as CS0037 rather than as a generic ambiguity, which is why the error reads like a complaint about value types when the real problem is two equally good operators.

You can watch the tie-breaker work when the source types *are* related. Here `MemoryStream` derives from `Stream`, so `MemoryStream` is encompassed by `Stream` and becomes `Sₓ` for a bare `null`:

```csharp
// .NET 11, SDK 11.0.100, C# 15
#:property PublishAot=false
#:property Nullable=enable
using System;
using System.IO;

StreamParam p = null;               Console.WriteLine(p.ToString());
StreamParam q = new MemoryStream(); Console.WriteLine(q.ToString());
StreamParam r = Stream.Null;        Console.WriteLine(r.ToString());

public ref struct StreamParam
{
    private string? v;
    public static implicit operator StreamParam(Stream? s) => new StreamParam { v = "from Stream" };
    public static implicit operator StreamParam(MemoryStream? m) => new StreamParam { v = "from MemoryStream: " + (m is null ? "null" : "instance") };
    public override string ToString() => v ?? "<default>";
}
```

```text
from MemoryStream: null
from MemoryStream: instance
from Stream
```

So the only spec-level fix is "make one source type more specific than all the others". `string` and `StringBuilder` are both sealed, unrelated classes, so that door is closed for this type.

## What does not work, and the exact errors

Each row is a separate program compiled with SDK 11.0.100, `Nullable=enable`, assigning `StringParam p = null;` unless noted.

| Design | Result |
| --- | --- |
| `ref struct`, one operator from `string?` | compiles, prints `from string: null` |
| `ref struct`, operators from `string?` and `StringBuilder?` | CS0037 |
| same, plus a third operator from `char[]?` | CS0037 |
| plain `struct`, `string?` and `StringBuilder?` | CS0037 |
| `ref struct`, `string?` plus a nullable struct `NullTag?` | CS0037 |
| `ref struct`, `StringBuilder?` plus `NullTag?` (no `string`) | CS0037 |
| explicit cast `(StringParam)null` | CS0037 |
| passing `null` to a `StringParam` parameter | CS0037 |
| add an operator from `object?` | CS0553: user-defined conversions to or from a base type are not allowed |
| add an operator from `IEnumerable<char>?` | CS0552: user-defined conversions to or from an interface are not allowed |
| `[OverloadResolutionPriority(1)]` on one operator | CS9262: Cannot use 'OverloadResolutionPriorityAttribute' on this member |
| `sealed class` instead of a struct | compiles, but `p` is a null reference and no operator runs (CS8600 warning) |

A few of these deserve a sentence each:

- **A catch-all operator** would not help even if it were legal. Adding `object` to the set `{string, StringBuilder, object}` still leaves no single type that converts to all the others, because `string` and `StringBuilder` remain incomparable. The compiler rejects it earlier anyway, since `object` is a base type of every struct.
- **A nullable-struct "null tag"** (`operator StringParam(NullTag? t)`) is the trick people reach for next, because `null` converts to `NullTag?`. It only adds a third unrelated source type, so it is ambiguous for the same reason.
- **`OverloadResolutionPriorityAttribute`** (C# 13) is honoured only on methods, indexers and constructors. Conversion operators are not chosen by overload resolution at all, they are chosen by the §10.5.4 algorithm above, so the attribute has nothing to act on.
- **Nullable annotations** (`string?` on one operator, `StringBuilder` on the other) change warnings, not conversion classification. All the operators in the matrix use `?` already, and the same program with the annotations removed and `Nullable=disable` still fails with CS0037.
- **Making it a class** makes `StringParam p = null;` compile, but through the built-in null literal conversion to a reference type. Your operator is never called, and every member access on `p` is now a potential `NullReferenceException`. For the asker's `ref struct`, it also gives up the reason the type existed.

## Workaround 1: write `default` instead of `null`

The default literal converts to any type ([§10.2.16](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#10216-default-literal-conversions)) without going through a user-defined operator, so it never hits the ambiguity:

```csharp
// .NET 11, SDK 11.0.100, C# 15
StringParam p = default;     // prints "<default>"
M(default);                  // prints "M: <default>"
static void M(StringParam p) => Console.WriteLine("M: " + p.ToString());
```

This is the accepted answer's suggestion and it is the cheapest fix. Two things to know. First, `default` does not call any of your operators, so `default` and `(string?)null` are different values: the first is a zeroed struct, the second went through `operator(string?)`. If your type's logic treats them the same (as `s ?? sb?.ToString()` does), fine. If an operator does extra work for `null`, `default` skips it. Second, typing `null` is a habit, and every caller has to learn the exception.

If callers really need the "came from a null string" value, the typed forms work too and are explicit about which operator runs:

```csharp
StringParam a = (string?)null;              // from string?: null
StringParam b = default(StringBuilder);     // from StringBuilder?: null
```

## Workaround 2: a named `Null` value

A static property makes the intent readable and gives you one place to define what "no value" means:

```csharp
// .NET 11, SDK 11.0.100, C# 15
#:property PublishAot=false
#:property Nullable=enable
using System;
using System.Text;

StringParam p = StringParam.Null; Console.WriteLine("IsNull=" + p.IsNull);
StringParam q = "";               Console.WriteLine("empty string IsNull=" + q.IsNull);
StringParam d = default;          Console.WriteLine("default IsNull=" + d.IsNull);

public ref struct StringParam
{
    private string? s;
    private StringBuilder? sb;

    public static StringParam Null => default;
    public bool IsNull => s is null && sb is null;

    public static implicit operator StringParam(string? s) => new StringParam { s = s };
    public static implicit operator StringParam(StringBuilder? sb) => new StringParam { sb = sb };
    public override string? ToString() => s ?? sb?.ToString();
}
```

```text
IsNull=True
empty string IsNull=False
default IsNull=True
```

Pair it with an `IsNull` property so callers never have to compare against `default` themselves. This is the shape most of the BCL uses for "empty" structs (`ImmutableArray<T>.Empty` vs `IsDefault`, `StringValues.Empty`), and it costs nothing at runtime.

## Workaround 3: an overload that catches `null` for method parameters

If the real pain is call sites like `Log(null)`, fix it at the method instead of at the type. Add one overload that takes `string?` and forwards:

```csharp
// .NET 11, SDK 11.0.100, C# 15
#:property PublishAot=false
#:property Nullable=enable
using System;
using System.Text;
using static Logger;

var sb = new StringBuilder("built");
StringParam existing = "existing";
int n = 42;
string? maybe = null;

Log(null);
Log("literal");
Log($"interp {n}");
Log(sb);
Log(existing);
Log(default);
Log(maybe);

static class Logger
{
    public static void Log(StringParam p) => Console.WriteLine("Log(StringParam) -> " + p.ToString());
    public static void Log(string? s) { Console.Write("Log(string?) forwards, "); Log((StringParam)s); }
}

public ref struct StringParam
{
    private string? v;
    public static implicit operator StringParam(string? s) => new StringParam { v = "from string: " + (s ?? "null") };
    public static implicit operator StringParam(StringBuilder? sb) => new StringParam { v = "from StringBuilder: " + (sb?.ToString() ?? "null") };
    public override string ToString() => v ?? "<default>";
}
```

```text
Log(string?) forwards, Log(StringParam) -> from string: null
Log(string?) forwards, Log(StringParam) -> from string: literal
Log(string?) forwards, Log(StringParam) -> from string: interp 42
Log(StringParam) -> from StringBuilder: built
Log(StringParam) -> from string: existing
Log(string?) forwards, Log(StringParam) -> from string: null
Log(string?) forwards, Log(StringParam) -> from string: null
```

This works because overload resolution is a different algorithm from conversion selection. For `Log(null)`, `Log(StringParam)` is not applicable (there is no conversion from `null` to `StringParam`), `Log(string?)` is, so it wins without any ambiguity. For `Log(sb)`, only `Log(StringParam)` is applicable. For `Log("literal")`, both are applicable and the identity conversion to `string` beats a user-defined conversion.

Check the output for behaviour changes before adopting it:

- `null`, string literals, interpolated strings and `string?` variables now go through `Log(string?)`, but they end in the same `StringParam` value as before, because the forwarder calls the same operator.
- `StringBuilder` and existing `StringParam` values still bind directly to `Log(StringParam)`.
- **`Log(default)` changed.** Before the overload it produced a zeroed struct (`<default>`). Now both overloads accept `default`, `string` is the better conversion target because `string` implicitly converts to `StringParam`, and the call becomes `Log((string?)null)`, which prints `from string: null`. If your type distinguishes "default" from "null string", that is a real change for existing callers.

Add exactly one such overload. Adding `Log(StringBuilder?)` as well brings the ambiguity straight back, this time as overload resolution's own error:

```text
error CS0121: The call is ambiguous between the following methods or properties: 'Logger.Log(string?)' and 'Logger.Log(System.Text.StringBuilder?)'
```

Choose the overload whose `null` meaning you want. For a "string or builder" parameter, `string?` is the natural choice because a null `string` is what most callers mean by `null`.

## Workaround 4: take `StringParam?` when the type is not a ref struct

For a normal `struct`, a nullable parameter accepts `null` directly and still lets the operators run for real values, because a user-defined conversion `S -> T` is also usable as `S -> T?`:

```csharp
// .NET 11, SDK 11.0.100, C# 15
#:property PublishAot=false
#:property Nullable=enable
using System;
using System.Text;

Log(null);
Log("literal");
Log(new StringBuilder("built"));

static void Log(StringParam? p) => Console.WriteLine(p.HasValue ? p.Value.ToString() : "no value (null)");

public struct StringParam
{
    private string? v;
    public static implicit operator StringParam(string? s) => new StringParam { v = "from string: " + (s ?? "null") };
    public static implicit operator StringParam(StringBuilder? sb) => new StringParam { v = "from StringBuilder: " + (sb?.ToString() ?? "null") };
    public override string ToString() => v ?? "<default>";
}
```

```text
no value (null)
from string: literal
from StringBuilder: built
```

`null` here is a third state (no value), separate from "a `StringParam` built from a null string". That can be a better model than either of the earlier workarounds. It is not available to the original `ref struct`, though: `Nullable<T>` requires a non-ref-struct `T`, so `StringParam?` on a ref struct fails with CS9244 ("The type 'StringParam' may not be a ref struct ... in order to use it as parameter 'T' in the generic type or method 'Nullable<T>'").

## Workaround 5: demote one operator to explicit

If one source type is rare at call sites, make its operator `explicit`. With only one implicit operator left, `null` has a unique target again:

```csharp
public static implicit operator StringParam(string? s) => /* ... */;
public static explicit operator StringParam(StringBuilder? sb) => /* ... */;

StringParam a = null;              // from string: null
StringParam b = (StringParam)sb;   // from StringBuilder: built
StringParam c = sb;                // CS0266: An explicit conversion exists (are you missing a cast?)
```

This is a breaking change for every caller that passes a `StringBuilder` without a cast, so it only makes sense before the API ships. It is the one option in this post that changes behaviour for non-null calls on purpose. The [difference between source-breaking and binary-breaking changes](/2026/10/what-is-the-difference-between-a-source-breaking-and-a-binary-breaking-change-in-a-dotnet-library/) matters here: turning `implicit` into `explicit` is both. Source that relied on the implicit conversion stops compiling, and already-compiled callers reference an `op_Implicit` method that no longer exists, so they fail at runtime with a `MissingMethodException` until they are rebuilt.

## Which one to pick

- **Most call sites pass `null` into a few methods:** the `string?` forwarding overload. Callers keep typing `null`, and only the `default` literal changes meaning.
- **You want a readable sentinel and do not mind a new name:** `StringParam.Null` plus `IsNull`.
- **The type does not need to be a `ref struct`:** `StringParam?` gives `null` its own state.
- **Quick local fix:** `default`, with the understanding that it bypasses your operators.

None of these make `StringParam p = null;` compile with both implicit operators in place. That is fixed by the spec, not by Roslyn, so do not expect a future language version flag to change it. The same rule (prefer the most specific type, fail when there is none) shows up elsewhere in the language, for example in the [C# 14 first-class span conversions](/2025/04/implicit-span-conversions-in-c-14-first-class-support-for-span-and-readonlyspan/) that changed which overload an array argument binds to, which in turn produced the [`Reverse()` overload breaking change](/2026/05/fix-csharp-14-overload-resolution-breaking-change-with-spans/). If you are still deciding whether a wrapper like this should be a `struct`, a `ref struct` or a class at all, the [record vs class vs struct decision matrix](/2026/05/record-vs-class-vs-struct-in-csharp-a-decision-matrix/) covers the tradeoffs, and [reading a span or ref struct property with reflection](/2026/12/how-to-read-a-span-or-ref-struct-property-with-reflection-in-csharp/) shows another place where `ref struct` restrictions leak into an API's design.

## Sources

- [C# standard, §10.5.4 User-defined implicit conversions](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#1054-user-defined-implicit-conversions) (most-encompassed source type rule)
- [C# standard, §10.2.7 Null literal conversions](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#1027-null-literal-conversions) and [§10.2.16 Default literal conversions](https://github.com/dotnet/csharpstandard/blob/draft-v8/standard/conversions.md#10216-default-literal-conversions)
- [User-defined explicit and implicit conversion operators, Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/operators/user-defined-conversion-operators)
- [`OverloadResolutionPriorityAttribute`, Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/api/system.runtime.compilerservices.overloadresolutionpriorityattribute)
- [ref struct types, Microsoft Learn](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/builtin-types/ref-struct)
- [Is there a way to have an implicit conversion operator from null without specifying the type of null? on Stack Overflow](https://stackoverflow.com/questions/79837337)
