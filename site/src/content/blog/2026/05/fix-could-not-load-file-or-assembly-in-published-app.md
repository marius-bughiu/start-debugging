---
title: "Fix: System.IO.FileNotFoundException: Could not load file or assembly in a published app"
description: "Runs fine with dotnet run, throws after dotnet publish. The DLL is usually missing from the publish folder, not the runtime. Check deps.json, ProjectReference Private, and trimming."
pubDate: 2026-05-12
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "publish"
  - "trimming"
---

Start with a clean output folder. Compare `dotnet run -c Release` with the published app. If both fail, inspect Release settings first. For a normal folder publish, check for the named DLL in the output and in `MyApp.deps.json`.

```text
Unhandled exception. System.IO.FileNotFoundException: Could not load file or assembly 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'. The system cannot find the file specified.
File name: 'Contoso.Shared, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'
   at MyApp.Program.Main(String[] args)

--- End of stack trace from previous location ---
   at System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw()
   at System.Runtime.CompilerServices.TaskAwaiter.ThrowForNonSuccess(Task task)
```

On macOS arm64 with SDK 11.0.100 and runtime 11.0.0, the example below prints `Hello world` in Debug. Release omits the DLL. Removing one line fixes both Release and the published app.

## Why the runtime cannot find the assembly

The host uses the application's dependency manifest and the selected framework to set up [default probing](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/default-probing). If the dependency is missing from the manifest, a host trace can omit it entirely. Check whether a conditional reference, build target or package setting excluded the DLL.

## A minimal repro

From an empty directory, create two projects. Run all commands from this directory.

```bash
dotnet new classlib -n Contoso.Shared -f net11.0 --no-restore
dotnet new console -n MyApp -f net11.0 --no-restore
```

Replace the contents of the three files shown below.

**`Contoso.Shared/Class1.cs`**

```csharp
namespace Contoso.Shared;

public sealed class Greeter
{
    public string Hello(string name) => $"Hello {name}";
}
```

**`MyApp/MyApp.csproj`**

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="../Contoso.Shared/Contoso.Shared.csproj">
      <Private Condition="'$(Configuration)' == 'Release'">false</Private>
    </ProjectReference>
  </ItemGroup>
</Project>
```

**`MyApp/Program.cs`**

```csharp
using System;
using Contoso.Shared;

Console.WriteLine(new Greeter().Hello("world"));
```

Run the Debug app, publish a Release build to a new folder, then run that copy.

```bash
dotnet run --project MyApp -c Debug
dotnet publish MyApp -c Release -o ./out
dotnet ./out/MyApp.dll
```

The last command fails with `FileNotFoundException`. Check `out/` and `out/MyApp.deps.json`. Both omit `Contoso.Shared.dll`. Running `dotnet run --project MyApp -c Release` also fails. The condition makes this a configuration difference. Without the condition, Debug fails too.

## Fix 1: stop suppressing the copy

Delete the entire `<Private ...>false</Private>` line, keeping the project reference. [Private](https://learn.microsoft.com/en-us/visualstudio/msbuild/common-msbuild-project-items#projectreference) controls the Copy Local setting. Publish again to a fresh folder so leftover files cannot hide the result.

```bash
dotnet publish MyApp -c Release -o ./out-fixed
dotnet ./out-fixed/MyApp.dll
```

Check that `out-fixed/Contoso.Shared.dll` exists and the command prints `Hello world`.

For NuGet packages, `PrivateAssets=all` controls what flows to a parent project. The project that references the package directly still consumes its assets. Check `IncludeAssets` and `ExcludeAssets` for restrictions on `runtime` before changing anything.

The MS Learn page [Controlling dependency assets](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) lists every value that `PrivateAssets` accepts and what each one disables.

## Fix 2: turn on host tracing and read the probe log

To inspect startup on .NET 10 or later, run the failing copy with [host tracing](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) enabled. In a separate PowerShell session, run these commands.

```powershell
$env:DOTNET_HOST_TRACE = "1"
$env:DOTNET_HOST_TRACEFILE = "host-trace.log"
dotnet ./out/MyApp.dll
```

In Bash, set the variables for just this command.

```bash
DOTNET_HOST_TRACE=1 DOTNET_HOST_TRACEFILE=host-trace.log dotnet ./out/MyApp.dll
```

Look for the chosen runtime and the path to `MyApp.deps.json`. In this example the host trace contained no mention of `Contoso.Shared`. If you see the same result, compare the two manifests and the project references.

## Fix 3: when trimming silently drops the assembly

Trimming a self-contained .NET 11 app removes any assembly that the trimmer cannot prove is reachable through static analysis. `Assembly.Load("Plugins.Foo")`, `Type.GetType("Some.Type, Some.Assembly")`, and most reflection-based DI containers are invisible to the trimmer. The assembly is excluded from publish output and shows up at runtime as `FileNotFoundException`.

To confirm trimming is the cause, publish once with the trimmer's warnings made fatal:

```xml
<!-- .NET 11 -->
<PropertyGroup>
  <PublishTrimmed>true</PublishTrimmed>
  <TrimmerSingleWarn>false</TrimmerSingleWarn>
  <SuppressTrimAnalysisWarnings>false</SuppressTrimAnalysisWarnings>
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
</PropertyGroup>
```

If the publish now fails with `IL2026` or `IL3050` pointing at your reflection call site, trimming is the cause. The fix is to root the assembly so the trimmer keeps it:

```xml
<!-- .NET 11 -->
<ItemGroup>
  <TrimmerRootAssembly Include="Plugins.Foo" />
</ItemGroup>
```

For an individual type, mark the method that triggers the load with `DynamicDependencyAttribute`:

```csharp
// .NET 11, C# 14
using System;
using System.Diagnostics.CodeAnalysis;

public static class PluginLoader
{
    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicConstructors, "Plugins.Foo.Entry", "Plugins.Foo")]
    public static object Load() => Activator.CreateInstance(Type.GetType("Plugins.Foo.Entry, Plugins.Foo")!)!;
}
```

The full list of trimmer roots and dependency attributes is in [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming). For a deeper look at the runtime side, the post on [Native AOT with ASP.NET Core minimal APIs](/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) walks through the same trimmer warnings in a more aggressive form.

## Fix 4: check the runtime and target RID

This error alone does not tell you whether the target machine has a compatible .NET runtime.

```text
Could not load file or assembly 'System.Runtime, Version=11.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a'
```

For a framework-dependent app, check whether the host asks you to install or update .NET. If it does, compare the framework in `MyApp.runtimeconfig.json` with `dotnet --list-runtimes` on the target machine. Install a compatible runtime or publish a self-contained app for the target RID. For Windows x64, run this from the directory containing both projects, using a fresh output folder.

```bash
# .NET 11
dotnet publish MyApp -c Release -r win-x64 --self-contained true -o ./out-win-x64
```

The parent directory has no project or solution file, so omitting `MyApp` gives `MSB1003`. A self-contained publish includes `MyApp.exe` and the .NET runtime. It still omits `Contoso.Shared.dll` if Release sets `Private=false`. Remove that line as in Fix 1, publish again to a clean folder and check for the DLL both there and in `MyApp.deps.json`.

The corresponding [reduce cold-start time for a .NET 11 AWS Lambda](/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) post discusses the publish tradeoffs (size vs portability vs cold start) in more depth.

The other RID-shaped failure is a NuGet package with native binaries that ships only some RIDs. If you publish for `osx-arm64` but a package only carries `win-x64` and `linux-x64` natives, the package's `runtimes/win-x64/native/foo.dll` is excluded from your publish and the managed wrapper throws `FileNotFoundException`. The fix is to file the gap with the package owner or pin to a version that ships the RID you need. The package's `runtimes/` folder is the source of truth.

## Gotchas and lookalikes

**`Could not load file or assembly 'X' or one of its dependencies`.** The wording alone cannot tell you which DLL is missing. Check the named assembly and its dependencies.

**`FileLoadException`, not `FileNotFoundException`.** A `FileLoadException: Could not load file or assembly 'X, Version=2.0.0.0'` means the file is present but the version, culture, or public key token does not match what was requested. This is an assembly binding redirect problem (common when a transitive dependency was upgraded only at the top level). The fix is to add a matching version to your top-level `PackageReference` so the resolved graph collapses to one version. The runtime no longer reads `app.config` binding redirects in .NET (Core); only the .NET Framework runtime did. If you ported from `app.config`, the redirects are now ignored and the resolved version from `deps.json` is what gets loaded.

**`TypeLoadException` and `MissingMethodException`.** These are not assembly-not-found errors. They mean the assembly loaded but the type or method inside it has a different signature than the caller expected, almost always a version mismatch. The fix shape is the same as `FileLoadException`: align the version graph.

**`BadImageFormatException`.** The file is on disk and is the right name, but it is the wrong architecture (an `x86` DLL loaded into an `x64` process, or a managed DLL loaded as a native one). Check the RID and the `Platform` of both sides. This is a sibling category, not a `FileNotFoundException` in disguise.

**Single-file publish.** Bundled managed assemblies normally load from the bundle. An empty `Assembly.Location` can be expected here. For files you deploy alongside the app, use `AppContext.BaseDirectory`.

**ASP.NET Core deployment to IIS.** If publish ships the file but IIS still throws, check that the app pool's `Identity` has read access to the publish folder and that `aspnetcorev2.dll` is the current version (`%programfiles%\IIS\Asp.Net Core Module\V2\aspnetcorev2.dll`). A stale ANCM picks up an old `deps.json`. This is a deployment problem, not a build one.

**Plugin / dynamic load contexts.** If you load plugins via `AssemblyLoadContext`, the plugin context does not inherit the default context's assemblies. A plugin that calls `Newtonsoft.Json` needs its own `Newtonsoft.Json.dll` next to the plugin, or an `AssemblyDependencyResolver` constructed from the plugin's path. The same shape as Fix 1, but the surface is the plugin folder, not the app folder. The MS Learn walkthrough at [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) shows the resolver pattern end to end.

**The build copied it, the publish did not.** For content files, check the evaluated `CopyToPublishDirectory` setting. Set it explicitly if needed, for example `<None Update="settings.json" CopyToPublishDirectory="PreserveNewest" />`.

## Related

- [Fix: The type or namespace name could not be found after a project reference](/2026/05/fix-the-type-or-namespace-name-could-not-be-found-after-project-reference/) is the compile-time cousin of this exception: the same `Private` and `TargetFramework` mismatches show up as `CS0246` at build, or as `FileNotFoundException` at run.
- [Fix: MSBuild MSB3027 could not copy exceeded retry count](/2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count/) covers the matching publish-time copy failure that leaves you with half a publish folder.
- [Fix: PlatformNotSupportedException in Native AOT](/2026/05/fix-platformnotsupportedexception-in-native-aot/) is the trim-and-publish lookalike where the assembly is present but a code path is not.
- [How to reduce cold-start time for a .NET 11 AWS Lambda](/2026/04/how-to-reduce-cold-start-time-for-a-dotnet-11-aws-lambda/) discusses self-contained vs framework-dependent tradeoffs for the same publish step.
- [How to use Native AOT with ASP.NET Core minimal APIs](/2026/04/how-to-use-native-aot-with-aspnetcore-minimal-apis/) is the deeper take on the trimmer warnings that catch this class of bug at build time.

## Sources

- [Understand dependency loading in .NET](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/overview) (MS Learn)
- [Host tracing in the .NET runtime host](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-environment-variables#dotnet_host_trace) (Microsoft Learn)
- [Controlling dependency assets with PackageReference](https://learn.microsoft.com/en-us/nuget/consume-packages/package-references-in-project-files#controlling-dependency-assets) (MS Learn)
- [Prepare .NET libraries for trimming](https://learn.microsoft.com/en-us/dotnet/core/deploying/trimming/prepare-libraries-for-trimming) (MS Learn)
- [`DynamicDependencyAttribute` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.codeanalysis.dynamicdependencyattribute) (MS Learn)
- [Create a .NET application with plugins](https://learn.microsoft.com/en-us/dotnet/core/tutorials/creating-app-with-plugin-support) (MS Learn)
- [`AppContext.BaseDirectory` API reference](https://learn.microsoft.com/en-us/dotnet/api/system.appcontext.basedirectory) (MS Learn)
