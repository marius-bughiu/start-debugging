---
title: "How to load appsettings.json and per-environment overrides in a .NET console app deployed by a pipeline"
description: "In a .NET 11 console app, anchor configuration to AppContext.BaseDirectory, ship only appsettings.json, keep server values in appsettings.Production.json, environment variables or a file outside the deploy folder, and select the environment with DOTNET_ENVIRONMENT. Verified on .NET 11.0.0 with Microsoft.Extensions.Hosting 11.0.0."
pubDate: 2026-12-20
template: how-to
tags:
  - "dotnet-11"
  - "csharp"
  - "configuration"
  - "deployment"
---

To load `appsettings.json` reliably in a .NET 11 console app, build configuration from `AppContext.BaseDirectory` (the folder the DLL is in), not from `Directory.GetCurrentDirectory()`, and copy the file to the output with `CopyToOutputDirectory`. Commit `appsettings.json` with safe defaults so the pipeline always builds, then put server-specific values in `appsettings.Production.json`, environment variables (`Db__Server`) or a JSON file outside the deploy folder, which the pipeline never ships. `Host.CreateApplicationBuilder` gives you that layering for free, but its content root is the current working directory, so set `ContentRootPath = AppContext.BaseDirectory` or it silently loads nothing when a scheduler starts the app from another folder.

Everything below was run on macOS 27.0.1 (arm64) with .NET SDK 11.0.100, runtime 11.0.0 and `Microsoft.Extensions.Hosting` 11.0.0. The same code applies to .NET 8, 9 and 10, with one exception called out in the section on app-specific settings files.

## The two problems hiding in one question

The question that keeps coming up (this [Stack Overflow thread](https://stackoverflow.com/questions/79780027) is a typical one) looks like this: a console app uses

```csharp
IConfiguration config = new ConfigurationBuilder()
    .SetBasePath(Directory.GetCurrentDirectory())
    .AddJsonFile("appsettings.json", optional: false, reloadOnChange: true)
    .Build();
```

It builds in Azure DevOps, gets copied to a server, and every deploy overwrites the server's hand-edited `appsettings.json`. Putting the file in `.gitignore` breaks the build because the file is no longer there.

There are two separate bugs in that setup:

1. **Where the file is read from.** `Directory.GetCurrentDirectory()` is whatever folder the process was started in. `dotnet run` happens to start in the project folder, so it works on the developer machine and fails (or reads the wrong file) under Task Scheduler, cron, a CI agent or a `cd`-less shell script.
2. **Which file owns which value.** If the same file holds both the defaults and the production secrets, there is no way to deploy one without the other. The configuration system was designed to be layered; the fix is to use the layers.

## Reproducing the working-directory failure

A plain `dotnet new console` project uses `Microsoft.NET.Sdk`, which does not copy JSON files to the output. After `dotnet build -c Release` with no extra csproj items, `bin/Release/net11.0/` contains no `appsettings.json` at all. `dotnet run` still works because it runs with the project folder as the current directory, and the file is sitting right there in the source tree:

```text
$ dotnet run -c Release -- cwd
cwd           = .../cfgrepro/CfgApp
BaseDirectory = .../cfgrepro/CfgApp/bin/Release/net11.0/
Db:Server     = localhost
```

Run the same DLL from any other folder, which is exactly what a scheduler does, and the `optional: false` file is looked up next to the caller:

```text
$ cd /some/other/folder && dotnet /srv/app/CfgApp.dll cwd
Unhandled exception. System.IO.FileNotFoundException: The configuration file 'appsettings.json'
was not found and is not optional. The expected physical path was '/some/other/folder/appsettings.json'.
```

The exception at least tells you the path it tried. The generic host is quieter, and that is worse. `Host.CreateApplicationBuilder(args)` registers every JSON file as `optional: true` and uses the current directory as its content root (see the [content root docs](https://learn.microsoft.com/dotnet/core/extensions/generic-host#content-root)), so started from the wrong folder it simply finds nothing:

```text
$ cd /some/other/folder && dotnet /srv/app/CfgApp.dll host
ContentRoot   = /some/other/folder
Environment   = Production
Db:Server     = <null>
Greeting      = <null>
```

No exception, no warning, every setting `null`. If your code has fallbacks like `config["Db:Server"] ?? "localhost"`, a production job quietly talks to the wrong server.

There is one special case in the host's source: on Windows, if the current directory is `C:\Windows\System32` (the default for Windows services and for Task Scheduler tasks with an empty "Start in" field), `SetDefaultContentRoot` in [`HostingHostBuilderExtensions.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/Microsoft.Extensions.Hosting/src/HostingHostBuilderExtensions.cs) skips the current directory and leaves the content root at `AppContext.BaseDirectory`. That is why some scheduled tasks work by accident and others, started from `D:\jobs`, do not. Do not rely on it.

## The fix, step by step

1. Copy `appsettings.json` to the build output, and decide explicitly which environment files are published.
2. Anchor configuration to `AppContext.BaseDirectory`.
3. Commit `appsettings.json` with non-secret defaults so the pipeline always has it.
4. Keep server values out of the artifact: `appsettings.Production.json` that exists only on the server, environment variables, or a file outside the deploy folder.
5. Select the environment with `DOTNET_ENVIRONMENT` on machines that are not production.

### Step 1: copy the right files, and only those

```xml
<!-- CfgApp.csproj, .NET 11 -->
<ItemGroup>
  <!-- defaults: always in build output and publish output -->
  <None Update="appsettings.json" CopyToOutputDirectory="PreserveNewest" />
  <!-- developer overrides: local builds only, never published -->
  <None Update="appsettings.Development.json" CopyToOutputDirectory="PreserveNewest" CopyToPublishDirectory="Never" />
  <!-- server overrides: never leave the repo, if they are in the repo at all -->
  <None Update="appsettings.Production.json" CopyToOutputDirectory="Never" CopyToPublishDirectory="Never" />
</ItemGroup>
```

With that csproj, `dotnet publish -c Release -o out` produced exactly one settings file, and the build output had the two that make sense locally:

```text
--- publish output:
appsettings.json
--- build output:
appsettings.Development.json
appsettings.json
```

Two things worth knowing. Setting only `CopyToOutputDirectory` is enough for the file to be published too: `CopyToPublishDirectory` defaults to the same behavior, so you only need it to opt out. And "Copy if newer" in Visual Studio's property grid is the same as `PreserveNewest`. The Build Action in the original question ("Content") is not what makes the copy happen; the copy metadata is. In this test the items were `None`, which is what a console project uses by default.

### Step 2: anchor to the application folder

If you use the generic host (recommended, because it wires up the layers for you), pass the content root explicitly:

```csharp
// .NET 11.0.0, C# 14, Microsoft.Extensions.Hosting 11.0.0
using Microsoft.Extensions.Hosting;

HostApplicationBuilder builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
});

string? server = builder.Configuration["Db:Server"];
```

Run from an unrelated folder, the published app now finds its files and the server-side override wins:

```text
$ cd /some/other/folder && dotnet /srv/app/CfgApp.dll hostbase
ContentRoot   = /srv/app/
Environment   = Production
Db:Server     = prod-sql-01
Greeting      = from appsettings.json
```

If you prefer a bare `ConfigurationBuilder` (smaller dependency graph, no DI), reproduce the same layering yourself. This is the order the host uses, minus user secrets:

```csharp
// .NET 11.0.0, C# 14, Microsoft.Extensions.Configuration.Json /
// .EnvironmentVariables / .CommandLine 11.0.0
using Microsoft.Extensions.Configuration;

string env = Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT") ?? "Production";

IConfiguration config = new ConfigurationBuilder()
    .SetBasePath(AppContext.BaseDirectory)
    .AddJsonFile("appsettings.json", optional: false, reloadOnChange: false)
    .AddJsonFile($"appsettings.{env}.json", optional: true, reloadOnChange: false)
    .AddEnvironmentVariables()
    .AddCommandLine(args)
    .Build();
```

Later sources override earlier ones key by key. Keep `appsettings.json` as `optional: false` here: a missing defaults file is a broken deployment and should crash at startup, not at the first query.

### Step 3 and 4: defaults in the repo, server values outside the artifact

Commit `appsettings.json` with values that are safe everywhere: log levels, timeouts, feature flags, a `localhost` connection string. That ends the `.gitignore` versus "the build fails" dilemma, because the file the build needs is no longer the file that holds secrets.

For the server's own values you have three options, all verified with the published app above:

**A file that only exists on the server.** Create `appsettings.Production.json` on the server next to the DLL. Since the csproj above never publishes that name, a deploy that copies `out/` over the folder leaves it alone. The catch: a deploy step configured to clean the target folder first (a "clean target folder" option, `rsync --delete`, deleting and recreating the directory) removes it. If your pipeline does that, use one of the next two options.

**Environment variables.** The double underscore maps to the `:` separator, and environment variables sit above both JSON files:

```text
$ Db__Server=from-env dotnet /srv/app/CfgApp.dll hostbase
Db:Server     = from-env
```

Command-line arguments are above environment variables, which is handy for a one-off run:

```text
$ dotnet /srv/app/CfgApp.dll hostbase --Db:Server=from-cli
Db:Server     = from-cli
```

**A file outside the deploy folder.** This survives any deployment strategy, including clean deploys and blue/green folder swaps. Add it after the host defaults, then re-add environment variables and the command line so they still win:

```csharp
// .NET 11.0.0, C# 14, Microsoft.Extensions.Hosting 11.0.0
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;

HostApplicationBuilder builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
});

// Server-owned overrides live outside the deploy folder, so a redeploy cannot touch them.
string? configDir = Environment.GetEnvironmentVariable("CFGAPP_CONFIG_DIR");
if (configDir is not null)
{
    builder.Configuration.AddJsonFile(Path.Combine(configDir, "appsettings.json"), optional: false, reloadOnChange: false);
    builder.Configuration.AddEnvironmentVariables(); // keep env vars above the server file
    builder.Configuration.AddCommandLine(args);      // and the command line above everything
}

Console.WriteLine($"Db:Server = {builder.Configuration["Db:Server"] ?? "<null>"}");
```

`AddJsonFile` accepts an absolute path; it builds a file provider for that directory itself, so the content root does not matter for this source. Run from `/` with the external file containing `prod-sql-01`:

```text
$ dotnet ExtDir.dll                                          -> Db:Server = localhost
$ CFGAPP_CONFIG_DIR=/etc/cfgapp dotnet ExtDir.dll            -> Db:Server = prod-sql-01
$ CFGAPP_CONFIG_DIR=/etc/cfgapp Db__Server=from-env dotnet ExtDir.dll -> Db:Server = from-env
$ CFGAPP_CONFIG_DIR=/etc/cfgapp dotnet ExtDir.dll --Db:Server=cli     -> Db:Server = cli
```

Re-adding providers is legal: the last source registered for a key wins, so the duplicate environment-variable provider simply moves that layer back to the top.

### Step 5: set the environment where it is not production

Both the host and the manual builder above default to `Production` when no variable is set, which is the right default for a server. On developer machines and test servers set `DOTNET_ENVIRONMENT=Development` (or `Staging`). Console apps read `DOTNET_ENVIRONMENT`; `ASPNETCORE_ENVIRONMENT` is only consulted by the ASP.NET Core web host. For local debugging, put it in `Properties/launchSettings.json`, keeping in mind that [launch profile variables only apply to `Project` profiles](/2026/09/fix-launchsettings-environment-variables-ignored-for-executable-profile/).

One gotcha from the repro: with `DOTNET_ENVIRONMENT=Development` on the server, the published app read `Db:Server = localhost`, because `appsettings.Development.json` was deliberately not published and the defaults file filled the gap. The environment name selects a file name; it does not guarantee the file is there. Log `builder.Environment.EnvironmentName` and `ContentRootPath` at startup so a misconfigured box is obvious from the first log line.

## `.settings.json` files the host also loads since .NET 10

In this test the host registered four JSON sources, not two:

```text
appsettings.json optional=True reloadOnChange=True
appsettings.Production.json optional=True reloadOnChange=True
HostReload.settings.json optional=True reloadOnChange=True
HostReload.settings.Production.json optional=True reloadOnChange=True
```

`[ApplicationName].settings.json` and `[ApplicationName].settings.[Environment].json` were added to the host defaults in [dotnet/runtime#116987](https://github.com/dotnet/runtime/pull/116987) and ship in .NET 10 and 11. They are loaded after the `appsettings` pair, so they override it. That is useful when several small console tools share one folder on a server: each gets its own `MyTool.settings.json` instead of fighting over a single `appsettings.json`. On .NET 8 and 9 these files are ignored unless you add them yourself.

## Should a console app use `reloadOnChange: true`?

For a job that runs for a few seconds, no. Every source with `reloadOnChange: true` creates a file watcher. In a tiny benchmark (same machine, five alternating runs each, `Stopwatch` around `Build()` plus one read), building with one watched JSON file took 9.7 to 10.9 ms and raised the process thread count from 7 to 9, against 5.9 to 6.7 ms and no new threads without it. A few milliseconds is not going to matter for most jobs, but you pay it for a feature a short-lived process never uses, and on network shares or some container file systems file watching is unreliable or noisy.

The host turns reloading on by default. It reads the host key `hostBuilder:reloadConfigOnChange`, so you can switch it off without touching code:

```text
$ DOTNET_hostBuilder__reloadConfigOnChange=false dotnet HostReload.dll
appsettings.json optional=True reloadOnChange=False
appsettings.Production.json optional=True reloadOnChange=False
...
```

or in code, by seeding the builder's configuration:

```csharp
// .NET 11.0.0, Microsoft.Extensions.Hosting 11.0.0
var settings = new HostApplicationBuilderSettings
{
    Args = args,
    ContentRootPath = AppContext.BaseDirectory,
    Configuration = new ConfigurationManager(),
};
settings.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
{
    ["hostBuilder:reloadConfigOnChange"] = "false",
});
HostApplicationBuilder builder = Host.CreateApplicationBuilder(settings);
```

Long-running workers are different: if you actually consume changes through `IOptionsMonitor<T>`, leave it on. The [IOptions vs IOptionsSnapshot vs IOptionsMonitor comparison](/2026/08/ioptions-vs-ioptionssnapshot-vs-ioptionsmonitor-in-dotnet-11/) covers which interface sees a reload.

## Edge cases that still bite

- **Single-file publish.** With `PublishSingleFile=true`, `AppContext.BaseDirectory` is the folder of the executable. In a framework-dependent `osx-arm64` single-file publish of the same project, `appsettings.json` was written next to the executable rather than bundled, and the `hostbase` variant read it from there when started from `/`. Do not use `Assembly.GetExecutingAssembly().Location` to find the folder: it returns an empty string in a single-file app.
- **The file is in the wrong project.** Configuration is read relative to the app that runs, not the class library that reads `IConfiguration`. A connection string in the library's `appsettings.json` is never seen; [the DefaultConnection error post](/2026/05/fix-no-connection-string-named-defaultconnection/) walks through that variant.
- **Case-sensitive file systems.** On Linux, `appsettings.production.json` is not `appsettings.Production.json`. The environment name is used verbatim in the file name, so match the casing of `DOTNET_ENVIRONMENT`.
- **Secrets in plain JSON on the server.** A server-local file is better than a committed one, but it is still plaintext. For real secrets prefer environment variables injected by the deployment system or a vault provider, and remember that values can [reference each other](/2026/11/how-to-reference-other-configuration-values-in-appsettings-json-in-dotnet/) only if you add that yourself.

The short version for a pipeline-deployed console app: ship defaults, never ship the server's values, and never let the current directory decide where configuration comes from.

## Sources

- [Configuration in .NET](https://learn.microsoft.com/dotnet/core/extensions/configuration) and [configuration providers](https://learn.microsoft.com/dotnet/core/extensions/configuration-providers), Microsoft Learn
- [.NET Generic Host: default builder settings and content root](https://learn.microsoft.com/dotnet/core/extensions/generic-host), Microsoft Learn
- [`HostApplicationBuilderSettings`](https://learn.microsoft.com/dotnet/api/microsoft.extensions.hosting.hostapplicationbuildersettings), API reference
- [`HostingHostBuilderExtensions.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/Microsoft.Extensions.Hosting/src/HostingHostBuilderExtensions.cs), dotnet/runtime source for `SetDefaultContentRoot` and the default JSON sources
- [dotnet/runtime#116987: application-specific settings files in host defaults](https://github.com/dotnet/runtime/pull/116987)
- [Correct way to handle appsettings.json on console app](https://stackoverflow.com/questions/79780027), Stack Overflow
