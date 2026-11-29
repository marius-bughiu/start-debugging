---
title: "How to make AppHostRelativeDotNet work on dotnet build, not just dotnet publish"
description: "AppHostDotNetSearch and AppHostRelativeDotNet only change the apphost that publish writes. A six-line MSBuild target copies that apphost into bin on every Release build, so a Rebuild-and-copy release finds a runtime in ./Lib/DotNet."
pubDate: 2026-11-29
template: how-to
tags:
  - "dotnet"
  - "dotnet-10"
  - "dotnet-11"
  - "msbuild"
  - "deployment"
  - "winforms"
---

`AppHostDotNetSearch` and `AppHostRelativeDotNet` (.NET 9 and later) are applied only to the apphost that `dotnet publish` writes. A plain `Build` or `Rebuild` copies an unmodified apphost into `bin`. That apphost searches `DOTNET_ROOT` and the global install, and never looks in `./Lib/DotNet`. The SDK already builds the configured apphost in a private target named `_CreateAppHostForPublish`. Depend on that target from your own target after `CopyFilesToOutputDirectory`, then copy its output (`obj/.../apphost_publish.exe`) over the exe in `bin`, and every Release build ships an exe that loads the runtime from `./Lib/DotNet`. Alternatively, run `Rebuild;Publish` in one MSBuild call with `PublishDir` set to the build output folder. I verified both on SDK 11.0.100 and SDK 10.0.403 on 2026-11-29, with a .NET 11 console app run on macOS arm64 and a `net10.0-windows` WinForms `win-x86` app cross-built from the same machine.

## Why the bin folder exe ignores ./Lib/DotNet

This question comes up from teams moving a legacy WinForms app off a .NET Framework launcher ([Stack Overflow 80010505](https://stackoverflow.com/questions/80010505)). The release script runs `Rebuild`, then copies `bin\Release\...` to a deployment folder that also contains a private .NET runtime in `Lib\DotNet`. Publish with the two properties works. Build with the same properties does not, and nothing warns you.

The reason is a deliberate choice in the SDK. Both properties feed one task call, and that call lives in `Microsoft.NET.Publish.targets`, not in the build targets. The comment above it in SDK 11.0.100 and in SDK 10.0.301/10.0.403 says the SDK should "only do this on publish, such that the inner dev loop is unaffected". The [MSBuild properties reference](https://learn.microsoft.com/en-us/dotnet/core/project-sdk/msbuild-props#apphostdotnetsearch) says the same: these settings change the executable produced on publish, not on build.

Here is the relevant wiring, trimmed from `Sdks/Microsoft.NET.Sdk/targets/` in SDK 11.0.100:

```xml
<!-- Microsoft.NET.Sdk.targets: runs during BUILD -->
<Target Name="_GetAppHostCreationConfiguration" ...>
  <AppHostDotNetSearch Condition="'$(AppHostRelativeDotNet)' != '' and '$(AppHostDotNetSearch)' == ''">AppRelative</AppHostDotNetSearch>
  <_UpdateAppHostForPublish Condition="... ('$(AppHostRelativeDotNet)' != '' or '$(AppHostDotNetSearch)' != '')">true</_UpdateAppHostForPublish>
</Target>

<Target Name="_CreateAppHost" ...>
  <!-- no DotNetSearchLocations, no AppRelativeDotNet -->
  <CreateAppHost AppHostDestinationPath="$(AppHostIntermediatePath)" ... />
</Target>

<!-- Microsoft.NET.Publish.targets: runs only as part of PUBLISH -->
<Target Name="_CreateAppHostForPublish"
        Condition="'$(_UpdateAppHostForPublish)' == 'true' and ...">
  <CreateAppHost AppHostDestinationPath="$(AppHostForPublishIntermediatePath)"
                 DotNetSearchLocations="$(AppHostDotNetSearch)"
                 AppRelativeDotNet="$(AppHostRelativeDotNet)" ... />
</Target>
```

So build always produces `obj/<config>/<tfm>/<rid>/apphost(.exe)` with default search behaviour. Publish produces a second file, `apphost_publish(.exe)`, with your search settings stamped into it, and swaps it in under the name `<AssemblyName>.exe` in the publish folder. Notice that setting `AppHostRelativeDotNet` alone already implies `AppRelative`. You do not need both properties.

## Minimal repro

The repro uses a console app so it can run on any OS. The behaviour is the same for `WinExe`, because the host does not care what kind of app it starts.

```xml
<!-- HelloRel.csproj, .NET 11 SDK 11.0.100 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net11.0</TargetFramework>
    <RuntimeIdentifier>osx-arm64</RuntimeIdentifier>
    <SelfContained>false</SelfContained>
    <UseAppHost>true</UseAppHost>
    <ImplicitUsings>enable</ImplicitUsings>
    <AppHostDotNetSearch>AppRelative</AppHostDotNetSearch>
    <AppHostRelativeDotNet>./Lib/DotNet</AppHostRelativeDotNet>
  </PropertyGroup>
</Project>
```

```csharp
// Program.cs, .NET 11, C# 15
using System.Runtime.InteropServices;
Console.WriteLine($"Runtime: {RuntimeInformation.FrameworkDescription}");
Console.WriteLine($"Loaded from: {Path.GetDirectoryName(typeof(object).Assembly.Location)}");
```

The test machine has only the 10.0.10 runtime in the global location (`/usr/local/share/dotnet`). The 11.0.0 runtime exists only in a private SDK folder. Build, put a runtime layout (`host/fxr/11.0.0` plus `shared/Microsoft.NETCore.App/11.0.0`, 86 MB) in `bin/.../Lib/DotNet`, and run the exe with a clean environment so `DOTNET_ROOT` cannot help:

```bash
dotnet build -c Release
env -i HOME=$HOME PATH=/usr/bin:/bin ./bin/Release/net11.0/osx-arm64/HelloRel
```

```text
You must install or update .NET to run this application.

Framework: 'Microsoft.NETCore.App', version '11.0.0' (arm64)
.NET location: /usr/local/share/dotnet

The following frameworks were found:
  10.0.10 at [/usr/local/share/dotnet/shared/Microsoft.NETCore.App]
```

The host trace (`COREHOST_TRACE=1`) shows why:

```text
.NET root search location options: 0
Found registered install location '/usr/local/share/dotnet'.
Using global install location [/usr/local/share/dotnet] as runtime location.
```

Search options `0` means "default": `DOTNET_ROOT`, then the global location. The exe in `bin` is byte-identical to `obj/.../apphost`, and `strings` finds no `Lib/DotNet` in it. After `dotnet publish`, the published exe traces like this instead:

```text
Embedded app-relative .NET path: './Lib/DotNet'
.NET root search location options: 2
Using app-relative location [.../pub/Lib/DotNet] as runtime location.
```

## Fix: stamp the configured apphost into bin on every Release build

You do not have to rebuild the apphost yourself. The SDK target that does it, `_CreateAppHostForPublish`, has no dependency on the rest of publish. It needs only the compiled assembly and the apphost template, and both exist by the time build copies files to the output folder.

1. Keep `AppHostRelativeDotNet` (and optionally `AppHostDotNetSearch`) in the project file, not only on the publish command line, so build sees them.
2. Add a target that depends on `_CreateAppHostForPublish` and runs after `CopyFilesToOutputDirectory`.
3. In that target, copy `$(AppHostForPublishIntermediatePath)` over `$(OutDir)$(AssemblyName)$(_NativeExecutableExtension)`.
4. Restrict it to Release so Debug and F5 keep using the default search (see the gotchas below).
5. Keep copying the runtime into `Lib\DotNet` next to the exe, exactly as the release script already does.

The full project file for the WinForms case from the question looks like this:

```xml
<!-- LegacyForms.csproj, .NET 10 SDK 10.0.403 (also verified on SDK 11.0.100) -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>WinExe</OutputType>
    <TargetFramework>net10.0-windows</TargetFramework>
    <UseWindowsForms>true</UseWindowsForms>
    <ImplicitUsings>enable</ImplicitUsings>
    <RuntimeIdentifier>win-x86</RuntimeIdentifier>
    <SelfContained>false</SelfContained>
    <UseAppHost>true</UseAppHost>
    <AppHostRelativeDotNet>./Lib/DotNet</AppHostRelativeDotNet>
  </PropertyGroup>

  <!-- Build/Rebuild: put the publish-flavoured apphost in bin -->
  <Target Name="UseAppRelativeAppHostOnBuild"
          AfterTargets="CopyFilesToOutputDirectory"
          DependsOnTargets="_CreateAppHostForPublish"
          Condition="'$(Configuration)' == 'Release'">
    <Copy Condition="'$(_UpdateAppHostForPublish)' == 'true'"
          SourceFiles="$(AppHostForPublishIntermediatePath)"
          DestinationFiles="$(OutDir)$(AssemblyName)$(_NativeExecutableExtension)" />
  </Target>
</Project>
```

Two details matter here. The `Condition` on `Copy` reads `_UpdateAppHostForPublish`. That property is set inside `_GetAppHostCreationConfiguration`, and `_CreateAppHost` has already run that target during build, so the value is known when the target runs. Put that check on the task, not on the target, because MSBuild evaluates a target's own condition before it runs the target's `DependsOnTargets`. And `AfterTargets="CopyFilesToOutputDirectory"` runs your copy after the SDK's own `_CopyAppHost` step, so the SDK copy cannot overwrite yours.

Here is what that gives you, measured on the reproduction projects:

| Scenario | Exe in `bin` | Result with runtime only in `./Lib/DotNet` |
| --- | --- | --- |
| `dotnet build -c Release`, no target | identical to `obj/apphost` | fails, looks in global location |
| `msbuild -t:Rebuild -p:Configuration=Release`, with target | identical to `apphost_publish` | runs, loads 11.0.0 from `Lib/DotNet` |
| No-op incremental build, with target | still `apphost_publish` | runs |
| Edit `Program.cs`, build again, with target | regenerated `apphost_publish` | runs |
| `dotnet build -c Debug`, with target | default apphost (0 `Lib/DotNet` strings) | uses `DOTNET_ROOT` / global, as before |
| `win-x86` WinForms Release, cross-built on macOS | `LegacyForms.exe` == `apphost_publish.exe`, contains `./Lib/DotNet` | not run (no Windows host in this test) |

I ran the Windows exe check on macOS with `EnableWindowsTargeting=true`. It confirms the right bytes land in `bin\Release\net10.0-windows\win-x86\LegacyForms.exe`, but I did not launch the exe on Windows. The host logic that reads the embedded path is the same `apphost` code on every OS. The publish route already works for the asker on Windows, and this target produces the same file as publish (`cmp` reports them identical).

The incremental case works because `_CreateAppHostForPublish` declares `Inputs="@(IntermediateAssembly);$(AppHostSourcePath)"`. It regenerates `apphost_publish` whenever the dll changes. The `Copy` task then overwrites the exe in `bin` on every build, which is harmless for a file this small (128 KB for the `win-x86` WinForms exe here).

## Alternative: Rebuild and Publish in one MSBuild call

If you would rather not touch a private SDK target, you can keep a single build step and still go through publish. Pass both targets and point `PublishDir` at the folder the copy script already reads:

```bash
dotnet msbuild -restore "-t:Rebuild;Publish" -p:Configuration=Release -p:PublishDir=bin/Release/net11.0/osx-arm64/
```

With `msbuild.exe` on Windows the shape is the same: `msbuild.exe /restore /t:Rebuild;Publish /p:Configuration=Release /p:PublishDir=bin\Release\net10.0-windows\win-x86\`. `Publish` does not build a second time, because `Build` already ran in the same invocation and MSBuild runs each target only once per project. Publish then copies the configured apphost over the build exe in the same folder. With a project that had no custom target, the exe in `bin` loaded 11.0.0 from `Lib/DotNet` afterwards.

The accepted answer on the question suggests a post-build event that runs `dotnet publish --no-build`. That works too, but it starts a second MSBuild process from inside the first, and it ties your build to the CLI being on `PATH` on the build agent. The one-call version has neither problem.

Use the custom target if the release script must stay exactly `Rebuild`. Use `Rebuild;Publish` if you can change one line in the script and want to stay on public, documented behaviour.

## Gotchas when the exe only looks in ./Lib/DotNet

- **`AppRelative` alone is strict.** With only `AppRelative`, the host ignores `DOTNET_ROOT` and the global install entirely. When `Lib/DotNet` is missing, it fails with exit code 131 and tells you exactly where it looked:

  ```text
  You must install .NET to run this application.
  .NET location: Not found - search options: [ app_relative ], app-relative path: .../osx-arm64/./Lib/DotNet
  ```

  To fall back to an installed runtime, list several locations: `<AppHostDotNetSearch>AppRelative;Global</AppHostDotNetSearch>`. The allowed values are `AppLocal`, `AppRelative`, `EnvironmentVariable` and `Global`, separated by semicolons ([deployment docs](https://learn.microsoft.com/en-us/dotnet/core/deploying/#configure-net-install-search-behavior)).
- **`dotnet run` and F5 obey the stamped exe.** `dotnet run -c Release` launched the patched apphost and loaded the runtime from `bin/.../Lib/DotNet`, even with `DOTNET_ROOT` set. That is why the target above is limited to Release. If you also stamp Debug, every developer needs a runtime in `bin\Debug\...\Lib\DotNet`.
- **The relative path is resolved from the exe's folder, not the working directory.** The error above shows `<exe folder>/./Lib/DotNet`. Shortcuts with a different "Start in" folder are fine.
- **The runtime layout must be the real one.** The host looks for `host/fxr/<version>/hostfxr.dll` (`libhostfxr.dylib` on macOS), and then `shared/Microsoft.NETCore.App/<version>`. For WinForms you also need `shared/Microsoft.WindowsDesktop.App/<version>`. The zip of the Windows Desktop Runtime from the [.NET download page](https://dotnet.microsoft.com/download/dotnet/10.0) has exactly this layout.
- **Architecture must match.** A `win-x86` apphost is a 32-bit process and can only load a 32-bit `hostfxr.dll`, so `Lib\DotNet` must hold the x86 runtime, not the x64 one most download links default to. I did not reproduce the exact error for a mismatched folder in this test; `COREHOST_TRACE=1` will show which `hostfxr` it tried to load.
- **`_CreateAppHostForPublish`, `_UpdateAppHostForPublish`, `AppHostForPublishIntermediatePath` and `_NativeExecutableExtension` are SDK internals.** They are identical in SDK 10.0.301, 10.0.403 and 11.0.100, but nothing guarantees them. If a future SDK renames one, the `Copy` condition is false and the build silently produces a default apphost again. Add a smoke test to the release script (`strings` or `findstr /c:"Lib/DotNet" YourApp.exe`) to catch that.
- **Single-file publish does not take this path.** `_UpdateAppHostForPublish` is never set when `PublishSingleFile` uses the single-file host. That fits the question, which keeps `SelfContained=false` and the runtime as a separate folder.
- **Clean leaves `apphost_publish` in `obj`.** It is not registered in `FileWrites`. That does no harm, because the next build regenerates it from its inputs.

If the remaining failure is a version mismatch rather than a search-location problem (the host finds `Lib/DotNet` but rejects the runtime in it), the error text looks almost the same. The trace line `Using app-relative location [...]` tells the two apart. Once that line appears, the problem is the runtime in the folder, not the apphost.

## Related

- [What is the difference between dotnet build and dotnet publish](/2026/07/what-is-the-difference-between-dotnet-build-and-dotnet-publish/) covers the other places where build output and publish output differ on purpose.
- [Fix: You must install or update .NET to run this application, with a .NET 11 RC runtime installed](/2026/11/fix-you-must-install-or-update-dotnet-with-dotnet-11-rc-runtime-installed/) is the version-mismatch case of the same host error.
- [Framework-dependent vs self-contained vs Native AOT for a .NET 11 container image](/2026/09/framework-dependent-vs-self-contained-vs-native-aot-for-a-dotnet-11-container-image/) weighs shipping the runtime against relying on an installed one.
- [Fix: Could not load file or assembly in a published app](/2026/05/fix-could-not-load-file-or-assembly-in-published-app/) helps when the host starts but a dependency is missing from the copied folder.
- [How to show MSBuild Exec output in dotnet build with the terminal logger](/2026/11/how-to-show-msbuild-exec-output-in-dotnet-build-with-the-terminal-logger/) is useful when you add a smoke-test step to the release target.

## Sources

- [MSBuild properties: AppHostDotNetSearch](https://learn.microsoft.com/en-us/dotnet/core/project-sdk/msbuild-props#apphostdotnetsearch) and [AppHostRelativeDotNet](https://learn.microsoft.com/en-us/dotnet/core/project-sdk/msbuild-props#apphostrelativedotnet), MS Learn.
- [Configure .NET install search behavior](https://learn.microsoft.com/en-us/dotnet/core/deploying/#configure-net-install-search-behavior), .NET application publishing overview, MS Learn.
- `Microsoft.NET.Sdk.targets` and `Microsoft.NET.Publish.targets` in SDK 11.0.100 and 10.0.403 (targets `_GetAppHostCreationConfiguration`, `_CreateAppHost`, `_CreateAppHostForPublish`), from the [dotnet/sdk repository](https://github.com/dotnet/sdk/tree/main/src/Tasks/Microsoft.NET.Build.Tasks/targets).
- [Stack Overflow 80010505](https://stackoverflow.com/questions/80010505): "How to configure a .NET 10 WinForms application to use a local .NET runtime during a normal build instead of publishing?"
