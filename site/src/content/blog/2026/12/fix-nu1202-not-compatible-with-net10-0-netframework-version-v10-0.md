---
title: "Fix: NU1202 \"Package is not compatible with net10.0 (.NETFramework,Version=v10.0)\""
description: "A stale MSBuildSDKsPath environment variable makes dotnet load an old SDK's targets, and SDKs before 5.0 read net10.0 as .NET Framework 10.0. Delete the variable and open a new shell."
pubDate: 2026-12-19
template: error-page
tags:
  - "errors"
  - "nuget"
  - "msbuild"
  - "dotnet"
  - "dotnet-10"
  - "dotnet-cli"
---

The `(.NETFramework,Version=v10.0)` part is the clue: your project is not being built by the .NET 10 SDK's targets at all. Almost always an old `MSBuildSDKsPath` environment variable points `dotnet` at the `Sdks` folder of an ancient SDK (2.x or 3.x), and those SDKs parse `net10.0` as ".NET Framework 10.0". Delete the variable, open a new terminal (and restart Visual Studio), and restore again.

Everything below was checked on macOS (osx-arm64) with .NET SDK 10.0.302 and `Microsoft.EntityFrameworkCore` 10.0.0. The same mechanism applies on Windows, where this error is most often reported.

## The error in context

The report that prompted this post came from a [Stack Overflow question](https://stackoverflow.com/questions/80023559) about a brand-new Blazor app: MudBlazor installed fine, but every EF Core 10 package (10.0.0 through 10.0.16) failed restore, and so did scaffolding:

```text
error NU1202: Package Microsoft.EntityFrameworkCore 10.0.0 is not compatible with net10.0 (.NETFramework,Version=v10.0). Package Microsoft.EntityFrameworkCore 10.0.0 supports: net10.0 (.NETCoreApp,Version=v10.0)
```

Read the two framework strings side by side. NuGet is reporting two different frameworks that share the short name `net10.0`. The package targets `.NETCoreApp,Version=v10.0`, which is what `net10.0` means. Your project, though, was evaluated as `.NETFramework,Version=v10.0`, a framework that does not exist. The `.csproj` is usually perfectly fine: `<TargetFramework>net10.0</TargetFramework>` with `Sdk="Microsoft.NET.Sdk.Web"`. The asker's own answer confirmed the cause: an `MSBuildSdksPath` environment variable they had set about six years earlier.

## Why this happens

Two facts combine.

**1. `dotnet` trusts the `MSBuildSDKsPath` environment variable over its own SDK.** When the CLI launches MSBuild it passes the location of the `Sdks` folder (the one holding `Microsoft.NET.Sdk`, `Microsoft.NET.Sdk.Web` and so on). The code in [`MSBuildForwardingAppWithoutLogging.cs`](https://github.com/dotnet/sdk/blob/release/10.0.3xx/src/Cli/Microsoft.DotNet.Cli.Utils/MSBuildForwardingAppWithoutLogging.cs) checks the environment first:

```csharp
// dotnet/sdk, release/10.0.3xx, MSBuildForwardingAppWithoutLogging.cs
private static string GetMSBuildSDKsPath()
{
    var envMSBuildSDKsPath = Environment.GetEnvironmentVariable("MSBuildSDKsPath");

    if (envMSBuildSDKsPath != null)
    {
        return envMSBuildSDKsPath;
    }

    return Path.Combine(AppContext.BaseDirectory, SdksDirectoryName);
}
```

So `dotnet --version` still says 10.0.302 and MSBuild 18 still runs, but `Sdk="Microsoft.NET.Sdk"` resolves to whatever folder the variable names, props, targets and build tasks included.

**2. SDKs before 5.0 did not know that `net5.0` and later mean .NET Core.** In .NET Core SDK 3.1, [`Microsoft.NET.TargetFrameworkInference.targets`](https://github.com/dotnet/sdk/blob/release/3.1.4xx/src/Tasks/Microsoft.NET.Build.Tasks/targets/Microsoft.NET.TargetFrameworkInference.targets) split the TFM with string trimming and mapped the bare prefix `net` to .NET Framework:

```xml
<!-- .NET Core SDK 3.1.4xx, Microsoft.NET.TargetFrameworkInference.targets -->
<_ShortFrameworkIdentifier>$(TargetFramework.TrimEnd('.0123456789'))</_ShortFrameworkIdentifier>
<_ShortFrameworkVersion>$(TargetFramework.Substring($(_ShortFrameworkIdentifier.Length)))</_ShortFrameworkVersion>
...
<TargetFrameworkIdentifier Condition="'$(_ShortFrameworkIdentifier)' == 'netcoreapp'">.NETCoreApp</TargetFrameworkIdentifier>
<TargetFrameworkIdentifier Condition="'$(_ShortFrameworkIdentifier)' == 'net'">.NETFramework</TargetFrameworkIdentifier>
```

For `net48` that gives `.NETFramework,Version=v4.8`, which is correct. For `net10.0` it gives `.NETFramework,Version=v10.0`. The [5.0 SDK](https://github.com/dotnet/sdk/blob/release/5.0.1xx/src/Tasks/Microsoft.NET.Build.Tasks/targets/Microsoft.NET.TargetFrameworkInference.targets) replaced that with `$([MSBuild]::GetTargetFrameworkIdentifier('$(TargetFramework)'))`, which knows that `net5.0+` is .NET Core.

NuGet then restores for the framework it was handed. EF Core 10 ships only a `net10.0` (.NETCoreApp) asset, so it reports NU1202 and prints both monikers.

## Minimal repro

You need an old SDK's `Sdks` folder for the exact message. Downloading a .NET Core 3.1 SDK was not possible in the environment used for this post, so the repro below is split into three checks that were run, plus the source quoted above.

The project:

```xml
<!-- App.csproj: .NET SDK 10.0.302, Microsoft.EntityFrameworkCore 10.0.0 -->
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore" Version="10.0.0" />
  </ItemGroup>
</Project>
```

With a clean environment, `dotnet restore` succeeds and the evaluated properties look like this:

```bash
# .NET SDK 10.0.302
dotnet msbuild -getProperty:TargetFrameworkMoniker -getProperty:MSBuildSDKsPath
```

```json
{
  "Properties": {
    "TargetFrameworkMoniker": ".NETCoreApp,Version=v10.0",
    "MSBuildSDKsPath": "/usr/local/share/dotnet/sdk/10.0.302/Sdks"
  }
}
```

**Check 1: the exact NU1202 text comes from a `.NETFramework` evaluation.** Forcing the two properties an old SDK would infer, with global properties, gives the reported error word for word:

```bash
# .NET SDK 10.0.302
dotnet restore -p:TargetFrameworkIdentifier=.NETFramework -p:TargetFrameworkVersion=v10.0
```

```text
error NU1202: Package Microsoft.EntityFrameworkCore 10.0.0 is not compatible with net10.0 (.NETFramework,Version=v10.0). Package Microsoft.EntityFrameworkCore 10.0.0 supports: net10.0 (.NETCoreApp,Version=v10.0)
```

**Check 2: the 3.1 parsing logic really produces that moniker.** Putting the SDK 3.1 property expressions quoted above into a standalone `infer31.proj` and evaluating them under MSBuild 18:

```bash
# .NET SDK 10.0.302 (MSBuild 18.6), evaluating SDK 3.1's inference expressions
for tf in net48 net472 netcoreapp3.1 net5.0 net8.0 net10.0; do
  dotnet msbuild infer31.proj -t:Show -p:TargetFramework=$tf -nologo -v:m
done
```

```text
net48 -> .NETFramework,Version=v4.8
net472 -> .NETFramework,Version=v4.7.2
netcoreapp3.1 -> .NETCoreApp,Version=v3.1
net5.0 -> .NETFramework,Version=v5.0
net8.0 -> .NETFramework,Version=v8.0
net10.0 -> .NETFramework,Version=v10.0
```

The same loop over the 5.0-style `GetTargetFrameworkIdentifier` expression prints `.NETCoreApp,Version=v10.0` for `net10.0`.

**Check 3: the environment variable really overrides the SDK.** The only other SDK on the test machine was an 8.0.131 install, so pointing the variable at its `Sdks` folder shows the override with a newer, but still too old, SDK:

```bash
# .NET SDK 10.0.302 CLI, MSBuildSDKsPath pointing at SDK 8.0.131
export MSBuildSDKsPath=$HOME/sdk8/sdk/8.0.131/Sdks
dotnet --version
dotnet msbuild -getProperty:NETCoreSdkVersion
dotnet restore
```

```text
10.0.302
8.0.131
.../sdk/8.0.131/Sdks/Microsoft.NET.Sdk/targets/Microsoft.NET.TargetFrameworkInference.targets(166,5): error NETSDK1045: The current .NET SDK does not support targeting .NET 10.0.  Either target .NET 8.0 or lower, or use a version of the .NET SDK that supports .NET 10.0.
```

`dotnet --version` reports 10.0.302 while the SDK that actually evaluated the project is 8.0.131. That mismatch is the signature of this problem. An SDK 5.0 to 9.0 folder fails with NETSDK1045 because it parses `net10.0` correctly and knows it is too new; a 2.x or 3.x folder parses it as .NET Framework and fails later, at restore, with NU1202.

## The fix

### 1. Confirm the variable is set

On Windows (PowerShell), check the current process and both persistent scopes, because the variable can live in either:

```powershell
# Windows PowerShell 5.1 / PowerShell 7
Get-ChildItem Env: | Where-Object Name -like 'MSBuild*'
[Environment]::GetEnvironmentVariable('MSBuildSDKsPath', 'User')
[Environment]::GetEnvironmentVariable('MSBuildSDKsPath', 'Machine')
```

On macOS or Linux:

```bash
env | grep -i msbuild
grep -rn "MSBuildSDKsPath" ~/.zshrc ~/.zprofile ~/.bashrc ~/.bash_profile ~/.profile /etc/environment 2>/dev/null
```

If you cannot find a variable but suspect the same thing, ask MSBuild directly. `NETCoreSdkVersion` and `MSBuildSDKsPath` tell you which SDK's targets evaluated the project, independent of what `dotnet --version` prints:

```bash
# any .NET 5+ SDK
dotnet msbuild -getProperty:NETCoreSdkVersion -getProperty:MSBuildSDKsPath -getProperty:TargetFrameworkMoniker
```

If `MSBuildSDKsPath` does not point inside the SDK reported by `dotnet --version`, or `TargetFrameworkMoniker` starts with `.NETFramework` for a `net5.0+` project, you have found it. Note that `dotnet --info` does not show the override.

### 2. Remove it

Windows, user and machine scope (the second line needs an elevated prompt):

```powershell
[Environment]::SetEnvironmentVariable('MSBuildSDKsPath', $null, 'User')
[Environment]::SetEnvironmentVariable('MSBuildSDKsPath', $null, 'Machine')
```

You can do the same in System Properties, Environment Variables. On macOS or Linux, delete the `export MSBuildSDKsPath=...` line from your shell profile and `unset MSBuildSDKsPath` in the current shell.

### 3. Start fresh processes

A Windows process keeps the environment it was started with. Terminals, Visual Studio, VS Code and anything they launched still carry the old value until they are restarted. Close them and open new ones; a reboot is the blunt version of the same thing, which is why the original asker's restart fixed it. On the test machine, a new shell without the variable restored and built the project immediately (`dotnet run` printed `10.0.0.0`, the EF Core assembly version), with no `dotnet build-server shutdown` needed.

### 4. Restore and clean up stale assets

```bash
# .NET SDK 10.0.302
dotnet restore
dotnet build
```

If anything still looks odd, delete `obj/` once. `obj/project.assets.json` from the failed restore records the bogus framework and gets regenerated on the next restore.

## Gotchas and variants

**The variable name is case-sensitive on macOS and Linux.** The CLI reads exactly `MSBuildSDKsPath`. On the test machine, `MSBuildSdksPath` and `MSBUILDSDKSPATH` were ignored and the build used SDK 10.0.302. On Windows, environment variable names are case-insensitive, so any casing triggers the override. That is why the Stack Overflow answer's `MSBuildSdksPath` spelling broke a Windows machine.

**Why did MudBlazor install fine?** The asker's question does not show enough to say. Installing a package through the NuGet UI and running `dotnet restore` in a terminal are different processes with possibly different environments, so test from the shell that actually fails before drawing conclusions.

**A missing folder gives a different error.** If the variable points at a directory that no longer exists, you do not get NU1202. You get SDK resolution failure:

```text
error : Could not resolve SDK "Microsoft.NET.Sdk". Exactly one of the probing messages below indicates why we could not resolve the SDK.
error MSB4236: The SDK 'Microsoft.NET.Sdk' specified could not be found.
```

Same fix: remove the variable.

**`MSBuildExtensionsPath` is the sibling trap.** The CLI also forwards `MSBuildExtensionsPath` from the environment when it is set. Pointing it at a bogus folder on the test machine produced `error : Invalid restore input. Missing required property 'OutputPath' for project type 'PackageReference'`, which looks nothing like the real cause. Check for both variables at once with the `MSBuild*` filter above.

**NETSDK1045 with a correct-looking SDK install.** If `dotnet --version` says 10.x but you get "The current .NET SDK does not support targeting .NET 10.0", run the `NETCoreSdkVersion` check before reinstalling anything. It may be this variable pointing at a 5.0 to 9.0 SDK. A `global.json` pinning an old SDK is the other common cause; `dotnet --version` reflects that one, so it is easy to tell apart.

**A real NU1202.** If both monikers are `.NETCoreApp`, for example `not compatible with net8.0 (.NETCoreApp,Version=v8.0)`, the package genuinely has no asset for your target framework. That is a version choice problem, not an environment problem: pick a package version that supports your TFM or raise the TFM.

**Old-style `.csproj` files.** A non-SDK project with `<TargetFrameworkVersion>v10.0</TargetFrameworkVersion>` would also produce `.NETFramework,Version=v10.0`, because legacy projects are .NET Framework by default. If the file has no `Sdk="..."` attribute, convert it to an SDK-style project rather than hunting for environment variables.

## Related

- [The "Package 'X' is incompatible with 'all' frameworks in project" message](/2026/11/fix-package-is-incompatible-with-all-frameworks-in-project-dotnet-add-package/) is the `dotnet add package` wrapper around NU1202 and its siblings.
- [Fixing "The command 'dotnet' could not be found" on CI](/2026/05/fix-the-command-dotnet-could-not-be-found-on-ci/) covers the other half of "the SDK on PATH is not the one you think".
- [A 404 for blazor.server.js after installing a new SDK](/2026/08/fix-404-not-found-for-blazor-server-js-after-installing-a-new-dotnet-sdk/) is another case of stale state surviving an SDK change.
- When the evaluation is too tangled to reason about by hand, [the Binlog MCP server can read an MSBuild binary log for you](/2026/06/dotnet-binlog-mcp-server-ai-investigates-msbuild-builds/); a `dotnet restore -bl` log shows the full path of every SDK targets file that was imported.
- If you juggle several SDKs, [dotnetup installs the SDK your global.json pins](/2026/10/dotnetup-public-preview-installs-the-sdk-your-global-json-pins/) without environment variable tricks.

## Sources

- Stack Overflow: [Unable to install Entity Framework Core v10.0.x because of (.NETFramework,Version=v10.0) reference](https://stackoverflow.com/questions/80023559), including the asker's own answer naming the stale variable.
- dotnet/sdk: [`MSBuildForwardingAppWithoutLogging.cs`](https://github.com/dotnet/sdk/blob/release/10.0.3xx/src/Cli/Microsoft.DotNet.Cli.Utils/MSBuildForwardingAppWithoutLogging.cs) (release/10.0.3xx), where the CLI prefers the environment variable.
- dotnet/sdk: `Microsoft.NET.TargetFrameworkInference.targets` in [release/3.1.4xx](https://github.com/dotnet/sdk/blob/release/3.1.4xx/src/Tasks/Microsoft.NET.Build.Tasks/targets/Microsoft.NET.TargetFrameworkInference.targets) and [release/5.0.1xx](https://github.com/dotnet/sdk/blob/release/5.0.1xx/src/Tasks/Microsoft.NET.Build.Tasks/targets/Microsoft.NET.TargetFrameworkInference.targets).
- NuGet docs: [NU1202](https://learn.microsoft.com/nuget/reference/errors-and-warnings/nu1202).
- Microsoft Learn: [Target frameworks in SDK-style projects](https://learn.microsoft.com/dotnet/standard/frameworks).
