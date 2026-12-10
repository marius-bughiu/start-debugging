---
title: "Why CA1001 does not fire for a disposable auto-property in C#"
description: "On the .NET 10 and 11 SDKs, CA1001 only sees disposable fields assigned with new. An auto-property initializer is a different operation, so it is missed. Fixed for the .NET 12 SDK; until then use an explicit field."
pubDate: 2026-12-10
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "code-analysis"
  - "idisposable"
---

`public MemoryStream Data = new();` in a class that is not `IDisposable` raises CA1001 ("Types that own disposable fields should be disposable"), but `public MemoryStream Data { get; } = new();` does not, even though the compiler turns the second line into almost the same private field. The reason is a gap in the analyzer, not a design decision about properties: CA1001 only counts an assignment when Roslyn reports it as a field initializer or a field assignment, and an auto-property initializer is reported as a property initializer. It is fixed in [dotnet/sdk#56451](https://github.com/dotnet/sdk/pull/56451), merged on 2026-10-12 for the .NET 12 SDK, and it is not in SDK 11.0.100 or the 11.0.1xx and 11.0.2xx branches. Until you can use the .NET 12 SDK, write the backing field yourself, and turn the rule on, because it is off by default.

Every result below was reproduced with SDK 11.0.100 (the analyzers that ship inside it, `Microsoft.CodeAnalysis.NetAnalyzers.dll`), `net11.0`, C# 14, on macOS 27.0.1 on an Apple M4. Analyzer behavior does not depend on the OS. The question came from [Stack Overflow](https://stackoverflow.com/questions/79931454), where the asker also filed [dotnet/sdk#54089](https://github.com/dotnet/sdk/issues/54089).

## The rule is off unless you turn it on

Before chasing the property case, make sure you would see CA1001 at all. Its docs page lists it as "Enabled by default in .NET 11: No". A fresh class library on SDK 11.0.100 builds the field case without a single diagnostic. Either of these turns it on:

```ini
# .editorconfig, .NET 11 SDK 11.0.100
[*.cs]
dotnet_diagnostic.CA1001.severity = warning
dotnet_diagnostic.CA2213.severity = warning
```

```xml
<!-- .csproj, .NET 11 SDK 11.0.100 -->
<PropertyGroup>
  <AnalysisMode>Recommended</AnalysisMode>
</PropertyGroup>
```

`AnalysisMode` set to `Recommended` or `All` both report CA1001 as a warning. The CA2213 line comes into play later in this post.

## Seventeen ways to own a disposable, and which ones CA1001 sees

With the rule enabled, this file covers the common ways a class ends up holding an `IDisposable`:

```csharp
// .NET 11 SDK 11.0.100, C# 14, net11.0
using System;
using System.IO;
using System.Threading;

public class A_FieldNew { public MemoryStream Data = new(); }
public class B_AutoProperty { public MemoryStream Data { get; } = new(); }
public class C_FieldNewInCtor { private readonly MemoryStream _data; public C_FieldNewInCtor() { _data = new MemoryStream(); } }
public class D_FieldFromFactory { private readonly MemoryStream _data = Create(); static MemoryStream Create() => new(); }
public class E_FieldFromCtorParam { private readonly MemoryStream _data; public E_FieldFromCtorParam(MemoryStream data) { _data = data; } }
public class F_FieldKeywordProperty { public MemoryStream Data { get => field; } = new(); }
public class G_FieldKeywordSetter { public MemoryStream Data { get; set => field = value ?? throw new ArgumentNullException(); } = new(); }
public class H_PrimaryCtorCaptured(MemoryStream data) { public long Len => data.Length; }
public class I_PrimaryCtorFieldInit(int capacity) { private readonly MemoryStream _data = new(capacity); }
public class J_InterfaceTypedField { private readonly IDisposable _data = new MemoryStream(); }
public class L_StaticField { private static readonly MemoryStream s_data = new(); }
public class M_AssignedInMethod { private MemoryStream? _data; public void Open() => _data = new MemoryStream(); }
public class N_CtsField { private readonly CancellationTokenSource _cts = new(); }
public class O_ExplicitBackingField { private readonly MemoryStream _data = new(); public MemoryStream Data => _data; }
public class P_NullCoalesceInCtor { private readonly MemoryStream _data; public P_NullCoalesceInCtor(MemoryStream? d) { _data = d ?? new MemoryStream(); } }
public class S_AutoPropAssignedInCtor { public CancellationTokenSource Cts { get; } public S_AutoPropAssignedInCtor() { Cts = new CancellationTokenSource(); } }
public class T_FieldKeywordAssignedInAccessor { public CancellationTokenSource Cts { get { if (field is null) field = new CancellationTokenSource(); return field; } } }
```

`dotnet build --no-incremental` on SDK 11.0.100 reports CA1001 for exactly eight of them:

```text
warning CA1001: Type 'A_FieldNew' owns disposable field(s) 'Data' but is not disposable
warning CA1001: Type 'C_FieldNewInCtor' owns disposable field(s) '_data' but is not disposable
warning CA1001: Type 'I_PrimaryCtorFieldInit' owns disposable field(s) '_data' but is not disposable
warning CA1001: Type 'J_InterfaceTypedField' owns disposable field(s) '_data' but is not disposable
warning CA1001: Type 'M_AssignedInMethod' owns disposable field(s) '_data' but is not disposable
warning CA1001: Type 'N_CtsField' owns disposable field(s) '_cts' but is not disposable
warning CA1001: Type 'O_ExplicitBackingField' owns disposable field(s) '_data' but is not disposable
warning CA1001: Type 'T_FieldKeywordAssignedInAccessor' owns disposable field(s) '<Cts>k__BackingField' but is not disposable
```

Put as a table:

| Case | How the disposable gets in | CA1001 on SDK 11.0.100 |
|------|----------------------------|------------------------|
| A | Field initializer `= new()` | Yes |
| B | Auto-property initializer `{ get; } = new()` | **No** |
| C | `new` assigned to a field in the constructor | Yes |
| D | Field initialized from a factory method | No |
| E | Field assigned from a constructor parameter | No (correct: not owned) |
| F | `field` keyword property with initializer | **No** |
| G | `field` keyword setter plus initializer | **No** |
| H | Captured primary constructor parameter | No (correct: not owned) |
| I | Field initializer using a primary constructor parameter | Yes |
| J | Field typed as `IDisposable` | Yes |
| L | Static field | No (by design) |
| M | `new` assigned to a field in an ordinary method | Yes |
| N | `CancellationTokenSource` field | Yes |
| O | Explicit private field behind a get-only property | Yes |
| P | `d ?? new MemoryStream()` in the constructor | No |
| S | `new` assigned to an auto-property in the constructor | **No** |
| T | `field = new(...)` inside a `field` keyword accessor | Yes, with the compiler name `<Cts>k__BackingField` |

The bold rows are the bug from the question. The others show what the rule actually means by "owns".

## Why the analyzer misses the property: field initializer vs property initializer

The analyzer lives in `TypesThatOwnDisposableFieldsShouldBeDisposable.cs` in the [dotnet/sdk](https://github.com/dotnet/sdk) repository, where the .NET code analyzers moved from roslyn-analyzers. In the version that ships in SDK 11.0.100 it does three things for every class that is not itself disposable:

1. It collects every non-static field whose type implements `IDisposable` or `IAsyncDisposable` from `namedType.GetMembers().OfType<IFieldSymbol>()`.
2. It registers for two operation kinds: `OperationKind.SimpleAssignment` and `OperationKind.FieldInitializer`.
3. It marks a field as owned only when the assigned value, after stripping conversions, is an `ObjectCreation` operation, in other words a `new` expression.

The compiler-generated backing field of an auto-property does show up in step 1. `GetMembers()` returns it, with `IsImplicitlyDeclared` set and `AssociatedSymbol` pointing at the property. The problem is step 2. For `public MemoryStream Data { get; } = new();`, Roslyn's operation tree has an `IPropertyInitializerOperation` whose `InitializedProperties` contains `Data`, not an `IFieldInitializerOperation` for `<Data>k__BackingField`. The analyzer never subscribes to property initializers, so the backing field is found and then never marked as owned. The same happens for case S: `Cts = new CancellationTokenSource()` in a constructor is a simple assignment, but its target is an `IPropertyReferenceOperation`, and the analyzer only checks `IFieldReferenceOperation` targets.

The `field` keyword cases confirm it. In F and G the initializer is still a property initializer, so nothing is reported. In T the accessor assigns `field` directly, which is a field reference to the synthesized backing field, and CA1001 fires immediately, using the compiler's mangled name in the message. There is no rule that says properties do not count. It is purely about which operation the analyzer listens to.

Step 3 explains rows D and P. `Create()` is an invocation, and `d ?? new MemoryStream()` is a coalesce operation, so neither is `ObjectCreation`. That part is a deliberate heuristic: the rule cannot know whether a factory hands you a new object or a shared one, so it only claims ownership when it sees `new`. Row E and row H are the same heuristic working in your favor. A class that receives a stream from its caller usually does not own it, and the rule stays quiet.

## What changed in the .NET 12 SDK

[dotnet/sdk#56451](https://github.com/dotnet/sdk/pull/56451) ("Fix CA1001 for disposable auto-properties") was merged into `main` on 2026-10-12 with the `12.0-preview1` milestone and closes [#54089](https://github.com/dotnet/sdk/issues/54089). The new version of the analyzer:

- builds a second set of disposable properties from the backing fields where `IsImplicitlyDeclared` is true and `AssociatedSymbol` is an `IPropertySymbol`,
- also registers for `OperationKind.PropertyInitializer` and reports when the initializer value is an object creation,
- also handles a simple assignment whose target is a property reference to one of those properties, which covers case S.

The diagnostic then names the property (`'Data'`), not the backing field. The same object-creation rule still applies, so a property initialized from a factory method (the property version of case D) will still not be reported.

As of this writing, the source file on the `release/11.0.1xx` and `release/11.0.2xx` branches does not contain the `PropertyInitializer` handling, and nuget.org lists no `Microsoft.CodeAnalysis.NetAnalyzers` package newer than `11.0.101`, so there is no supported way to get the fix on .NET 11 today. It will arrive with the .NET 12 SDK previews, or with a 12.0 preview of the `Microsoft.CodeAnalysis.NetAnalyzers` package once one is published.

## What to do on the .NET 10 and 11 SDKs

### Write the backing field yourself for disposables you create

Row O is the simplest fix that works on every SDK. It costs one line and makes the ownership visible to anyone reading the class:

```csharp
// .NET 11 SDK 11.0.100, C# 14
public class MyService
{
    private readonly MemoryStream _dataStream = new();
    public MemoryStream DataStream => _dataStream;
}
```

CA1001 now reports `MyService`, and once you implement `IDisposable` CA2213 checks that `Dispose` actually disposes the field (with one caveat for `MemoryStream`, covered below). If you prefer the C# 14 `field` keyword, assigning `field` inside the accessor (row T) is also detected, but the diagnostic shows the mangled name `<Cts>k__BackingField`, which is harder to read than a named field.

### Implement IDisposable anyway, and let review cover the rest

The rule is a safety net, not a proof. Rows D and P show that any disposable you obtain through a factory, `??`, a conditional, or a pattern will slip past it on every SDK version. If a class creates or takes ownership of something disposable, implement `IDisposable` (or `IAsyncDisposable`, which CA1001 also counts) regardless of what the analyzer says:

```csharp
// .NET 11, C# 14
public sealed class MyService : IDisposable
{
    public MemoryStream DataStream { get; } = new();

    public void Dispose() => DataStream.Dispose();
}
```

### Add a reflection test that sees compiler-generated fields

If you want a stricter net today, a unit test can do what the analyzer does not: look at the fields the compiler actually emitted, backing fields and primary constructor captures included. This console version runs against the same assembly as the table above:

```csharp
// .NET 11.0.0, C# 14
using System.Reflection;

var assembly = typeof(A_FieldNew).Assembly;
foreach (var (type, field) in FindUndisposedOwners(assembly).OrderBy(x => x.Type.Name))
    Console.WriteLine($"{type.Name,-34} {field.Name}");

static IEnumerable<(Type Type, FieldInfo Field)> FindUndisposedOwners(Assembly assembly)
{
    const BindingFlags Instance = BindingFlags.Instance | BindingFlags.Public
        | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;
    foreach (var type in assembly.GetTypes())
    {
        if (!type.IsClass || IsDisposable(type)) continue;
        foreach (var field in type.GetFields(Instance))
            if (IsDisposable(field.FieldType))
                yield return (type, field);
    }
}

static bool IsDisposable(Type t) =>
    typeof(IDisposable).IsAssignableFrom(t) || typeof(IAsyncDisposable).IsAssignableFrom(t);
```

Output on .NET 11.0.0:

```text
A_FieldNew                         Data
B_AutoProperty                     <Data>k__BackingField
C_FieldNewInCtor                   _data
D_FieldFromFactory                 _data
E_FieldFromCtorParam               _data
F_FieldKeywordProperty             <Data>k__BackingField
G_FieldKeywordSetter               <Data>k__BackingField
H_PrimaryCtorCaptured              <data>P
I_PrimaryCtorFieldInit             _data
J_InterfaceTypedField              _data
M_AssignedInMethod                 _data
N_CtsField                         _cts
O_ExplicitBackingField             _data
P_NullCoalesceInCtor               _data
Q_InitOnlyRequired                 <Data>k__BackingField
S_AutoPropAssignedInCtor           <Cts>k__BackingField
T_FieldKeywordAssignedInAccessor   <Cts>k__BackingField
U_FieldKeywordCoalesce             <Cts>k__BackingField
```

(Q is `public required MemoryStream Data { get; init; }` and U is `Cts => field ??= new CancellationTokenSource()`, neither of which CA1001 reports.) Reflection cannot tell ownership from a borrowed reference, so E, H and Q appear too, and in a real codebase so would every class that receives a `DbContext` or `HttpClient` through dependency injection. To use this as a test, scope it to your own namespaces and keep an allowlist of types that are known to borrow their disposables. It is noisier than the analyzer, but it is the only option here that catches rows B, D, F, G, P, S and U today.

## CA2213 has the same blind spot, and skips MemoryStream entirely

CA2213 ("Disposable fields should be disposed") is the companion rule: once a class is `IDisposable`, it checks that `Dispose` disposes each owned field. Its analyzer, `DisposableFieldsShouldBeDisposed.cs`, also registers for `FieldInitializer` and field references only, so on SDK 11.0.100 this produces nothing for the property:

```csharp
// .NET 11 SDK 11.0.100, C# 14, CA2213 enabled
public sealed class V_Ca2213AutoProp : IDisposable
{
    public CancellationTokenSource Cts { get; } = new();
    public void Dispose() { } // no CA2213
}

public sealed class X_Ca2213Field : IDisposable
{
    private readonly CancellationTokenSource _cts = new();
    public void Dispose() { } // CA2213: contains field '_cts' ... never disposed
}
```

The fix in #56451 only touched CA1001, so this CA2213 gap is still in the analyzer on `main`.

There is a second surprise if you test CA2213 with the `MemoryStream` from the original question: it never fires, even for a plain field. The shared `DisposeAnalysisHelper` has an `IsDisposableTypeNotRequiringToBeDisposed` check that leaves out `Task` and its subclasses, `StringReader`, and `MemoryStream`, because disposing them does not release anything that the garbage collector would not. CA1001 does not use that check, which is why the field version of the question's `MemoryStream` example reports CA1001 but would never report CA2213. In a test project with `HttpClient`, `FileStream`, `CancellationTokenSource` and `MemoryStream` fields and an empty `Dispose`, SDK 11.0.100 reported CA2213 for the first three only. Neither docs page mentions this exclusion, so if you are writing a repro for either rule, use a `FileStream` or a `CancellationTokenSource` instead.

## Gotchas when reading CA1001 results

- **Excluded types and symbols.** CA1001 honors `dotnet_code_quality.CA1001.excluded_symbol_names` and `excluded_type_names_with_derived_types` in `.editorconfig`. If a teammate added an exclusion for a base stream type, the field case goes silent too.
- **The type itself is checked as a whole.** The analyzer bails out early when the containing type implements `IDisposable` or `IAsyncDisposable`, including through a base class, so CA1001 never tells you a subclass forgot to dispose its own new fields. That is CA2213's job (with the gaps above), and CA2215 checks that you call the base `Dispose`.
- **Incremental builds hide changes.** When you flip severities or `AnalysisMode` from the command line, use `dotnet build --no-incremental`. Otherwise MSBuild may skip the compile and you see the old diagnostics.
- **Static fields are never reported.** Row L is by design: a static disposable lives for the life of the process, and the rule is about instance ownership.

## Related

- The [C# 14 `field` keyword and field-backed properties](/2025/04/c-14-the-field-keyword-and-field-backed-properties/) explains why `field` gives you a named backing field without a declaration, which is what makes row T detectable.
- [How to implement and consume IAsyncDisposable with await using](/2026/07/how-to-implement-and-consume-iasyncdisposable-with-await-using-in-csharp/) covers the async side, which CA1001 treats as disposable too.
- [Fix: MemberNotNull has no effect on a static factory method](/2026/10/fix-membernotnull-has-no-effect-on-a-static-factory-method/) is another case where a C# analyzer only sees one shape of initialization.
- [Fix CA1070: Do not declare event fields as virtual](/2026/08/fix-ca1070-do-not-declare-event-fields-as-virtual/) is another Design-category rule that behaves differently for compiler-generated members.
- [C# 12 primary constructors](/2023/07/c-12-primary-constructors/) explains the captured `<data>P` field in row H.

## Sources

- [CA1001: Types that own disposable fields should be disposable](https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca1001) (Microsoft Learn)
- [CA2213: Disposable fields should be disposed](https://learn.microsoft.com/dotnet/fundamentals/code-analysis/quality-rules/ca2213) (Microsoft Learn)
- [dotnet/sdk#54089: CA1001 doesn't get triggered for an auto-implemented property's backing field](https://github.com/dotnet/sdk/issues/54089)
- [dotnet/sdk#56451: Fix CA1001 for disposable auto-properties](https://github.com/dotnet/sdk/pull/56451)
- [TypesThatOwnDisposableFieldsShouldBeDisposable.cs](https://github.com/dotnet/sdk/blob/main/src/Microsoft.CodeAnalysis.NetAnalyzers/src/Microsoft.CodeAnalysis.NetAnalyzers/Microsoft.CodeQuality.Analyzers/ApiDesignGuidelines/TypesThatOwnDisposableFieldsShouldBeDisposable.cs) and [DisposeAnalysisHelper.cs](https://github.com/dotnet/sdk/blob/main/src/Microsoft.CodeAnalysis.NetAnalyzers/src/Utilities/FlowAnalysis/FlowAnalysis/Analysis/DisposeAnalysis/DisposeAnalysisHelper.cs) in dotnet/sdk
- [Original Stack Overflow question](https://stackoverflow.com/questions/79931454)
