---
title: "Fix: ConfigurationManager.ConnectionStrings is null in ASP.NET Core even though appsettings.json has the connection string"
description: "System.Configuration.ConfigurationManager never reads appsettings.json. It reads <App>.dll.config. Use IConfiguration.GetConnectionString, or bridge legacy code with APP_CONFIG_FILE."
pubDate: 2026-12-07
tags:
  - "dotnet"
  - "dotnet-10"
  - "aspnetcore"
  - "blazor"
  - "configuration"
  - "csharp"
---

`System.Configuration.ConfigurationManager.ConnectionStrings["Default"]` returns null in an ASP.NET Core or Blazor app on .NET 10 because that API does not know `appsettings.json` exists. It reads exactly one XML file, `<YourApp>.dll.config` next to the entry assembly, plus a built-in machine config. The fix is to read the value through `IConfiguration` (`builder.Configuration.GetConnectionString("Default")` or an injected `IConfiguration`). If a legacy library still calls `ConfigurationManager` and you cannot change it yet, generate an XML file from `IConfiguration` at startup and point `AppContext.SetData("APP_CONFIG_FILE", path)` at it before anything touches `ConfigurationManager`.

Everything below was run on macOS (arm64) with .NET SDK 10.0.302 (runtime 10.0.10) and the `System.Configuration.ConfigurationManager` 10.0.13 NuGet package, and the baseline repro was repeated on the .NET 11.0.0 runtime (SDK 11.0.100) with the same result.

## Two configuration systems that share a class name

ASP.NET Core has two unrelated things called "configuration manager":

- `Microsoft.Extensions.Configuration.ConfigurationManager` is what `WebApplication.CreateBuilder` gives you as `builder.Configuration`. It is the modern `IConfiguration` stack: `appsettings.json`, `appsettings.{Environment}.json`, user secrets, environment variables, command-line arguments, Key Vault, and so on.
- `System.Configuration.ConfigurationManager` is the .NET Framework API, shipped for .NET (Core) as a [compatibility NuGet package](https://www.nuget.org/packages/System.Configuration.ConfigurationManager). It reads `app.config`/`web.config`-style XML and nothing else.

Neither one forwards to the other. When the [Blazor configuration docs](https://learn.microsoft.com/en-us/aspnet/core/blazor/fundamentals/configuration) say "configuration", they mean the first one. When older code (or code copied from a .NET Framework project) says `ConfigurationManager.ConnectionStrings`, it means the second one. That mismatch is exactly the situation in the [Stack Overflow question](https://stackoverflow.com/questions/80007475) that prompted this post: the connection string works from `app.config` but is "null" from `appsettings.json`.

## Minimal repro on .NET 10

Start from `dotnet new web -f net10.0`, add the package, and put a connection string where every ASP.NET Core tutorial tells you to:

```json
// appsettings.json, ASP.NET Core 10
{
  "ConnectionStrings": {
    "Default": "Server=localhost;Database=Shop;Trusted_Connection=True;"
  },
  "AppSettings": {
    "FeatureFlag": "on"
  },
  "AllowedHosts": "*"
}
```

```bash
dotnet add package System.Configuration.ConfigurationManager --version 10.0.13
```

The first thing you hit is not null, it is a compile error. The web SDK's implicit usings import `Microsoft.Extensions.Configuration`, so the moment you add `using System.Configuration;` the short name is ambiguous:

```text
Program.cs(9,10): error CS0104: 'ConfigurationManager' is an ambiguous reference between
'Microsoft.Extensions.Configuration.ConfigurationManager' and 'System.Configuration.ConfigurationManager'
```

Alias it and print what each system sees:

```csharp
// .NET 10, System.Configuration.ConfigurationManager 10.0.13
using System.Configuration;
using ConfigurationManager = System.Configuration.ConfigurationManager;

var builder = WebApplication.CreateBuilder(args);

Console.WriteLine($"IConfiguration: {builder.Configuration.GetConnectionString("Default")}");

var cs = ConfigurationManager.ConnectionStrings["Default"];
Console.WriteLine($"ConfigurationManager[\"Default\"] is null: {cs is null}");
Console.WriteLine($"ConnectionStrings.Count: {ConfigurationManager.ConnectionStrings.Count}");
foreach (ConnectionStringSettings s in ConfigurationManager.ConnectionStrings)
    Console.WriteLine($"  name={s.Name} provider={s.ProviderName} cs={s.ConnectionString}");
Console.WriteLine($"AppSettings[\"FeatureFlag\"]: {ConfigurationManager.AppSettings["FeatureFlag"] ?? "(null)"}");

var exe = ConfigurationManager.OpenExeConfiguration(ConfigurationUserLevel.None);
Console.WriteLine($"Config file it reads: {exe.FilePath} (exists: {File.Exists(exe.FilePath)})");
```

Output from `dotnet bin/Debug/net10.0/WebApp.dll`:

```text
IConfiguration: Server=localhost;Database=Shop;Trusted_Connection=True;
ConfigurationManager["Default"] is null: True
ConnectionStrings.Count: 1
  name=LocalSqlServer provider=System.Data.SqlClient cs=data source=.\SQLEXPRESS;Integrated Security=SSPI;AttachDBFilename=|DataDirectory|aspnetdb.mdf;User Instance=true
AppSettings["FeatureFlag"]: (null)
Config file it reads: .../bin/Debug/net10.0/WebApp.dll.config (exists: False)
```

Three things are worth reading closely in that output:

1. `IConfiguration` has the value. Your `appsettings.json` is fine and is copied to the output.
2. `System.Configuration` looked for `WebApp.dll.config`, which does not exist, so it found no `Default` entry.
3. The collection is not empty. It contains `LocalSqlServer`, an SQL Express connection string you never wrote. Code that does `ConfigurationManager.ConnectionStrings[0]` therefore does not fail fast: it silently gets a connection string pointing at `.\SQLEXPRESS`.

## Where System.Configuration actually looks

The path logic lives in [`ClientConfigPaths.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Configuration.ConfigurationManager/src/System/Configuration/ClientConfigPaths.cs) in dotnet/runtime. In short:

- It takes `Assembly.GetEntryAssembly()`, combines its module name with `AppDomain.CurrentDomain.BaseDirectory`, and appends `.config`. For a web app called `WebApp` that is `bin/.../WebApp.dll.config`.
- If `AppDomain.CurrentDomain.GetData("APP_CONFIG_FILE")` returns a non-empty string, that path wins instead.
- The machine level comes from [`ImplicitMachineConfigHost`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Configuration.ConfigurationManager/src/System/Configuration/ImplicitMachineConfigHost.cs), which supplies a hard-coded `machine.config` when none exists on disk. That embedded XML is where `LocalSqlServer` comes from.

JSON never enters the picture. There is no switch, package, or setting that makes `System.Configuration` parse `appsettings.json`.

## The fix: read connection strings through IConfiguration

If the code that reads the connection string is yours, stop using `System.Configuration` and read it from `IConfiguration`. `GetConnectionString("Default")` is shorthand for `configuration["ConnectionStrings:Default"]`, as documented in the [ASP.NET Core configuration docs](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/configuration/).

In `Program.cs`:

```csharp
// .NET 10, ASP.NET Core 10
var builder = WebApplication.CreateBuilder(args);

var connectionString = builder.Configuration.GetConnectionString("Default")
    ?? throw new InvalidOperationException("Connection string 'Default' not found.");

builder.Services.AddSingleton(new ShopRepository(connectionString));
```

In a Blazor component (Blazor Server, or the server project of a Blazor Web App):

```razor
@* .NET 10, Blazor Web App, server-side component *@
@inject IConfiguration Configuration

<p>Connection string configured: @hasConnectionString</p>

@code {
    private bool hasConnectionString;

    protected override void OnInitialized()
    {
        hasConnectionString = !string.IsNullOrEmpty(Configuration.GetConnectionString("Default"));
    }
}
```

In a service, inject `IConfiguration` or, better, bind a typed options class so the dependency is explicit and can be validated at startup:

```csharp
// .NET 10, Microsoft.Extensions.Options
public sealed class ShopDbOptions
{
    public string ConnectionString { get; set; } = "";
}

builder.Services.AddOptions<ShopDbOptions>()
    .Configure<IConfiguration>((o, config) =>
        o.ConnectionString = config.GetConnectionString("Default") ?? "")
    .Validate(o => !string.IsNullOrWhiteSpace(o.ConnectionString), "ConnectionStrings:Default is missing")
    .ValidateOnStart();
```

`ValidateOnStart()` turns a missing connection string into a startup failure instead of a null at the first query. The full pattern is in the post on [validating options at startup with `IValidateOptions`](/2026/08/how-to-validate-options-at-startup-with-ivalidateoptions-in-dotnet-11/), and if you need the value to change at runtime, [IOptions vs IOptionsSnapshot vs IOptionsMonitor](/2026/08/ioptions-vs-ioptionssnapshot-vs-ioptionsmonitor-in-dotnet-11/) explains which interface sees reloads.

You also get everything the JSON-based stack layers on top: `appsettings.Production.json`, user secrets in development, and environment-variable overrides such as `ConnectionStrings__Default=...` in containers. None of those reach `System.Configuration`.

## Bridging a legacy library you cannot change yet

The realistic hard case is a class library from the .NET Framework era, maybe a NuGet package from another team, that does this internally:

```csharp
// .NET 10, legacy class library (no implicit Microsoft.Extensions usings)
using System.Configuration;

public static class LegacyDb
{
    public static string GetConnectionString(string name) =>
        ConfigurationManager.ConnectionStrings[name]?.ConnectionString
        ?? throw new ConfigurationErrorsException($"Connection string '{name}' not found.");
}
```

You have three options, in order of preference.

### Option 1: change the library's contract

Give the library a constructor parameter, an options object, or at minimum a static `Func<string, string?>` hook that the host sets at startup. This is the only option that removes the dependency instead of feeding it. If you own the code, do this and skip the rest.

### Option 2: generate a config file from IConfiguration and redirect APP_CONFIG_FILE

Because `ClientConfigPaths` honours `APP_CONFIG_FILE`, you can write the values `IConfiguration` already resolved (including environment-specific files, user secrets and environment variables) into an XML file and point `System.Configuration` at it:

```csharp
// .NET 10, System.Configuration.ConfigurationManager 10.0.13
using System.Xml.Linq;

public static class SystemConfigurationBridge
{
    // Call before ANY code touches System.Configuration.ConfigurationManager.
    public static string ExposeToSystemConfiguration(this IConfiguration configuration)
    {
        var connectionStrings = configuration.GetSection("ConnectionStrings").GetChildren()
            .Select(c => new XElement("add",
                new XAttribute("name", c.Key),
                new XAttribute("connectionString", c.Value ?? "")));

        var appSettings = configuration.GetSection("AppSettings").GetChildren()
            .Select(c => new XElement("add",
                new XAttribute("key", c.Key),
                new XAttribute("value", c.Value ?? "")));

        var document = new XDocument(new XElement("configuration",
            new XElement("connectionStrings", connectionStrings),
            new XElement("appSettings", appSettings)));

        var directory = Directory.CreateTempSubdirectory("sysconfig-");
        var path = Path.Combine(directory.FullName, "app.config");
        document.Save(path);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);

        AppContext.SetData("APP_CONFIG_FILE", path);
        return path;
    }
}
```

```csharp
// .NET 10, ASP.NET Core 10
var builder = WebApplication.CreateBuilder(args);

var configPath = builder.Configuration.ExposeToSystemConfiguration();
_ = LegacyDb.GetConnectionString("Default"); // forces System.Configuration to load the file
File.Delete(configPath);                      // do not leave secrets on disk

var app = builder.Build();
```

With that in place, the run printed the `appsettings.json` value from `LegacyDb.GetConnectionString("Default")`. Running the same binary with `ConnectionStrings__Default="Server=prod;Database=Shop"` printed `Server=prod;Database=Shop`, so environment overrides flow through. In this test, `ConfigurationManager.AppSettings["FeatureFlag"]` still returned `on` after the file was deleted, because the first access parses and caches the whole file. Deleting it is a choice that trades away re-reading; if the library calls `ConfigurationManager.RefreshSection`, keep the file around (with owner-only permissions) for the process lifetime instead.

The ordering rule is strict. If anything reads `System.Configuration.ConfigurationManager` before `APP_CONFIG_FILE` is set, the static configuration system is already initialized against `WebApp.dll.config` and stays there. In the repro, touching `ConfigurationManager.ConnectionStrings.Count` first and then setting `APP_CONFIG_FILE` left `ConnectionStrings["Default"]` null, even after calling `ConfigurationManager.RefreshSection("connectionStrings")`, while `OpenExeConfiguration(...).FilePath` already reported the new path. That mismatch is confusing to debug, so set the data as the very first thing in `Program.cs`, after `CreateBuilder` and before any service or static constructor runs legacy code.

### Option 3: ship an App.config alongside appsettings.json

Adding an `App.config` to the web project works: the SDK copies it to the output as `WebApp.dll.config`, and the repro then found `Default` (count 2, including `LocalSqlServer`).

```xml
<!-- App.config, .NET 10 web project -->
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <connectionStrings>
    <add name="Default" connectionString="Server=localhost;Database=Shop;Trusted_Connection=True;" />
  </connectionStrings>
</configuration>
```

The cost is that you now have two sources of truth. `App.config` has no environment overlays, no user secrets and no environment variable overrides, so production values end up in a file in the repo or in a deployment step that rewrites XML. `dotnet publish` also copied the raw `App.config` into the publish folder next to `WebApp.dll.config` in this test, so a secret in it ships twice. Use this only as a short-lived step during a migration.

## Gotchas that look like the same bug

**web.config is not app.config here.** The `web.config` that `dotnet publish` generates for IIS configures the ASP.NET Core Module, not your app's settings. A `<connectionStrings>` element added to it is ignored: with `Default` defined only in `web.config` next to the published DLL, `ConfigurationManager.ConnectionStrings["Default"]` was still null. Only `WebApp.dll.config` counts.

**Unit tests read testhost.dll.config.** Under `dotnet test` (xUnit 2.9.3, Microsoft.NET.Test.Sdk 17.14.1), the entry assembly is `testhost`, so `System.Configuration` looked for `bin/Debug/net10.0/testhost.dll.config`. The test project's `App.config` was copied as `Tests.dll.config`, which is never read, and the assertion failed. Either feed the code under test a connection string directly, or set `APP_CONFIG_FILE` in a module initializer for the test assembly.

**Single-file publish changes the base path.** `ClientConfigPaths` falls back to the process's main module when the entry assembly has no location, which is the single-file case. The config file name is then derived from the executable, not the DLL. If a legacy component works under `dotnet run` and breaks in a single-file container image, check `OpenExeConfiguration(ConfigurationUserLevel.None).FilePath` from inside the published app.

**Blazor WebAssembly is a different problem.** Code running in the browser has no `System.Configuration` file to read and should not hold a database connection string at all. Its `wwwroot/appsettings.json` is downloadable by every user. Put data access behind an API.

**The value is null through IConfiguration too.** That is a different bug: wrong key, file not copied to output, or the wrong environment. It is covered step by step in [fixing "No connection string named 'DefaultConnection' could be found"](/2026/05/fix-no-connection-string-named-defaultconnection/).

## Related

- [Migrating from .NET Framework 4.8 to .NET 11](/2026/05/migrate-from-dotnet-framework-4-8-to-dotnet-11-in-2026/) covers when keeping `System.Configuration.ConfigurationManager` as a compatibility shim is reasonable.
- [Referencing other configuration values inside appsettings.json](/2026/11/how-to-reference-other-configuration-values-in-appsettings-json-in-dotnet/) shows how to compose connection strings in the `IConfiguration` world instead of templating XML.
- [Validating options at startup](/2026/08/how-to-validate-options-at-startup-with-ivalidateoptions-in-dotnet-11/) makes a missing connection string fail the boot, not the first request.

## Sources

- [`ClientConfigPaths.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Configuration.ConfigurationManager/src/System/Configuration/ClientConfigPaths.cs) and [`ImplicitMachineConfigHost.cs`](https://github.com/dotnet/runtime/blob/main/src/libraries/System.Configuration.ConfigurationManager/src/System/Configuration/ImplicitMachineConfigHost.cs) in dotnet/runtime.
- [Configuration in ASP.NET Core](https://learn.microsoft.com/en-us/aspnet/core/fundamentals/configuration/) on Microsoft Learn.
- [ASP.NET Core Blazor configuration](https://learn.microsoft.com/en-us/aspnet/core/blazor/fundamentals/configuration) on Microsoft Learn.
- [System.Configuration.ConfigurationManager](https://www.nuget.org/packages/System.Configuration.ConfigurationManager) on NuGet.
- [Stack Overflow 80007475: Blazor not reading connection strings from appsettings.json but reads from app.config](https://stackoverflow.com/questions/80007475).
