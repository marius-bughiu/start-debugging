---
title: "Fix: MissingMethodException for GetFromJsonAsync in a custom MSBuild task on .NET 10"
description: "Your MSBuild task ships its own System.Text.Json.dll, so JsonTypeInfo<T> no longer matches. Drop or downgrade that copy, or ship System.Net.Http.Json with it."
pubDate: 2026-12-17
template: error-page
tags:
  - "errors"
  - "dotnet"
  - "dotnet-10"
  - "dotnet-11"
  - "msbuild"
  - "system-text-json"
---

If a custom MSBuild task (or a library it calls) throws `MissingMethodException` for `HttpClientJsonExtensions.GetFromJsonAsync(HttpClient, String, JsonTypeInfo<T>, CancellationToken)`, the method exists. What fails is type identity: the task's folder contains its own `System.Text.Json.dll`, so MSBuild loads that copy into the task's plugin `AssemblyLoadContext`. `System.Net.Http.Json`, meanwhile, comes from the shared framework in the default context and binds to the framework's `System.Text.Json`. The `JsonTypeInfo<T>` your code passes in and the one the method expects are now two different types. Fix it by removing the extra `System.Text.Json.dll` from the task's output (drop or downgrade whatever package brings it in), or by shipping `System.Net.Http.Json` from the same package version next to it.

Everything below was reproduced with SDK 10.0.302 (MSBuild 18.6.11, runtime 10.0.10) and SDK 11.0.100 (MSBuild 18.12.2, runtime 11.0.0) on macOS 27.0.1, Apple Silicon. The task targets `net10.0`, the library it calls targets `net9.0`, and the HTTP response comes from a fake `HttpMessageHandler`, so no network is involved. The question came from [Stack Overflow](https://stackoverflow.com/questions/79864188), where the asker traced the split down to two load contexts and worked around it by loading `System.Net.Http.Json` by hand.

## The full error from dotnet build

```text
error MSB4018: The "FetchPackage" task failed unexpectedly.
error MSB4018: System.MissingMethodException: Method not found:
  'System.Threading.Tasks.Task`1<!!0> System.Net.Http.Json.HttpClientJsonExtensions.GetFromJsonAsync(
     System.Net.Http.HttpClient, System.String,
     System.Text.Json.Serialization.Metadata.JsonTypeInfo`1<!!0>,
     System.Threading.CancellationToken)'.
error MSB4018:    at Lib.PackageClient.GetAsync(String url, CancellationToken ct)
error MSB4018:    at Tasks.FetchPackage.Execute()
error MSB4018:    at Microsoft.Build.BackEnd.TaskExecutionHost.Execute()
```

When the task runs out of process (Visual Studio's .NET Framework `MSBuild.exe` with `Runtime="NET"`, or `TaskFactory="TaskHostFactory"`), the same exception arrives wrapped as `System.MissingMethodException->Microsoft.Build.Framework.BuildException.GenericBuildTransferredException`. Same cause, same fix.

## Why two copies of System.Text.Json break a method that exists

MSBuild on .NET loads every task assembly into its own `MSBuildLoadContext`, an `AssemblyLoadContext` named `MSBuild plugin <path to task dll>`. Its `Load` override, in [MSBuildLoadContext.cs](https://github.com/dotnet/msbuild/blob/main/src/Framework/Loader/MSBuildLoadContext.cs), resolves a dependency in this order:

1. The MSBuild assemblies (`Microsoft.Build`, `Microsoft.Build.Framework`, `Microsoft.Build.Utilities.Core`, and so on) always go to the default context.
2. If the task has a `.deps.json`, an `AssemblyDependencyResolver` reads it, and anything it resolves to a file is loaded **into the plugin context**.
3. Otherwise, a `<Name>.dll` in the task's folder is loaded into the plugin context, if its version is not lower than the one requested.
4. Anything else returns `null`, which falls back to the default context. That is where shared-framework assemblies like `System.Net.Http.Json` and `System.Text.Json` normally come from.

Step 4 is the happy path: when the task ships no copy of `System.Text.Json`, everything binds to the framework's copy in the default context and the call works. The trouble starts when a package puts a newer `System.Text.Json.dll` into the task's output. Step 2 now loads that copy into the plugin context, so your code and every library in the task folder compile their `JsonTypeInfo<T>` references against it. `System.Net.Http.Json` is not in the folder, so it still falls through to the default context and binds to the framework's `System.Text.Json`.

The runtime identifies a type by its assembly *instance*, not by name and version. The [AssemblyLoadContext docs](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/understanding-assemblyloadcontext) spell it out: the same type loaded into two contexts is two types, and converting between them fails. When the JIT looks for `GetFromJsonAsync(HttpClient, string, JsonTypeInfo<T>, CancellationToken)` where `JsonTypeInfo<T>` means the plugin context's type, the only overload on offer takes the default context's `JsonTypeInfo<T>`. No match, so `MissingMethodException`.

This is also why the same code runs fine from a console app: a normal app has one context and one `System.Text.Json`. And it is why rebuilding the library for `net10.0` changes nothing. The library's target framework was never the problem.

## Minimal repro: a .NET 10 task that ships System.Text.Json 11

The library stands in for the third-party package. It is plain source-generated JSON over `HttpClient`:

```csharp
// Lib/PackageClient.cs -- Lib.csproj: net9.0, ImplicitUsings enabled
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace Lib;

public sealed record PackageInfo(string Name, string Version);

[JsonSerializable(typeof(PackageInfo))]
internal sealed partial class LibJsonContext : JsonSerializerContext;

public sealed class PackageClient(HttpClient http)
{
    public Task<PackageInfo?> GetAsync(string url, CancellationToken ct = default) =>
        http.GetFromJsonAsync(url, LibJsonContext.Default.PackageInfo, ct);
}
```

The task project uses `EnableDynamicLoading`, which is what makes the SDK copy package dependencies and emit a `.deps.json` for a plugin. The trigger is the `System.Text.Json` reference. In real projects it usually arrives transitively; see the next section.

```xml
<!-- Tasks/Tasks.csproj: SDK 10.0.302 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <EnableDynamicLoading>true</EnableDynamicLoading>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.Build.Utilities.Core" Version="18.0.2"
                      PrivateAssets="all" ExcludeAssets="runtime" />
    <ProjectReference Include="../Lib/Lib.csproj" />
    <PackageReference Include="System.Text.Json" Version="11.0.1" />
  </ItemGroup>
</Project>
```

The task calls the library and logs which load context each JSON assembly lives in:

```csharp
// Tasks/FetchPackage.cs -- net10.0, Microsoft.Build.Utilities.Core 18.0.2
using System.Net;
using System.Runtime.Loader;
using System.Text;
using Microsoft.Build.Framework;

namespace Tasks;

sealed class FakeHandler : HttpMessageHandler
{
    protected override System.Threading.Tasks.Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request, CancellationToken ct) =>
        System.Threading.Tasks.Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("""{"Name":"left-pad","Version":"1.3.0"}""",
                                        Encoding.UTF8, "application/json")
        });
}

public sealed class FetchPackage : Microsoft.Build.Utilities.Task
{
    public override bool Execute()
    {
        var client = new Lib.PackageClient(new HttpClient(new FakeHandler()));
        try
        {
            var pkg = client.GetAsync("http://example.invalid/left-pad").GetAwaiter().GetResult();
            Log.LogMessage(MessageImportance.High, $"fetched: {pkg}");
            return true;
        }
        finally
        {
            Report("System.Text.Json");
            Report("System.Net.Http.Json");
        }
    }

    void Report(string name)
    {
        foreach (var alc in AssemblyLoadContext.All)
            foreach (var a in alc.Assemblies)
                if (a.GetName().Name == name)
                    Log.LogMessage(MessageImportance.High,
                        $"  {name} {a.GetName().Version} in '{alc.Name}' from {a.Location}");
    }
}
```

And a project that runs it:

```xml
<!-- Consumer/Consumer.proj -->
<Project>
  <UsingTask TaskName="Tasks.FetchPackage"
             AssemblyFile="$(MSBuildThisFileDirectory)../Tasks/bin/Debug/net10.0/Tasks.dll" />
  <Target Name="Build">
    <FetchPackage />
  </Target>
</Project>
```

`dotnet build Tasks/Tasks.csproj` followed by `dotnet build Consumer/Consumer.proj -v:m` prints the two copies and then the exception:

```text
System.Net.Http.Json 10.0.0.0 in 'Default' from /usr/local/share/dotnet/shared/Microsoft.NETCore.App/10.0.10/System.Net.Http.Json.dll
System.Text.Json 10.0.0.0 in 'Default' from /usr/local/share/dotnet/shared/Microsoft.NETCore.App/10.0.10/System.Text.Json.dll
System.Text.Json 11.0.0.0 in 'MSBuild plugin .../Tasks/bin/Debug/net10.0/Tasks.dll' from .../Tasks/bin/Debug/net10.0/System.Text.Json.dll
error MSB4018: System.MissingMethodException: Method not found: '... GetFromJsonAsync(...)'
```

Remove the `System.Text.Json` line, rebuild the task, and the same consumer prints `fetched: PackageInfo { Name = left-pad, Version = 1.3.0 }` with a single `System.Text.Json 10.0.0.0 in 'Default'`. Whether the task itself also calls `JsonSerializer.Deserialize` with its own source-generated context made no difference in this repro: it failed with the extra copy either way and passed without it.

## Finding which package put System.Text.Json in your task folder

Start with the output folder. If `bin/<config>/<tfm>/System.Text.Json.dll` exists next to your task, that is your second copy. `Tasks.deps.json` will list it under the package that owns it. Then ask NuGet why it is there:

```bash
dotnet nuget why Tasks/Tasks.csproj System.Text.Json
```

The common transitive culprit is a newer `Microsoft.Extensions.*` package. On `net10.0`, `Microsoft.Extensions.Configuration.Json` 11.0.1 and `Microsoft.Extensions.Logging.Console` 11.0.1 both depend on `System.Text.Json` 11.0.1. With the explicit reference replaced by `Microsoft.Extensions.Configuration.Json` 11.0.1, the repro failed the same way, and `dotnet nuget why` showed the chain:

```text
[net10.0]
 └── Microsoft.Extensions.Configuration.Json (v11.0.1)
     └── System.Text.Json (v11.0.1)
```

The same logic applies to any assembly that exists both in the shared framework and in a newer NuGet package: `System.Text.Json`, `System.Text.Encodings.Web`, `System.IO.Pipelines`, and the other `System.*` packages that also ship in `Microsoft.NETCore.App`. The error only surfaces when a type from such an assembly crosses into an API that still comes from the default context.

## The fix, in order of preference

**1. Keep the framework's System.Text.Json.** Remove the explicit reference, or bring the package that pulls it in down to the major version of the runtime MSBuild runs on (for a `net10.0` task built with SDK 10, the 10.0.x line). With `System.Text.Json` 10.0.1 instead of 11.0.1, the SDK's conflict resolution prefers the framework assembly, no `System.Text.Json.dll` is copied, and the repro passed with both assemblies in `'Default'`. The SDK also raises `NU1510` ("will not be pruned... likely unnecessary") on that reference, which is a hint to delete it entirely. This is the cleanest fix because your task uses exactly what MSBuild already has loaded.

**2. If you need the newer System.Text.Json, ship its partners too.** Add a `PackageReference` to `System.Net.Http.Json` with the same version:

```xml
<!-- Tasks/Tasks.csproj: keep STJ 11 and move System.Net.Http.Json into the plugin context -->
<PackageReference Include="System.Text.Json" Version="11.0.1" />
<PackageReference Include="System.Net.Http.Json" Version="11.0.1" />
```

Now `System.Net.Http.Json.dll` is in the task folder and the `.deps.json`, so it loads into the plugin context and binds to the plugin's `System.Text.Json`. The run printed:

```text
System.Net.Http.Json 11.0.0.0 in 'MSBuild plugin .../Tasks.dll' from .../Tasks/bin/Debug/net10.0/System.Net.Http.Json.dll
System.Text.Json 10.0.0.0 in 'Default' from .../Microsoft.NETCore.App/10.0.10/System.Text.Json.dll
System.Text.Json 11.0.0.0 in 'MSBuild plugin .../Tasks.dll' from .../Tasks/bin/Debug/net10.0/System.Text.Json.dll
fetched: PackageInfo { Name = left-pad, Version = 1.3.0 }
```

Two `System.Text.Json` copies are still loaded, which is fine as long as no JSON type crosses between them. It would break again if your task handed a `JsonTypeInfo` or `JsonElement` to MSBuild itself or to another framework assembly that has no package version in your folder.

**3. Stop calling the cross-context API.** The Stack Overflow asker fixed their case by getting the library to replace the `GetFromJsonAsync` call with a private helper. A helper that reads the stream and calls `JsonSerializer` directly works, because `JsonSerializer` lives in the plugin's own `System.Text.Json` and nothing crosses contexts. With `System.Text.Json` 11.0.1 still in the task folder, this version of the library passed:

```csharp
// Lib/PackageClient.cs -- net9.0, no System.Net.Http.Json involved
public async Task<PackageInfo?> GetAsync(string url, CancellationToken ct = default)
{
    using var stream = await http.GetStreamAsync(url, ct);
    return await JsonSerializer.DeserializeAsync(stream, LibJsonContext.Default.PackageInfo, ct);
}
```

It is a reasonable change inside a library you own, but it treats the symptom: the next framework API that takes a JSON type will fail the same way.

The asker's other workaround, calling `LoadFromAssemblyPath` on the plugin context for `System.Net.Http.Json` before touching the library, has the same effect as fix 2 but depends on load order and on a hard-coded path. Prefer the package reference.

## Things that look like fixes but are not

**TaskHostFactory.** Running the task out of process with `TaskFactory="TaskHostFactory"` on the `UsingTask` did not help. The task host uses the same `MSBuildLoadContext`, so the repro failed with the wrapped `GenericBuildTransferredException` form of the error.

**Upgrading the SDK.** Under SDK 11.0.100, MSBuild runs on runtime 11.0.0, whose `System.Text.Json` has the same assembly version (11.0.0.0) as the 11.0.1 package. It still failed, because two files mean two load contexts: `System.Text.Json 11.0.0.0 in 'Default'` and `System.Text.Json 11.0.0.0 in 'MSBuild plugin ...'`. Matching version numbers do not unify assemblies across contexts.

**Retargeting the library.** Rebuilding the library for `net10.0` or `net11.0` changes which reference assemblies it compiles against, not which `System.Text.Json` the task folder carries.

**Turning off EnableDynamicLoading.** Without it, a class library does not copy package assemblies to its output, so the task fails earlier with `FileNotFoundException: Could not load file or assembly 'System.Text.Json, Version=11.0.0.0'`. That is the same problem, caught at load time instead of at the call. For that error outside MSBuild, see [fixing "Could not load file or assembly" in a published app](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/).

## Related

- Another MSBuild-hosted `MissingMethodException` caused by mismatched dependency versions: [MAUIR0001 in .NET MAUI Resizetizer](/2026/09/fix-maui-resizetizer-mauir0001-missingmethodexception-svg-filter-text/).
- The same class of version mismatch at app runtime: [Could not load file or assembly Microsoft.Data.SqlClient 7.0.0.0](/2026/09/fix-could-not-load-file-or-assembly-microsoft-data-sqlclient-version-7-0-0-0/).
- The fake `HttpMessageHandler` used in the repro is the same technique as in [how to unit test code that uses HttpClient](/2026/04/how-to-unit-test-code-that-uses-httpclient/).
- Background on the source-generated `JsonTypeInfo` overloads: [C# 14 interceptors and System.Text.Json source generation](/2026/02/csharp-14-interceptors-system-text-json-source-generation-ergonomics/).

## Sources

- [MSBuildLoadContext.cs](https://github.com/dotnet/msbuild/blob/main/src/Framework/Loader/MSBuildLoadContext.cs) in dotnet/msbuild, the plugin load context and its resolution order.
- [Task isolation and dependencies spec](https://github.com/dotnet/msbuild/blob/main/documentation/specs/task-isolation-and-dependencies.md) in dotnet/msbuild.
- [Understanding System.Runtime.Loader.AssemblyLoadContext](https://learn.microsoft.com/en-us/dotnet/core/dependency-loading/understanding-assemblyloadcontext) on MS Learn, type identity across contexts.
- [MSBuild properties for Microsoft.NET.Sdk](https://learn.microsoft.com/en-us/dotnet/core/project-sdk/msbuild-props) on MS Learn, `EnableDynamicLoading`.
- [MSBuild C# custom task throws MissingMethodException](https://stackoverflow.com/questions/79864188) on Stack Overflow.
