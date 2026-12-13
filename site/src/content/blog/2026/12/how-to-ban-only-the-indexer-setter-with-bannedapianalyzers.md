---
title: "How to ban only the indexer setter (dictionary[key] = value) with BannedApiAnalyzers"
description: "BannedSymbols.txt cannot ban just a setter: RS0030 matches the property, never its set_ accessor. And on BannedApiAnalyzers 4.14.0 through 5.6.0 a P: indexer entry matches nothing at all. A tested .NET 11 matrix, the root cause, and a 100-line analyzer that bans only dictionary[key] = value."
pubDate: 2026-12-13
tags:
  - "csharp"
  - "dotnet-11"
  - "analyzers"
  - "roslyn"
---

**Short answer:** you can't do it with `BannedSymbols.txt`. Microsoft.CodeAnalysis.BannedApiAnalyzers resolves every property access to the property symbol, so an accessor ID such as `` M:System.Collections.Generic.Dictionary`2.set_Item(`0,`1) `` is accepted and silently never matches anything. Worse, on every current release (4.14.0 through 5.6.0) the indexer entry `` P:System.Collections.Generic.Dictionary`2.Item(`0) `` also matches nothing, so it doesn't even ban the getter and setter together; only 3.3.4 and older builds honour it. To flag `dictionary[key] = value` while still allowing `dictionary[key]` reads, you need a small custom analyzer that looks at `IPropertyReferenceOperation` in a write position. The full analyzer is below, about 100 lines, and it accepts the same doc-comment IDs the ban file uses. Everything here was built on .NET 11 (SDK 11.0.100, C# 15) on macOS 27 arm64 with BannedApiAnalyzers 3.3.4 through 5.6.0.

## What the ban file can and cannot express

The question comes from [a Stack Overflow thread](https://stackoverflow.com/questions/79958521) where a team wanted every `dictionary[key] = value` flagged, with a message pointing at `Add()` or an explicit `Replace()` extension. The two obvious entries are:

```text
P:System.Collections.Generic.Dictionary`2.Item(`0);Use Add() or Replace()
M:System.Collections.Generic.Dictionary`2.set_Item(`0,`1);Use Add() or Replace()
```

The format is the [documentation comment ID string](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/xmldoc/#id-strings), and the [BannedApiAnalyzers help page](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/BannedApiAnalyzers.Help.md) says any declared symbol can go in the file. `set_Item` is a declared symbol: it's a real method in metadata, and `DocumentationCommentId.GetSymbolsForDeclarationId` resolves it fine. So why does it do nothing?

Reading [`SymbolIsBannedAnalyzerBase.cs`](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/Core/SymbolIsBannedAnalyzerBase.cs) answers it. The analyzer registers one operation action and switches on the operation type. For property access it hits the `IMemberReferenceOperation` branch and checks `memberReference.Member`, which for `d["a"] = 2` is the `IPropertySymbol` for the indexer. It never asks which accessor the access will call. Accessor methods only reach the check through `IInvocationOperation`, and C# never produces an invocation of `set_Item`: you can't even write `d.set_Item("a", 2)` in C#, it's error CS0571 ("cannot explicitly call operator or accessor"). The accessor entry is valid, loads without RS0031 or any other complaint, and can never fire.

That's the design-level limit. There's a second problem on top of it.

## The test matrix on .NET 11

The test program exercises every way C# can write through an indexer, plus a plain read, an interface access, and a second dictionary type:

```csharp
// .NET 11 (SDK 11.0.100), C# 15
using System.Collections.Concurrent;
using System.Collections.Generic;

var d = new Dictionary<string, int>();
d.Add("a", 1);

int read = d["a"];                                    // 8: getter only
d["a"] = 2;                                           // 9: simple assignment
d["a"] += 1;                                          // 10: compound assignment
d["a"]++;                                             // 11: increment
var init = new Dictionary<string, int> { ["b"] = 3 }; // 12: index initializer
(d["x"], d["y"]) = (4, 5);                            // 13: deconstruction
IDictionary<string, int> asInterface = d;
asInterface["c"] = 6;                                 // 15: through IDictionary<,>
var names = new Dictionary<int, string?>();
names[1] ??= "one";                                   // 17: null-coalescing assignment
var cd = new ConcurrentDictionary<string, int>();
cd["z"] = 7;                                          // 19: another IDictionary<,> implementation
bool ok = d.TryGetValue("a", out var v);              // 20: unrelated read
System.Console.WriteLine($"{read} {init.Count} {asInterface.Count} {names[1]} {cd.Count} {ok} {v}");
```

The project references the analyzer package with a version property so the same build can be repeated per version:

```xml
<!-- App.csproj, SDK 11.0.100 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <BanVer Condition="'$(BanVer)'==''">5.6.0</BanVer>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.CodeAnalysis.BannedApiAnalyzers" Version="$(BanVer)" PrivateAssets="all" />
    <AdditionalFiles Include="BannedSymbols.txt" />
  </ItemGroup>
</Project>
```

Each row below is one `BannedSymbols.txt` content and one `dotnet build --no-incremental -p:BanVer=<version>`, counting the RS0030 warnings:

| `BannedSymbols.txt` entry | 3.3.4 | 4.14.0, 5.0.0, 5.3.0, 5.6.0 |
| --- | --- | --- |
| `` P:System.Collections.Generic.Dictionary`2.Item(`0) `` | getter and every setter use (lines 8 to 13, 17, plus the `names[1]` read on line 21) | **nothing** |
| `` M:System.Collections.Generic.Dictionary`2.set_Item(`0,`1) `` | nothing | nothing |
| `` M:System.Collections.Generic.Dictionary`2.get_Item(`0) `` | nothing | nothing |
| `` P:System.Collections.Generic.IDictionary`2.Item(`0) `` | not tested | nothing (line 15 included) |
| `` P:System.Collections.Generic.Dictionary`2.Count `` | not tested | `init.Count` on line 21 |
| `P:System.Text.StringBuilder.Length` | not tested | getter and setter |
| `M:System.Text.StringBuilder.set_Length(System.Int32)` | not tested | nothing |

The last three rows were added to separate "indexers are broken" from "properties are broken". A normal property entry works on 5.6.0 and still bans reads and writes together. A normal property's `set_` accessor entry is dead, just like the indexer's. Only the indexer `P:` entry changes behaviour between versions.

Note also that the 3.3.4 `P:` result is exactly what the Stack Overflow asker described: the indexer gets banned, the getter with it. That's the best BannedApiAnalyzers has ever offered for this case.

## Why P: indexer entries stopped matching

Bisecting the prerelease feed on nuget.org pins the change between `3.3.5-beta1.23165.1` (works, 7 warnings) and `3.3.5-beta1.23225.2` (0 warnings). Every build after that, including all of 3.11.0-beta1, 3.12.0-beta1, and the stable 4.14.0 and 5.x releases, reports nothing. The arcade build numbers decode to mid-March and late April 2023, and in that window [dotnet/roslyn-analyzers#6568](https://github.com/dotnet/roslyn-analyzers/pull/6568), "Reduce excessive allocations in BannedSymbols analyzer", merged on 2023-04-04.

That PR replaced the up-front symbol resolution with a name lookup. The ban file is now parsed by [`DocumentationCommentIdParser`](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/Core/DocumentationCommentIdParser.cs) into a `(ContainerName, SymbolName)` key, and at analysis time the analyzer only does the full symbol comparison if `(symbol.ContainingSymbol.Name, symbol.Name)` hits that dictionary. For `` P:...Dictionary`2.Item(`0) `` the parsed key is `("Dictionary", "Item")`. But Roslyn's C# `IPropertySymbol.Name` for an indexer is `"this[]"` (`WellKnownMemberNames.Indexer`); `"Item"` is only its `MetadataName`. The key never matches, and nothing is reported. Plain properties like `Count` have the same name in both places, which is why they still work.

This is an inference from reading the current source plus the bisect, not a confirmed upstream bug report. The practical consequence is the same either way: if you have an indexer entry in a ban file on a current package version, it's doing nothing, and BannedApiAnalyzers has no "unused entry" warning to tell you.

## A setter-only ban as a 100-line analyzer

The fix is to write the check BannedApiAnalyzers doesn't make: find property references that are assignment targets, take `IPropertySymbol.SetMethod`, and compare it with a list of banned setters. Reusing doc-comment IDs keeps the configuration in the same shape as `BannedSymbols.txt`, so the entry the asker originally tried now does what it says.

The analyzer project targets netstandard2.0, as every analyzer must:

```xml
<!-- SetterBan.csproj -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>netstandard2.0</TargetFramework>
    <LangVersion>latest</LangVersion>
    <Nullable>enable</Nullable>
    <EnforceExtendedAnalyzerRules>true</EnforceExtendedAnalyzerRules>
    <IsRoslynComponent>true</IsRoslynComponent>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.CodeAnalysis.CSharp" Version="4.14.0" PrivateAssets="all" />
  </ItemGroup>
</Project>
```

And the analyzer:

```csharp
// netstandard2.0 analyzer, Microsoft.CodeAnalysis.CSharp 4.14.0, consumed by SDK 11.0.100
using System;
using System.Collections.Generic;
using System.Collections.Immutable;
using System.IO;
using System.Linq;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Operations;

namespace SetterBan;

[DiagnosticAnalyzer(LanguageNames.CSharp)]
public sealed class BannedSetterAnalyzer : DiagnosticAnalyzer
{
    public static readonly DiagnosticDescriptor Rule = new(
        id: "SB0001",
        title: "Banned property or indexer setter",
        messageFormat: "The setter of '{0}' is banned in this project{1}",
        category: "ApiDesign",
        defaultSeverity: DiagnosticSeverity.Warning,
        isEnabledByDefault: true);

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => [Rule];

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterCompilationStartAction(start =>
        {
            // setter symbol -> optional message
            var banned = new Dictionary<IMethodSymbol, string>(SymbolEqualityComparer.Default);
            foreach (var file in start.Options.AdditionalFiles
                         .Where(f => Path.GetFileName(f.Path).Equals("BannedSetters.txt", StringComparison.OrdinalIgnoreCase)))
            {
                foreach (var raw in file.GetText(start.CancellationToken)?.Lines.Select(l => l.ToString()) ?? [])
                {
                    var line = raw.Trim();
                    if (line.Length == 0 || line.StartsWith("//", StringComparison.Ordinal)) continue;
                    var parts = line.Split([';'], 2);
                    var message = parts.Length > 1 ? ": " + parts[1].Trim() : "";
                    // Accept the accessor ID (M:...set_Item(...)) or the property ID (P:...Item(...)).
                    foreach (var symbol in DocumentationCommentId.GetSymbolsForDeclarationId(parts[0].Trim(), start.Compilation))
                    {
                        var setter = symbol switch
                        {
                            IMethodSymbol { MethodKind: MethodKind.PropertySet } m => m,
                            IPropertySymbol p => p.SetMethod,
                            _ => null,
                        };
                        if (setter is not null) banned[setter.OriginalDefinition] = message;
                    }
                }
            }
            if (banned.Count == 0) return;

            start.RegisterOperationAction(ctx =>
            {
                var reference = (IPropertyReferenceOperation)ctx.Operation;
                if (!IsWrite(reference) || reference.Property.SetMethod is not { } setter) return;
                if (FindBan(setter, banned) is { } hit)
                {
                    ctx.ReportDiagnostic(Diagnostic.Create(Rule, reference.Syntax.GetLocation(),
                        hit.Key.AssociatedSymbol?.ToDisplayString() ?? hit.Key.ToDisplayString(), hit.Value));
                }
            }, OperationKind.PropertyReference);
        });
    }

    // Matches the setter itself, a base setter it overrides, or an interface setter it implements.
    private static KeyValuePair<IMethodSymbol, string>? FindBan(IMethodSymbol setter, Dictionary<IMethodSymbol, string> banned)
    {
        for (var current = setter; current is not null; current = current.OverriddenMethod)
        {
            if (banned.TryGetValue(current.OriginalDefinition, out var msg))
                return new(current.OriginalDefinition, msg);
        }
        var type = setter.ContainingType;
        foreach (var entry in banned)
        {
            if (entry.Key.ContainingType.TypeKind != TypeKind.Interface) continue;
            foreach (var iface in type.AllInterfaces.Where(i => SymbolEqualityComparer.Default.Equals(i.OriginalDefinition, entry.Key.ContainingType)))
            {
                var ifaceSetter = iface.GetMembers().OfType<IMethodSymbol>()
                    .FirstOrDefault(m => SymbolEqualityComparer.Default.Equals(m.OriginalDefinition, entry.Key));
                if (ifaceSetter is not null &&
                    SymbolEqualityComparer.Default.Equals(type.FindImplementationForInterfaceMember(ifaceSetter), setter))
                    return entry;
            }
        }
        return null;
    }

    // True when the property reference is the target of a write: =, op=, ??=, ++/--,
    // an index initializer ({ [k] = v }), or one slot of a deconstruction.
    private static bool IsWrite(IPropertyReferenceOperation reference)
    {
        IOperation current = reference;
        while (current.Parent is ITupleOperation tuple) current = tuple;  // (d[a], d[b]) = ...
        return current.Parent switch
        {
            IAssignmentOperation a => a.Target == current,               // simple, compound, ??=, deconstruction
            IIncrementOrDecrementOperation inc => inc.Target == current,
            _ => false,
        };
    }
}
```

A few decisions in there are worth spelling out:

- **`IAssignmentOperation` is the common base** of `ISimpleAssignmentOperation`, `ICompoundAssignmentOperation`, `ICoalesceAssignmentOperation` and `IDeconstructionAssignmentOperation`, so one `Target == current` check covers `=`, `+=`, `??=` and the tuple form. An index initializer `{ ["b"] = 3 }` is also lowered to a simple assignment whose target is a property reference on the implicit receiver, so it needs no special case.
- **Deconstruction** puts each slot inside an `ITupleOperation`, so the walk climbs through the tuple before checking the parent.
- **Matching on `OriginalDefinition`** is what makes one entry cover `Dictionary<string, int>`, `Dictionary<int, string?>` and every other construction of the generic type.
- **The interface branch** means a single `` IDictionary`2.set_Item `` entry covers every implementation, including ones you don't know about, using `FindImplementationForInterfaceMember` so an unrelated indexer with the same signature isn't flagged.

Wire it into the consuming project with a project reference marked as an analyzer, or pack it into a NuGet package under `analyzers/dotnet/cs`:

```xml
<ItemGroup>
  <AdditionalFiles Include="BannedSetters.txt" />
  <ProjectReference Include="../SetterBan/SetterBan.csproj"
                    OutputItemType="Analyzer"
                    ReferenceOutputAssembly="false" />
</ItemGroup>
```

Then `BannedSetters.txt`:

```text
// one setter per line, doc-comment ID, optional ;message
M:System.Collections.Generic.Dictionary`2.set_Item(`0,`1);Use Add() or Replace() to state your intent
```

Building the test program from the matrix with that file gives exactly the writes, and not the read on line 8:

```text
Program.cs(9,1):   warning SB0001: The setter of 'System.Collections.Generic.Dictionary<TKey, TValue>.this[TKey]' is banned in this project: Use Add() or Replace() to state your intent
Program.cs(10,1):  warning SB0001: ...
Program.cs(11,1):  warning SB0001: ...
Program.cs(12,42): warning SB0001: ...
Program.cs(13,2):  warning SB0001: ...
Program.cs(13,10): warning SB0001: ...
Program.cs(17,1):  warning SB0001: ...
```

Lines 15 (`IDictionary<,>` variable) and 19 (`ConcurrentDictionary`) are not flagged, because neither one calls `Dictionary<,>.set_Item`. The `` P:System.Collections.Generic.Dictionary`2.Item(`0) `` form of the entry produced the identical seven warnings. Switching the file to the interface entry:

```text
M:System.Collections.Generic.IDictionary`2.set_Item(`0,`1);Use Add() or Replace()
```

flags lines 9, 10, 11, 12, 13 (twice), 15, 17 and 19, which is what most teams actually want: the intent is "no blind upserts into any dictionary", not "no blind upserts into this one concrete class". The same analyzer handles ordinary properties: `M:System.Text.StringBuilder.set_Length(System.Int32)` flagged `sb.Length = 1` and left `Console.WriteLine(sb.Length)` alone.

Building the analyzer project itself raises one warning, `RS2008: Enable analyzer release tracking`. Add `AnalyzerReleases.Shipped.md` and `AnalyzerReleases.Unshipped.md` as additional files if you're publishing the analyzer, or put `<NoWarn>RS2008</NoWarn>` in its csproj for an in-repo rule.

## Edge cases the setter ban does not catch

The diagnostic is about one syntax shape. Teams that adopt it should know where the same effect sneaks through:

- **`TryAdd`, `CollectionsMarshal.GetValueRefOrAddDefault`, and `ref` returns** write to the dictionary without touching the indexer setter. If the goal is "every insert must be explicit", `GetValueRefOrAddDefault` is the one to add to `BannedSymbols.txt` as an `M:` entry; ordinary methods still work fine there, since they arrive through `IInvocationOperation`.
- **`??=` on a dictionary reads first.** Line 17 compiles and is flagged, but at runtime it throws `KeyNotFoundException` for a missing key because `names[1] ??= "one"` calls the getter before deciding to set. It's a write that is also a bug, which is a decent argument for banning it.
- **Compound assignment and `++` call both accessors.** The custom rule flags them because the setter is called. BannedApiAnalyzers 3.3.4 with a `P:` entry flagged them once each, since it saw one property reference.
- **Collection initializers** (`new Dictionary<string, int> { { "b", 3 } }`) call `Add`, not the indexer, so they're not flagged. Index initializers (`{ ["b"] = 3 }`) use the setter and are.
- **Reflection and `dynamic`** never reach a compile-time operation of type `PropertyReference`, so no analyzer sees them.
- **Analyzer reference version:** the `Microsoft.CodeAnalysis.CSharp` version your analyzer compiles against must not be newer than the compiler that loads it, or the compiler skips the analyzer with warning CS9057. Pick the oldest Roslyn version your team's IDEs and SDKs ship; SDK 11.0.100 loaded the 4.14.0-based analyzer without complaint.

If you only need the coarse behaviour, ban both getter and setter, and can stay on 3.3.4, the original `P:` entry still works there. It was published in January 2023 and pinning an analyzer package that old to keep one ban entry alive is fragile, so the custom rule is the better long-term answer.

## Related reading

- The [NetArchTest dependency post](/2026/12/netarchtest-havedependencyon-assembly-vs-namespace-dependencies/) uses BannedApiAnalyzers 5.6.0 for namespace bans, which still work because namespace entries are keyed by their real names.
- If the new SB0001 warnings should block CI but not local builds, see [TreatWarningsAsErrors without sabotaging dev builds](/2026/01/treatwarningsaserrors-without-sabotaging-dev-builds-net-10/).
- Another case of an analyzer staying silent where you'd expect a warning: [why CA1001 does not fire for a disposable auto-property](/2026/12/why-ca1001-does-not-fire-for-a-disposable-auto-property-in-csharp/).
- The same project-reference wiring (`OutputItemType="Analyzer"`) is used by generators, covered in [what a source generator is and when you need one](/2026/06/what-is-a-source-generator-and-when-do-i-need-one/).
- For a related "make the analyzer see through my wrapper" problem, see [reusing a structured log message without violating CA2254](/2026/12/how-to-reuse-a-structured-log-message-without-violating-ca2254/).

## Sources

- [BannedApiAnalyzers help: ban file format and RS0030](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/BannedApiAnalyzers.Help.md)
- [`SymbolIsBannedAnalyzerBase.cs`](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/Core/SymbolIsBannedAnalyzerBase.cs) and [`DocumentationCommentIdParser.cs`](https://github.com/dotnet/roslyn/blob/main/src/RoslynAnalyzers/Microsoft.CodeAnalysis.BannedApiAnalyzers/Core/DocumentationCommentIdParser.cs) in dotnet/roslyn
- [dotnet/roslyn-analyzers#6568: Reduce excessive allocations in BannedSymbols analyzer](https://github.com/dotnet/roslyn-analyzers/pull/6568)
- [Microsoft.CodeAnalysis.BannedApiAnalyzers versions on nuget.org](https://www.nuget.org/packages/Microsoft.CodeAnalysis.BannedApiAnalyzers#versions-body-tab)
- [Documentation comment ID strings](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/xmldoc/#id-strings)
- [`DocumentationCommentId.GetSymbolsForDeclarationId`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.codeanalysis.documentationcommentid.getsymbolsfordeclarationid)
- [Stack Overflow: How to ban only the setter of an indexer](https://stackoverflow.com/questions/79958521)
