---
title: "Fix: IConfiguration.Get<T>() skips an element whose JSON array is empty in .NET 10"
description: "Binder 10.0.x cannot pass an empty JSON array to a constructor parameter, so the element silently disappears. Reference Microsoft.Extensions.Configuration.Binder 11.0.x or bind through settable properties."
pubDate: 2026-12-09
template: error-page
tags:
  - "errors"
  - "dotnet-10"
  - "dotnet-11"
  - "configuration"
  - "csharp"
---

**Short answer:** in .NET 10 the JSON configuration provider stores `"Dependencies": []` as the string `""`. `Microsoft.Extensions.Configuration.Binder` 10.0.x hands that `""` straight to the record's constructor parameter, the reflection call fails with `Object of type 'System.String' cannot be converted to type 'System.Int32[]'`, and the collection loop swallows the exception, so the whole element vanishes. Binder 11.0.0 fixes it ([dotnet/runtime#126470](https://github.com/dotnet/runtime/pull/126470)); it was not backported, 10.0.16 still drops the item. Reference the `Microsoft.Extensions.Configuration.Binder` 11.0.x package (it ships a `net10.0` build), or bind to a class with settable properties. Do not rely on a `= null` default on the parameter: on binder 10.0.x that does not help.

Everything below was run on macOS with SDK 11.0.100 and the 11.0.0 runtime. The `Json` and `Binder` package versions were switched per run (9.0.0, 10.0.16, 11.0.1), because the bug lives in those packages, not in the runtime. The reflection binder and the configuration binding source generator were both tested.

## The error in context

There is no error by default. The list just comes back one item short:

```json
{
  "Servers": [
    { "Id": 1, "Dependencies": [] },
    { "Id": 2, "Dependencies": [1] }
  ]
}
```

```csharp
// .NET 10/11, Microsoft.Extensions.Configuration.Binder 10.0.16
var servers = config.GetSection("Servers").Get<List<ServerProcessConfig>>()!;
Console.WriteLine(servers.Count); // 1, only Id 2 survives

public sealed record ServerProcessConfig(int Id, int[]? Dependencies);
```

Change the first entry to `"Dependencies": [0]` and both items bind, which is what makes this so confusing. The exception only surfaces when you turn on `BinderOptions.ErrorOnUnknownConfiguration`, or when you bind a single element instead of a collection:

```text
System.InvalidOperationException: 'ErrorOnUnknownConfiguration' was set and binding has failed. The likely cause is an invalid configuration value.
 ---> System.ArgumentException: Object of type 'System.String' cannot be converted to type 'System.Int32[]'.
   at System.RuntimeType.CheckValue(...)
   at System.Reflection.RuntimeConstructorInfo.Invoke(...)
   at Microsoft.Extensions.Configuration.ConfigurationBinder.CreateInstance(Type type, IConfiguration config, BinderOptions options, ParameterInfo[]& constructorParameters)
```

## Why the element disappears

Two separate changes line up.

**1. The JSON provider started writing `""` for an empty array in .NET 10.** [dotnet/runtime#116677](https://github.com/dotnet/runtime/pull/116677) ("Support Null configuration") changed `VisitArrayElement` in `JsonConfigurationFileParser` from `SetNullIfElementIsEmpty` to a new `SetEmptyIfElementIsEmpty`, which does `_data[path] = string.Empty`. The goal, documented in the [null values preserved breaking change](https://learn.microsoft.com/en-us/dotnet/core/compatibility/extensions/10.0/configuration-null-values-preserved), was to let `[]` bind as an empty array instead of `null`. You can see the difference directly:

```text
// Json 9.0.0   -> Servers:0:Dependencies Value=null Exists=False
// Json 10.0.16 -> Servers:0:Dependencies Value=""   Exists=True
```

**2. Binder 10.0.x passed that string to the constructor.** Property binding worked with the new `""` marker, because `BindingPoint` starts from the property's current value (usually `null`) and the empty-collection path kicks in. Constructor parameter binding did not. In `BindParameter`, the `BindingPoint` was seeded with `config.GetSection(parameterName).Value`, which is now `""`. That non-null value made `BindInstance` skip the "create an empty array" branch, and `""` went into `ConstructorInfo.Invoke` as the `int[]` argument. The PR description for [#126470](https://github.com/dotnet/runtime/pull/126470) spells this out, and the fix is just to stop passing the section value as the initial value.

The silent part comes from the collection loop. `BindArray` and `BindCollection` bind each element inside a `try`/`catch` that rethrows only when `ErrorOnUnknownConfiguration` is set. The [post on IConfiguration.Bind not populating an array or List property](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/) walks through that `catch`; it is the same reason a JSON `null` drops records in [the .NET 10 null constructor parameter bug](/2026/11/fix-dotnet-10-configuration-binding-drops-records-with-null-constructor-parameters/).

The bug was reported as [dotnet/runtime#126312](https://github.com/dotnet/runtime/issues/126312), "ConfigurationBinder fails to bind empty array in Net 10.0", and closed with milestone 11.0.0.

## Minimal repro across package versions

This program binds the same two-item file to six shapes. Run it with `dotnet run -p:JsonVer=<v> -p:BinderVer=<v>`, and add `-p:Gen=true` for the source generator.

```xml
<!-- .NET 11 SDK 11.0.100 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <EnableConfigurationBindingGenerator Condition="'$(Gen)'=='true'">true</EnableConfigurationBindingGenerator>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.Extensions.Configuration.Json" Version="$(JsonVer)" />
    <PackageReference Include="Microsoft.Extensions.Configuration.Binder" Version="$(BinderVer)" />
  </ItemGroup>
  <ItemGroup>
    <None Update="appsettings.json" CopyToOutputDirectory="PreserveNewest" />
  </ItemGroup>
</Project>
```

```csharp
// .NET 11, C# 15, Microsoft.Extensions.Configuration.Json/Binder 9.0.0, 10.0.16, 11.0.1
using Microsoft.Extensions.Configuration;

var config = new ConfigurationBuilder()
    .SetBasePath(AppContext.BaseDirectory)
    .AddJsonFile("appsettings.json")
    .Build();

var servers = config.GetSection("Servers");
Run("positional record      ", () => servers.Get<List<ServerProcessConfig>>()!.Select(s => Fmt(s.Id, s.Dependencies)));
Run("  + ErrorOnUnknownConfig", () => servers.Get<List<ServerProcessConfig>>(o => o.ErrorOnUnknownConfiguration = true)!.Select(s => Fmt(s.Id, s.Dependencies)));
Run("ctor param default null ", () => servers.Get<List<WithDefault>>()!.Select(s => Fmt(s.Id, s.Dependencies)));
Run("extra parameterless ctor", () => servers.Get<List<WithParameterless>>()!.Select(s => Fmt(s.Id, s.Dependencies)));
Run("init-only properties    ", () => servers.Get<List<InitProps>>()!.Select(s => Fmt(s.Id, s.Dependencies)));
Run("settable properties     ", () => servers.Get<List<SetProps>>()!.Select(s => Fmt(s.Id, s.Dependencies)));

static void Run(string label, Func<IEnumerable<string>> f)
{
    try { var r = f().ToList(); Console.WriteLine($"{label}: {r.Count} -> {string.Join(", ", r)}"); }
    catch (Exception e) { Console.WriteLine($"{label}: {e.GetType().Name}: {(e.InnerException ?? e).Message}"); }
}
static string Fmt(int id, IEnumerable<int>? d) => $"({id}, {(d is null ? "null" : "[" + string.Join(",", d) + "]")})";

public sealed record ServerProcessConfig(int Id, int[]? Dependencies);
public sealed record WithDefault(int Id, int[]? Dependencies = null);
public sealed record WithParameterless(int Id, int[]? Dependencies)
{
    public WithParameterless() : this(-1, null) { }
}
public sealed class InitProps { public int Id { get; init; } public int[]? Dependencies { get; init; } }
public sealed class SetProps { public int Id { get; set; } public int[]? Dependencies { get; set; } }
```

Reflection binder output:

```text
=== packages 9.0.0
positional record      : 1 -> (2, [1])
  + ErrorOnUnknownConfig: InvalidOperationException: Cannot create instance of type 'ServerProcessConfig' because parameter 'Dependencies' has no matching config. ...
ctor param default null : 2 -> (1, null), (2, [1])
extra parameterless ctor: 2 -> (1, null), (2, [1])
init-only properties    : 2 -> (1, null), (2, [1])
settable properties     : 2 -> (1, null), (2, [1])
=== packages 10.0.16
positional record      : 1 -> (2, [1])
  + ErrorOnUnknownConfig: InvalidOperationException: Object of type 'System.String' cannot be converted to type 'System.Int32[]'.
ctor param default null : 1 -> (2, [1])
extra parameterless ctor: 2 -> (1, []), (2, [1])
init-only properties    : 2 -> (1, []), (2, [1])
settable properties     : 2 -> (1, []), (2, [1])
=== packages 11.0.1
positional record      : 2 -> (1, []), (2, [1])
  + ErrorOnUnknownConfig: 2 -> (1, []), (2, [1])
ctor param default null : 2 -> (1, []), (2, [1])
extra parameterless ctor: 2 -> (1, []), (2, [1])
init-only properties    : 2 -> (1, []), (2, [1])
settable properties     : 2 -> (1, []), (2, [1])
```

Two things stand out. The positional record was already broken on 9.0.0, for a different reason: the old provider wrote `null` for `[]`, the binder treated it as missing config, and a parameter without a default threw "has no matching config". The `= null` default fixed that on 9.0 but does nothing on 10.0.16, because the parameter is no longer "missing", it holds a value of the wrong type. That is why upgrading from .NET 8 or 9 can break configs that had a workaround in place.

Mixing package versions confirmed the split: `Json` 10.0.16 with `Binder` 9.0.0 drops the item with the same `ArgumentException`, `Json` 9.0.0 with `Binder` 10.0.16 fails with the old "no matching config" message, and `Json` 10.0.16 with `Binder` 11.0.1 binds both items.

## Fix it, in order of preference

**1. Reference binder 11.0.x.** The package targets `net10.0`, so this works without moving the app to .NET 11:

```xml
<!-- .NET 10 app, binder from the .NET 11 package line -->
<PackageReference Include="Microsoft.Extensions.Configuration.Binder" Version="11.0.1" />
```

In an ASP.NET Core app the binder normally comes from the `Microsoft.AspNetCore.App` shared framework. A direct package reference with a higher assembly version should win the SDK's conflict resolution, so the 11.0.1 assembly is copied to the output and loaded. This post only tested console apps, so confirm it in your app: log `typeof(ConfigurationBinder).Assembly.Location` and the assembly's `AssemblyInformationalVersionAttribute` at startup. Moving the app to .NET 11 also fixes it, since the 11.0 shared framework already contains the fixed binder.

**2. Bind through settable properties.** A class or record with `{ get; set; }` properties takes the property path, which handles `""` correctly on every version tested and works with the source generator too. If you want immutability after binding, validate and copy into your own record, or expose the bound options through [`IOptions<T>` with startup validation](/2026/08/how-to-validate-options-at-startup-with-ivalidateoptions-in-dotnet-11/).

**3. Turn on the source generator.** `<EnableConfigurationBindingGenerator>true</EnableConfigurationBindingGenerator>` generates its own constructor-binding code, which did not have this bug on 10.0.16 (see the next section). Use it only if your types are ones the generator handles properly.

**4. Change the data, not the code.** Removing the `Dependencies` key from the JSON avoids the `""` marker. On 10.0.16 a positional record then needs `= null` on the parameter, because a truly missing key still hits the "no matching config" check. This is the least robust option, because the next person to write `[]` brings the bug back.

The parameterless constructor trick and the `required ... { get; init; }` record from the [Stack Overflow thread](https://stackoverflow.com/questions/79962349) both work with the reflection binder, but read the next section before you pick one.

## The source generator breaks the common workarounds

Here is the same program with `-p:Gen=true`:

```text
=== packages 10.0.16, source generator=true
positional record      : 2 -> (1, []), (2, [1])
  + ErrorOnUnknownConfig: 2 -> (1, []), (2, [1])
ctor param default null : 2 -> (1, []), (2, [1])
extra parameterless ctor: 2 -> (-1, null), (-1, null)
init-only properties    : 2 -> (0, null), (0, null)
settable properties     : 2 -> (1, []), (2, [1])
```

The output is identical on 11.0.1. Positional records bind correctly, but two of the popular workarounds now fail silently and differently:

- **Extra parameterless constructor**: the generator picks the parameterless constructor and then has no settable property to write to, so every item is `(-1, null)`. No warning, no exception.
- **Init-only properties**: the generated `BindCore` for `InitProps` never assigns `Id` or `Dependencies`. It only binds into an existing `Dependencies` instance when one is not `null`. Every item comes out as `(0, null)`.
- **`required` members**: adding `required` to an init-only property makes the generated `BindingExtensions.g.cs` fail to compile with `CS9035: Required member 'InitRecord.Id' must be set in the object initializer or attribute constructor`. That happened on 9.0.0, 10.0.16 and 11.0.1.

Native AOT and trimmed ASP.NET Core apps enable the generator automatically. So a workaround that passes your unit tests under the reflection binder can bind all defaults in a published AOT build. Settable properties were the only shape that worked in all six combinations.

## Lookalikes that land here

- **An element with `"Name": null` disappears in .NET 10.** Same swallowing `catch`, different binder branch: a real `null` for a constructor parameter. That is [the null constructor parameter bug](/2026/11/fix-dotnet-10-configuration-binding-drops-records-with-null-constructor-parameters/), fixed separately by [#131455](https://github.com/dotnet/runtime/pull/131455) in binder 11.0.0.
- **A `List<int>` parameter gets `null` while `int[]` gets `[]`.** On binder 11.0.1, `record R(int Id, List<int>? Dependencies)` bound `[]` as `null`, while `int[]?` bound as an empty array. Null-check list parameters even after the fix.
- **The array property stays empty or keeps its default.** Get-only arrays, `private set`, and fields are separate binder limitations, covered in [the array and List property post](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/).
- **Values change after startup.** If the list is right at startup but stale later, that is an options lifetime question: see [IOptions vs IOptionsSnapshot vs IOptionsMonitor](/2026/08/ioptions-vs-ioptionssnapshot-vs-ioptionsmonitor-in-dotnet-11/).

## Related

- [Fix: .NET 10 configuration binding silently drops records whose nullable constructor parameters are null](/2026/11/fix-dotnet-10-configuration-binding-drops-records-with-null-constructor-parameters/)
- [Fix: IConfiguration.Bind does not populate an array or List property](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/)
- [How to validate options at startup with IValidateOptions in .NET 11](/2026/08/how-to-validate-options-at-startup-with-ivalidateoptions-in-dotnet-11/)
- [How to reference other configuration values in appsettings.json](/2026/11/how-to-reference-other-configuration-values-in-appsettings-json-in-dotnet/)

## Sources

- [dotnet/runtime#126312: ConfigurationBinder fails to bind empty array in Net 10.0](https://github.com/dotnet/runtime/issues/126312)
- [dotnet/runtime#126470: Fix ConfigurationBinder failing to bind empty array to constructor parameter](https://github.com/dotnet/runtime/pull/126470)
- [dotnet/runtime#116677: Support Null configuration](https://github.com/dotnet/runtime/pull/116677)
- [Breaking change: Null values preserved in configuration (.NET 10)](https://learn.microsoft.com/en-us/dotnet/core/compatibility/extensions/10.0/configuration-null-values-preserved)
- [Configuration binding source generator](https://learn.microsoft.com/en-us/dotnet/core/extensions/configuration-generator)
- [Stack Overflow: IConfiguration.Get<>() not retrieving for elements with properties with empty arrays](https://stackoverflow.com/questions/79962349)
