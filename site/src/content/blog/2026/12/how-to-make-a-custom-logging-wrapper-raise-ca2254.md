---
title: "How to make your own logging wrapper warn like CA2254 in .NET"
description: "CA2254 never fires through a custom Info(this ILogger, string message, params object[]) wrapper, and no attribute switches it on. Tested on .NET 11 SDK 11.0.100: why the analyzer ignores your method, why the namespace trick backfires, what an interpolated-string-handler overload catches, and a 70-line analyzer that matches CA2254 call for call."
pubDate: 2026-12-15
template: how-to
tags:
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "logging"
  - "code-analysis"
  - "roslyn"
---

There is no attribute that makes CA2254 ("Template should be a static expression") fire for your own logging method. On the .NET 11 SDK (11.0.100), the analyzer behind CA2254 only reports calls to methods declared on `Microsoft.Extensions.Logging.LoggerExtensions`, so `logger.Info($"User {id}")` through your wrapper compiles silently. The fix that actually works is a small Roslyn analyzer of your own, keyed on a `[MessageTemplate]` attribute on the wrapper's `message` parameter; it is about 70 lines, ships inside the same NuGet package as the wrapper, and in the test below flags exactly the same call shapes CA2254 flags on `LogInformation`.

This post walks through why CA2254 ignores your method, two shortcuts that look tempting (one of them silently disables CA2254 for the whole app), and the analyzer, with a test matrix. Everything was built with SDK 11.0.100 against `Microsoft.Extensions.Logging.Console` 11.0.0, C# 15. The question comes from [a Stack Overflow thread](https://stackoverflow.com/questions/79736848) whose only answer correctly points at writing an analyzer but stops short of one.

## The wrapper that goes quiet

The setup is the usual one: a team-wide extension method that adds some custom logic and forwards to `LogInformation`.

```csharp
// .NET 11 (SDK 11.0.100), C# 15
using Microsoft.Extensions.Logging;

using var factory = LoggerFactory.Create(b => b.AddConsole());
ILogger logger = factory.CreateLogger("Demo");
int userId = 42;

logger.LogInformation("Logged User Id: {UserId}", userId); // fine
logger.LogInformation($"Logged User Id: {userId}");        // CA2254
logger.Info("Logged User Id: {UserId}", userId);           // fine
logger.Info($"Logged User Id: {userId}");                  // no warning

public static class MyLoggerExtensions
{
    public static void Info(this ILogger log, string message, params object[] objects)
    {
        // ... some custom logic
        log.LogInformation(message, objects);
    }
}
```

CA2254 is an `IdeSuggestion`-level rule, so `dotnet build` does not print it by default. With `dotnet_diagnostic.CA2254.severity = warning` in `.editorconfig`, the build reports two warnings:

```
Program.cs(9,23): warning CA2254: The logging message template should not vary between calls to 'LoggerExtensions.LogInformation(ILogger, string?, params object?[])'
Program.cs(18,28): warning CA2254: The logging message template should not vary between calls to 'LoggerExtensions.LogInformation(ILogger, string?, params object?[])'
```

Line 9 is the direct interpolated call, as expected. Line 11, the interpolated call through `Info`, is not reported. Line 18 is the surprise: the wrapper's own body trips CA2254, because inside `Info` the `message` parameter is not a constant. So out of the box you get the warning in the one place where the code is correct and lose it everywhere the code is wrong.

## Why CA2254 cannot see your method

CA2254 lives in `LoggerMessageDefineAnalyzer` in the [dotnet/sdk repository](https://github.com/dotnet/sdk/blob/main/src/Microsoft.CodeAnalysis.NetAnalyzers/src/Microsoft.CodeAnalysis.NetAnalyzers/Microsoft.NetCore.Analyzers/Runtime/LoggerMessageDefineAnalyzer.cs) (the NetAnalyzers moved there from dotnet/roslyn-analyzers). Its invocation callback starts by checking the containing type of the called method:

- If the method is declared on `Microsoft.Extensions.Logging.LoggerExtensions`, it is analyzed, and a non-constant template raises CA2254.
- If it is declared on `ILogger` or `LoggerMessage`, it is analyzed for placeholder problems (CA2017, CA2023, CA2253, CA1727), but CA2254 is only reported for the `LoggerExtensions` case.
- Anything else returns immediately.

The type symbols come from `Compilation.GetTypeByMetadataName` through the analyzer's `WellKnownTypeProvider`, resolved once per compilation. The template parameter is then found by name: a `string` parameter called `message`, `messageFormat`, or `formatString`. There is no attribute lookup anywhere in the rule. `[StringSyntax]` does not affect it, and `[StructuredMessageTemplate]` is a JetBrains annotation (it ships in `JetBrains.Annotations` and is copied into projects like [NLog](https://github.com/NLog/NLog/blob/master/src/NLog/Annotations.cs)) that Rider and ReSharper read for template highlighting and placeholder checks; the .NET SDK analyzers never look at it. A string search of `Microsoft.CodeAnalysis.NetAnalyzers.dll` in SDK 11.0.100 finds no reference to that name.

So "is there an attribute I can put on my parameter" has a firm answer: no, not for CA2254.

## Shortcut 1: declare your own `LoggerExtensions` (do not ship this)

The Stack Overflow answer mentions that if your class is literally named `Microsoft.Extensions.Logging.LoggerExtensions`, the analyzer treats it as the real one. It does, with a catch that is easy to miss.

```csharp
// .NET 11 (SDK 11.0.100), C# 15
using Microsoft.Extensions.Logging;

using var factory = LoggerFactory.Create(b => b.AddConsole());
ILogger logger = factory.CreateLogger("Demo");
int userId = 42;

logger.LogInformation($"Logged User Id: {userId}");        // line 8
logger.Info($"Logged User Id: {userId}");                  // line 9

namespace Microsoft.Extensions.Logging
{
    public static class LoggerExtensions
    {
        public static void Info(this ILogger log, string message, params object[] args)
            => log.Log(LogLevel.Information, message, args);
    }
}
```

Build output with CA2254 raised to warning:

```
Program.cs(9,13): warning CA2254: The logging message template should not vary between calls to 'LoggerExtensions.Info(ILogger, string, params object[])'
```

Line 9 is now reported, but line 8, a plain `LogInformation` with an interpolated string, is not. `GetTypeByMetadataName` resolves to the type in your own compilation, so the real `LoggerExtensions` stops being the one the analyzer compares against. You traded CA2254 on every Microsoft logging call for CA2254 on yours.

It gets worse when the fake class lives in a shared library, which is where a team wrapper normally ends up. With the same class moved into a referenced project, the consuming app built with zero CA2254 warnings for both lines. Two assemblies now define the same metadata name, `GetTypeByMetadataName` returns `null` for an ambiguous name, and the analyzer's compilation-start check bails out for the whole compilation. Every logging rule in that analyzer goes silent, with no diagnostic telling you so: a deliberately broken `logger.LogInformation("{A} {B}", 1)` added to the same app produced no CA2017 either, while the identical line in an app without the fake class reported `warning CA2017: Number of parameters supplied in the logging message template do not match the number of named placeholders`.

## Shortcut 2: an interpolated string handler overload

If the only thing you want to stop is `$"..."` with holes, the C# compiler can do it without an analyzer. Since C# 10, when an argument is a non-constant interpolated string, a conversion to an [interpolated string handler type](https://learn.microsoft.com/en-us/dotnet/csharp/advanced-topics/performance/interpolated-string-handler) is a better conversion than one to `string`. Add an overload that takes a handler and mark it obsolete:

```csharp
// .NET 11 (SDK 11.0.100), C# 15
using System.Runtime.CompilerServices;
using Microsoft.Extensions.Logging;

public static class MyLoggerExtensions
{
    public static void Info(this ILogger log, string message, params object?[] args)
    {
#pragma warning disable CA2254 // the wrapper forwards its caller's template
        log.LogInformation(message, args);
#pragma warning restore CA2254
    }

    [Obsolete("Pass a message template such as \"User {UserId}\" plus arguments, not an interpolated string.",
              error: false, DiagnosticId = "LOG0001")]
    public static void Info(this ILogger log, InterpolatedTemplateRejection message, params object?[] args)
        => throw new NotSupportedException();
}

[InterpolatedStringHandler]
public ref struct InterpolatedTemplateRejection
{
    public InterpolatedTemplateRejection(int literalLength, int formattedCount) { }
    public void AppendLiteral(string s) { }
    public void AppendFormatted<T>(T value) { }
}
```

`logger.Info($"Logged User Id: {userId}")` now binds to the handler overload and produces `warning LOG0001: ... is obsolete: 'Pass a message template ...'`. With `error: true` it becomes `error LOG0001` and the build fails. Literal templates still bind to the `string` overload, and a constant interpolated string such as `$"{Prefix}: Logged User Id: {{UserId}}"` (where `Prefix` is a `const string`) is a constant `string`, so it binds there too, which is correct.

The gap is everything that is not an interpolated string. Concatenation (`"Logged User " + name`), `string.Format(...)`, and a template held in a local variable all convert to `string` and pass without a word. CA2254 flags all three. This overload is a decent zero-dependency guard if interpolation is the only habit you are fighting, but it is not a CA2254 replacement.

## The real fix: a small analyzer keyed on an attribute

The robust approach is to do what CA2254 does, but against your own marker instead of a hard-coded type. The design:

- A `[MessageTemplate]` attribute goes on any `string` parameter that is a structured logging template. The analyzer matches it by name, so the attribute can be declared in your wrapper library, in each app, or anywhere else.
- For every invocation, each argument bound to such a parameter must be a compile-time constant (`ConstantValue.HasValue` on the `IOperation`). That covers literals, `const` fields, `"a" + "b"`, and constant interpolated strings, the same set CA2254 accepts.
- Forwarding is allowed: if the argument is a reference to another parameter that also carries `[MessageTemplate]`, the callers of that method are checked instead. This is what keeps the wrapper body itself clean.

Building it takes three steps.

1. Create a `netstandard2.0` class library for the analyzer. It only uses the language-agnostic `IOperation` API, so reference `Microsoft.CodeAnalysis.Common` rather than `Microsoft.CodeAnalysis.CSharp` (referencing the C# package while also registering for Visual Basic raises RS1038):

```xml
<!-- TemplateAnalyzer.csproj -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>netstandard2.0</TargetFramework>
    <LangVersion>latest</LangVersion>
    <Nullable>enable</Nullable>
    <EnforceExtendedAnalyzerRules>true</EnforceExtendedAnalyzerRules>
    <IsRoslynComponent>true</IsRoslynComponent>
    <!-- RS2008 asks for AnalyzerReleases.*.md tracking files; add them before you publish publicly -->
    <NoWarn>$(NoWarn);RS2008</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.CodeAnalysis.Common" Version="4.14.0" PrivateAssets="all" />
    <PackageReference Include="Microsoft.CodeAnalysis.Analyzers" Version="3.11.0" PrivateAssets="all" />
  </ItemGroup>
</Project>
```

2. Write the analyzer:

```csharp
// netstandard2.0 analyzer, Microsoft.CodeAnalysis.Common 4.14.0, loaded by SDK 11.0.100
using System.Collections.Immutable;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Diagnostics;
using Microsoft.CodeAnalysis.Operations;

namespace TemplateAnalyzer;

[DiagnosticAnalyzer(LanguageNames.CSharp, LanguageNames.VisualBasic)]
public sealed class MessageTemplateAnalyzer : DiagnosticAnalyzer
{
    public const string AttributeName = "MessageTemplateAttribute";

    private static readonly DiagnosticDescriptor Rule = new(
        id: "LOG0001",
        title: "Message template should be a constant",
        messageFormat: "The message template passed to '{0}' should be a constant; pass the varying values as arguments",
        category: "Usage",
        defaultSeverity: DiagnosticSeverity.Warning,
        isEnabledByDefault: true,
        description: "A template built at runtime breaks structured logging: every call produces a different template and the values are not captured as named properties.");

    public override ImmutableArray<DiagnosticDescriptor> SupportedDiagnostics => ImmutableArray.Create(Rule);

    public override void Initialize(AnalysisContext context)
    {
        context.ConfigureGeneratedCodeAnalysis(GeneratedCodeAnalysisFlags.None);
        context.EnableConcurrentExecution();
        context.RegisterOperationAction(AnalyzeInvocation, OperationKind.Invocation);
    }

    private static void AnalyzeInvocation(OperationAnalysisContext context)
    {
        var invocation = (IInvocationOperation)context.Operation;

        foreach (var argument in invocation.Arguments)
        {
            if (argument.Parameter is not { } parameter || !HasTemplateAttribute(parameter))
                continue;

            var value = argument.Value;

            // A constant (literal, const field, "a" + "b", constant interpolated string) is fine.
            if (value.ConstantValue.HasValue)
                continue;

            // Forwarding another [MessageTemplate] parameter is fine: its callers are checked.
            if (Unwrap(value) is IParameterReferenceOperation { Parameter: var forwarded } && HasTemplateAttribute(forwarded))
                continue;

            context.ReportDiagnostic(Diagnostic.Create(Rule, value.Syntax.GetLocation(),
                invocation.TargetMethod.ToDisplayString(SymbolDisplayFormat.CSharpShortErrorMessageFormat)));
        }
    }

    private static IOperation Unwrap(IOperation operation)
    {
        while (operation is IConversionOperation conversion)
            operation = conversion.Operand;
        return operation;
    }

    // Matched by name, so the attribute can live in any assembly or namespace.
    private static bool HasTemplateAttribute(IParameterSymbol parameter)
    {
        foreach (var attribute in parameter.GetAttributes())
        {
            if (attribute.AttributeClass?.Name == AttributeName)
                return true;
        }
        return false;
    }
}
```

3. Mark the wrapper and wire the analyzer in. For a quick in-solution test, reference the analyzer project with `OutputItemType="Analyzer"`, the same pattern used for the `[RequireStatic]` analyzer in [how to require a static lambda in C#](/2026/12/how-to-require-a-static-lambda-or-delegate-in-csharp/):

```xml
<ProjectReference Include="../TemplateAnalyzer/TemplateAnalyzer.csproj"
                  OutputItemType="Analyzer"
                  ReferenceOutputAssembly="false" />
```

```csharp
// .NET 11 (SDK 11.0.100), C# 15
[AttributeUsage(AttributeTargets.Parameter)]
public sealed class MessageTemplateAttribute : Attribute;

public static class MyLoggerExtensions
{
    public static void Info(this ILogger log, [MessageTemplate] string message, params object?[] args)
    {
#pragma warning disable CA2254 // forwards the caller's template; LOG0001 checks the caller
        log.LogInformation(message, args);
#pragma warning restore CA2254
    }
}
```

The `#pragma` is still needed: CA2254 does not know that `message` is checked upstream, and it is right that a non-constant flows into `LogInformation` at that point.

### Test matrix: LOG0001 vs CA2254

The same eight call shapes were built twice, once as `logger.Info(...)` with the analyzer attached and once as `logger.LogInformation(...)` with CA2254 at warning severity:

```csharp
// .NET 11 (SDK 11.0.100), C# 15
int userId = 42;
string name = "ada";
const string Prefix = "Audit";
string dynamicTemplate = "Logged User Id: {UserId}";

logger.Info("Logged User Id: {UserId}", userId);               // A: literal
logger.Info($"Logged User Id: {userId}");                      // B: interpolated, holes
logger.Info($"{Prefix}: Logged User Id: {{UserId}}", userId);  // C: constant interpolated
logger.Info("Logged User " + name);                            // D: concatenation
logger.Info(string.Format("Logged User {0}", userId));         // E: string.Format
logger.Info(dynamicTemplate, userId);                          // F: variable
logger.Info(Templates.UserLoggedIn, userId);                   // G: const field
logger.Info(message: $"named {userId}");                       // H: named argument

static class Templates
{
    public const string UserLoggedIn = "Logged User Id: {UserId}";
}
```

| Case | `Info` + LOG0001 | `LogInformation` + CA2254 | Handler overload |
| --- | --- | --- | --- |
| A literal | no warning | no warning | no warning |
| B `$"..."` with holes | warning | warning | warning |
| C constant interpolated | no warning | no warning | no warning |
| D concatenation | warning | warning | no warning |
| E `string.Format` | warning | warning | no warning |
| F variable | warning | warning | no warning |
| G `const` field | no warning | no warning | no warning |
| H named argument | warning | warning | (not tested) |

The analyzer and CA2254 agree on every row. The forwarding rule also behaves as intended for wrappers of wrappers: an `Audit([MessageTemplate] string message, ...)` that calls `log.Info(message, args)` is clean, while one that calls `log.Info("[audit] " + message, args)` is reported at that line, because a prefix glued on at runtime breaks the template just as much as an interpolated string does at the call site.

## Ship the analyzer inside the wrapper's package

A wrapper used across repositories usually lives in a NuGet package, and the analyzer should ride along so consumers cannot forget it. Put the analyzer DLL under `analyzers/dotnet/cs` in the same package, as described in the [NuGet analyzer packaging conventions](https://learn.microsoft.com/en-us/nuget/guides/analyzers-conventions):

```xml
<!-- MyLogging.csproj: .NET 11 (SDK 11.0.100) -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <PackageId>MyCompany.Logging</PackageId>
    <Version>1.0.0</Version>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../TemplateAnalyzer/TemplateAnalyzer.csproj"
                      ReferenceOutputAssembly="false" PrivateAssets="all" />
    <None Include="../TemplateAnalyzer/bin/$(Configuration)/netstandard2.0/TemplateAnalyzer.dll"
          Pack="true" PackagePath="analyzers/dotnet/cs" Visible="false" />
  </ItemGroup>
</Project>
```

On `net11.0` this project needs no `PackageReference` for logging: `Microsoft.Extensions.Logging.Abstractions` is part of the `Microsoft.NETCore.App` shared framework in .NET 11, and adding the package explicitly produces NU1510 ("will not be pruned"). For older target frameworks, reference `Microsoft.Extensions.Logging.Abstractions` as usual.

`dotnet pack -c Release` produced a package with both pieces:

```
analyzers/dotnet/cs/TemplateAnalyzer.dll
lib/net11.0/MyLogging.dll
```

A separate console app that referenced `MyCompany.Logging` 1.0.0 from a local feed, with no other analyzer setup, got the diagnostic on its first build:

```
Program.cs(10,13): warning LOG0001: The message template passed to 'MyLoggerExtensions.Info(ILogger, string, params object?[])' should be a constant; pass the varying values as arguments
```

## Gotchas and variants

**The analyzer only checks constancy.** CA2254 is one of several rules in `LoggerMessageDefineAnalyzer`; the others check that the placeholder count matches the arguments (CA2017), that braces balance (CA2023), and that placeholders are not numeric (CA2253). Those also skip your wrapper. If you want them, parse the constant template in the analyzer: the SDK's own `LogValuesFormatter` port inside the analyzer source is a good model, and the constant text is right there in `value.ConstantValue.Value`.

**Ambiguous attribute names are a feature here.** Because the match is by `AttributeClass.Name`, you can also accept `"StructuredMessageTemplateAttribute"` in `HasTemplateAttribute`. That lets a single parameter carry the JetBrains annotation for Rider's template highlighting and still get a build-time diagnostic from your analyzer, without declaring two attributes.

**Severity is yours to tune.** `LOG0001` defaults to warning. Consumers can raise it with `dotnet_diagnostic.LOG0001.severity = error` in `.editorconfig`, or downgrade it during a migration, exactly like any built-in rule.

**Consider removing the `string` parameter entirely.** If the wrapper exists only to add a few fixed fields, `[LoggerMessage]` source-generated methods take the template out of the caller's hands: the message is in the attribute, the parameters are typed, and there is nothing to interpolate. The [migration guide to message templates and `[LoggerMessage]`](/2026/07/migrate-from-ilogger-string-interpolation-to-message-templates-in-dotnet-11/) covers that route. If you also need the same text outside the log, [reusing a structured log message without violating CA2254](/2026/12/how-to-reuse-a-structured-log-message-without-violating-ca2254/) shows a template type that stays structured.

**Do not "fix" the wrapper body by disabling CA2254 globally.** It is tempting once you see the warning inside `Info`. Scope the suppression with `#pragma` or `[SuppressMessage]` on that one method, so direct `LogInformation` calls elsewhere keep their protection. The same reasoning applies to CA1873 on wrappers; see [fixing CA1873 "evaluation of this argument may be expensive"](/2026/08/fix-ca1873-evaluation-of-this-argument-may-be-expensive-and-unnecessary-if-logging-is-disabled/) for how that rule treats arguments you compute before the call.

**If you only need to forbid an API, you may not need code.** When the goal is "nobody calls `LogInformation` directly, use our wrapper", the `BannedApiAnalyzers` package does that with a text file and no custom analyzer, as shown in [banning only an indexer setter with BannedApiAnalyzers](/2026/12/how-to-ban-only-the-indexer-setter-with-bannedapianalyzers/). Combine it with LOG0001 and every logging call in the codebase goes through a checked template.

## Sources

- [CA2254: Template should be a static expression](https://learn.microsoft.com/en-us/dotnet/fundamentals/code-analysis/quality-rules/ca2254) (Microsoft Learn)
- [`LoggerMessageDefineAnalyzer.cs`](https://github.com/dotnet/sdk/blob/main/src/Microsoft.CodeAnalysis.NetAnalyzers/src/Microsoft.CodeAnalysis.NetAnalyzers/Microsoft.NetCore.Analyzers/Runtime/LoggerMessageDefineAnalyzer.cs) in dotnet/sdk
- [Tutorial: Write your first analyzer and code fix](https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/tutorials/how-to-write-csharp-analyzer-code-fix) (Microsoft Learn)
- [Analyzer NuGet formats](https://learn.microsoft.com/en-us/nuget/guides/analyzers-conventions) (Microsoft Learn)
- [Explore C# interpolated string handlers](https://learn.microsoft.com/en-us/dotnet/csharp/advanced-topics/performance/interpolated-string-handler) (Microsoft Learn)
- [How to cause the CA2254 warning in your own library?](https://stackoverflow.com/questions/79736848) (Stack Overflow)
