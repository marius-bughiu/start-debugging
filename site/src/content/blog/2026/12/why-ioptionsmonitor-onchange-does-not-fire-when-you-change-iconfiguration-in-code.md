---
title: "Why IOptionsMonitor.OnChange does not fire when you change IConfiguration in code"
description: "Setting config[\"Key\"] = value writes into every provider but raises no change token, so IOptionsMonitor keeps its cached value and OnChange never runs. Measured fixes for .NET 10 and 11: Reload(), a reloadable provider, IOptionsMonitorCache, or a new source."
pubDate: 2026-12-12
tags:
  - "dotnet"
  - "dotnet-11"
  - "configuration"
  - "options-pattern"
  - "csharp"
---

Writing a value through the `IConfiguration` indexer (`configuration["Value:MyId"] = "B"`) changes the data, but it does not raise the configuration's reload token, and that token is the only thing `IOptionsMonitor<T>` listens to. So `OnChange` never runs and `CurrentValue` keeps returning the instance it cached before your write, even though `configuration["Value:MyId"]` already reads back `"B"`. To make the monitor notice, raise the token yourself: cast to `IConfigurationRoot` and call `Reload()`, or put the runtime-editable values in a small custom provider whose `Set` calls `OnReload()`. If you only need `CurrentValue` to refresh and do not care about callbacks, `IOptionsMonitorCache<T>.TryRemove` is enough.

Everything below was measured on .NET 10.0.10 with `Microsoft.Extensions.Hosting` 10.0.16 and on .NET 11.0.0 with `Microsoft.Extensions.Hosting` 11.0.1 (SDK 11.0.100), on macOS 27.0.1, Apple M4. Both versions behaved the same in every case except one timing detail noted at the end. The question came from [Stack Overflow](https://stackoverflow.com/questions/79923779), where the accepted answer builds a whole custom provider; that works, but it is not the only option, and some of the cheaper options have traps.

## The repro: the value changes, the monitor does not

This is the shape of the original question, trimmed to what matters:

```csharp
// .NET 11, Microsoft.Extensions.Hosting 11.0.1 (identical on .NET 10)
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

var builder = Host.CreateApplicationBuilder(args);
builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
{
    ["Value:MyId"] = "A"
});
builder.Services.Configure<MyOptions>(builder.Configuration.GetSection("Value"));
using var host = builder.Build();

var config = host.Services.GetRequiredService<IConfiguration>();
var monitor = host.Services.GetRequiredService<IOptionsMonitor<MyOptions>>();
Console.WriteLine(monitor.CurrentValue.MyId);            // A

monitor.OnChange(o => Console.WriteLine($"changed: {o.MyId}"));

config["Value:MyId"] = "B";

Console.WriteLine(config["Value:MyId"]);                 // B
Console.WriteLine(monitor.CurrentValue.MyId);            // still A, and no "changed:" line

class MyOptions { public string? MyId { get; set; } }
```

The configuration now says `B`, the options object still says `A`, and the callback never ran. Nothing is broken; the two layers are just not connected by the write you made.

## Why the write is invisible to IOptionsMonitor

`IOptionsMonitor<T>` does not watch configuration values. It watches change tokens. When you call `Configure<MyOptions>(section)`, the options extensions register a `ConfigurationChangeTokenSource<MyOptions>` whose `GetChangeToken()` returns `section.GetReloadToken()`, and a section's reload token is the root's reload token. `OptionsMonitor<T>` subscribes to that token, and when it fires, `InvokeChanged` calls `_cache.TryRemove(name)` and then runs your `OnChange` listeners with a freshly built instance. Until the token fires, `CurrentValue` is served from `IOptionsMonitorCache<T>`, which is why it keeps returning `A`.

Now look at what the indexer setter does. In `Microsoft.Extensions.Configuration` 11.0.1, both `ConfigurationRoot` and `ConfigurationManager` (the type behind `builder.Configuration` in `Host.CreateApplicationBuilder` and `WebApplication.CreateBuilder`) forward the setter to one helper:

```csharp
// dotnet/runtime v11.0.1, ConfigurationRoot.SetConfiguration (abridged)
internal static void SetConfiguration(IList<IConfigurationProvider> providers, string key, string? value)
{
    if (providers.Count == 0)
        throw new InvalidOperationException(SR.Error_NoSources);

    foreach (IConfigurationProvider provider in providers)
        provider.Set(key, value);
}
```

And the base `ConfigurationProvider.Set` is a dictionary write: `Data[key] = value`. No token is touched anywhere on that path. The root raises its token only in three situations: when a provider's own reload token fires, when you call `Reload()`, and (on `ConfigurationManager` only) when a source is added or the source list changes.

The Microsoft Learn options page says change notifications "are only supported for file-system based configuration providers". That is true for notifications that happen on their own, because only the file providers have something (a file watcher) that calls `OnReload()`. It does not mean the in-memory provider cannot participate; it means nobody raises the token for it unless you do.

## Eight ways to change a value, measured

To see what each option actually does, I ran the same host setup (fresh content root, `appsettings.json`, then an in-memory source with `Value:MyId = A`) through eight different changes, subscribed to `OnChange` before each one, and printed what `IConfiguration`, `CurrentValue`, and the callback saw afterwards. The rows were identical on .NET 10.0.10 and 11.0.0 except where noted.

| # | Change | `IConfiguration` | `CurrentValue` | `OnChange` calls |
|---|---|---|---|---|
| 1 | `config["Value:MyId"] = "B"` | B | A | 0 |
| 2 | indexer set, then `((IConfigurationRoot)config).Reload()` | B | B | 5 |
| 3 | `Reload()` with nothing changed | A | A | 5 |
| 4 | indexer set, then `IOptionsMonitorCache<T>.TryRemove(Options.DefaultName)` | B | B | 0 |
| 5 | add a new `AddInMemoryCollection` source at runtime | B | B | 1 |
| 6 | custom provider whose `Set` calls `OnReload()` | B | B | 1 |
| 7 | key lives only in `appsettings.json`: indexer set, then `Reload()` | A | A | 5 |
| 8 | key lives only in `appsettings.json`: rewrite the file | B | B | 2 on .NET 10, 1 on .NET 11 |

Rows 2, 3 and 7 are the surprises, so they get their own sections.

## Fix 1: call Reload(), and know what it costs

The smallest fix is one line after the write:

```csharp
// .NET 11, Microsoft.Extensions.Configuration 11.0.1
config["Value:MyId"] = "B";
((IConfigurationRoot)config).Reload();
```

The cast is required. On `ConfigurationManager`, `Reload()` is an explicit interface implementation of `IConfigurationRoot`, so it does not show up on the `IConfiguration` you get from DI. The cast is safe for the configuration registered by the generic host and by `WebApplicationBuilder`, both of which are a `ConfigurationManager`.

`Reload()` does two things: it calls `Load()` on every provider, then raises the root token. That has two consequences you can see in the table.

**It fires `OnChange` several times per call.** Row 2 shows five callbacks for one `Reload()`. The reason is that `FileConfigurationProvider.Load()` ends by calling `OnReload()` on its own token, and the root re-raises every provider token. A default `Host.CreateApplicationBuilder` host on .NET 10 and 11 registers four JSON providers: `appsettings.json`, `appsettings.{Environment}.json`, and the newer `{ApplicationName}.settings.json` and `{ApplicationName}.settings.{Environment}.json` that `HostingHostBuilderExtensions` added in .NET 10. All four are optional, so they fire even when the files do not exist. Four provider reloads plus the final root raise is five. Row 3 shows that this happens even when nothing changed at all, so do not treat an `OnChange` call as proof that a value is different.

**It throws away writes to file-backed keys.** The indexer writes the new value into every provider, including the JSON ones. `Reload()` then makes each JSON provider re-read its file, which replaces that provider's `Data` and discards your write. If a provider later in the chain (such as your in-memory source) also holds the key, it still has the new value and wins, which is why row 2 works. If the key only exists in `appsettings.json` (row 7), the reload restores the file's value and your write is gone. The callback still fires five times, each time with the old value.

So `Reload()` is fine for an app that seeds runtime-editable keys into an in-memory source and changes them rarely. It is the wrong tool if the key comes from a file, or if your `OnChange` handler does expensive work.

## Fix 2: a provider that raises its own token

If values change at runtime as a feature (an admin endpoint, a feature-flag poller, a test that flips settings), give those keys their own provider that knows how to announce a change. The base class already has the plumbing: `ConfigurationProvider.OnReload()` is `protected` and swaps and fires the provider's token, and every root subscribes to it when the provider is added.

```csharp
// .NET 11, Microsoft.Extensions.Configuration 11.0.1 (same API on .NET 10)
using Microsoft.Extensions.Configuration;

public sealed class RuntimeSettingsSource : IConfigurationSource
{
    private readonly RuntimeSettingsProvider _provider;

    public RuntimeSettingsSource(RuntimeSettingsProvider provider) => _provider = provider;

    // Return the same instance every time: ConfigurationManager rebuilds
    // providers when the source list changes, and a new instance would
    // lose the values written so far.
    public IConfigurationProvider Build(IConfigurationBuilder builder) => _provider;
}

public sealed class RuntimeSettingsProvider : ConfigurationProvider
{
    public RuntimeSettingsProvider(IEnumerable<KeyValuePair<string, string?>>? initial = null)
    {
        if (initial is null) return;
        foreach (var (key, value) in initial) Data[key] = value;
    }

    public override void Set(string key, string? value)
    {
        base.Set(key, value);
        OnReload();
    }

    // Change several keys and notify once.
    public void SetMany(IEnumerable<KeyValuePair<string, string?>> values)
    {
        foreach (var (key, value) in values) Data[key] = value;
        OnReload();
    }
}
```

Register it last so it overrides files and environment variables, and put the provider in DI so the code that changes settings can reach it directly:

```csharp
// .NET 11
var runtimeSettings = new RuntimeSettingsProvider(new Dictionary<string, string?>
{
    ["Value:MyId"] = "A"
});
((IConfigurationBuilder)builder.Configuration).Add(new RuntimeSettingsSource(runtimeSettings));
builder.Services.AddSingleton(runtimeSettings);
builder.Services.Configure<MyOptions>(builder.Configuration.GetSection("Value"));

// later, anywhere:
runtimeSettings.Set("Value:MyId", "B");   // OnChange fires once, CurrentValue is B
```

Row 6 is this provider: one callback, correct value, no file providers reloaded. There is a catch if you keep using the global indexer instead: `config["Value:MyId"] = "B"` calls `Set` on *every* provider, so with this provider in the chain the indexer write also fires the token once (measured: one callback, value `B`, on both versions). That is convenient, but it still writes the value into the JSON providers' in-memory dictionaries, where it sits until the next file change replaces it. Calling the provider directly keeps the write in the one place it belongs.

`OnReload()` is called synchronously on the thread that called `Set`, and so are your `OnChange` listeners, through `OptionsMonitor<T>.InvokeChanged`. Keep handlers short or hand the work off.

## Fix 3: only refresh CurrentValue

If no code depends on `OnChange` and you only need the next `CurrentValue` read to reflect the new configuration, evict the cached instance:

```csharp
// .NET 11, Microsoft.Extensions.Options 11.0.1
config["Value:MyId"] = "B";
host.Services.GetRequiredService<IOptionsMonitorCache<MyOptions>>()
    .TryRemove(Options.DefaultName);

Console.WriteLine(monitor.CurrentValue.MyId);   // B
```

`IOptionsMonitorCache<T>` is a singleton, shared with the monitor, and the Learn options page documents `TryRemove` and `Clear` as the manual invalidation path. Row 4 shows the result: new value, zero callbacks. Use `TryRemove(name)` for named options and `Clear()` to drop every named instance of `T`. This affects only `IOptionsMonitor<T>`; `IOptionsSnapshot<T>` is rebuilt per scope anyway, and `IOptions<T>` never changes after its first read, no matter what you do.

The downside is that you have to remember every options type that binds the keys you changed. Two options classes bound to overlapping sections need two `TryRemove` calls, and a third one added later by someone else will silently keep the old value.

## Fix 4: add a source instead of mutating one

`ConfigurationManager` raises its token whenever a source is added (row 5), and the newest source wins on key conflicts. So this also works and fires exactly one callback:

```csharp
// .NET 11: builder.Configuration is a ConfigurationManager, and the host
// registers that same instance as IConfiguration
((IConfigurationBuilder)config).AddInMemoryCollection(new Dictionary<string, string?>
{
    ["Value:MyId"] = "B"
});
```

It is fine for a one-off override, such as a test fixture that changes one value after the host started. It is a leak if you do it repeatedly, because every call appends another provider that is never removed, and every key lookup walks the provider list from the end. It also only works when the `IConfiguration` you hold is the `ConfigurationManager`; a `ConfigurationRoot` built with `new ConfigurationBuilder().Build()` has no `Add` that affects it.

## Which fix to use

- Values change at runtime by design: a dedicated provider (fix 2). One callback per change, no file side effects, and the change is explicit in code review.
- A rare, one-off change, and the key already lives in an in-memory source: `Reload()` (fix 1). Make the `OnChange` handler idempotent, since it runs once per file provider plus once more.
- Nothing listens to `OnChange`: `IOptionsMonitorCache<T>.TryRemove` (fix 3).
- A test that needs to override one value after startup: add a source (fix 4), or better, configure the value before the host is built.

The thing not to do is write to the indexer and expect the options layer to notice. It never will, on any provider, because the setter has no notification step.

## Gotchas that look like the same bug

**The file did change, but `OnChange` fired twice.** Row 8 rewrote `appsettings.json` with `File.WriteAllTextAsync`. In three runs each, .NET 10.0.16 consistently reported two callbacks and .NET 11.0.1 consistently reported one, both with the correct value. File watchers report save operations, not logical edits, and the count depends on the OS, the editor and the runtime. `FileConfigurationProvider` already waits `ReloadDelay` (250 ms by default) before reloading, but that does not coalesce every event. Write `OnChange` handlers that are safe to run more than once.

**`OnChange` fires when an unrelated key changes.** The token is the root's token, not your section's. Any reload anywhere invokes every `IOptionsMonitor<T>` listener in the app. If the callback rebuilds something expensive, compare the new instance with the previous one before acting.

**A file in a container or on a network share changes and nothing fires.** The Learn options page warns that Docker containers and network shares "may not reliably send change notifications". That is the file watcher not seeing the change, not the problem in this post. Set `DOTNET_USE_POLLING_FILE_WATCHER=1` (polls every four seconds), or call `Reload()` from your own trigger.

**The indexer throws `InvalidOperationException` instead of doing nothing.** `SetConfiguration` throws when there are no providers at all ("A configuration source is not registered"). A bare `new ConfigurationBuilder().Build()` with no sources is the usual way to hit it.

**`IOptions<T>` never changes.** It is a singleton built once on first access. Even a perfect reload will not change what an `IOptions<T>` consumer sees. Inject `IOptionsMonitor<T>` where you need live values.

**Validation runs inside the reload, on your thread.** With `AddOptions<MyOptions>().Bind(...).Validate(o => o.MyId != "BAD", ...)`, writing `"BAD"` through the indexer succeeds silently, and the following `Reload()` throws an `AggregateException` (on .NET 10 and 11 alike). The monitor rebuilds the instance inside the token callback, the validator throws there, and the reload token's cancellation source wraps it. After that, every `CurrentValue` read throws `OptionsValidationException: MyId is BAD` until the value is fixed. The same applies to a custom provider's `Set`. Validate the input in the code that writes it, before the write.

## Related

- The full lifetime comparison, including the `OnChange` subscription leak, is in [IOptions vs IOptionsSnapshot vs IOptionsMonitor in .NET 11](/2026/08/ioptions-vs-ioptionssnapshot-vs-ioptionsmonitor-in-dotnet-11/).
- If the change should rebuild a Polly pipeline, see how [Polly 8.8 reloads a resilience pipeline from your own IOptionsMonitor](/2026/09/polly-8-8-reloads-a-resilience-pipeline-from-your-own-ioptionsmonitor/).
- For config files on shares and containers that never raise events, compare [FileSystemWatcher vs polling for detecting file changes on a network share](/2026/10/filesystemwatcher-vs-polling-for-detecting-file-changes-on-a-network-share-in-dotnet/).
- If a value reads back as empty rather than stale, [IConfiguration.Bind not populating an array or list property](/2026/09/fix-iconfiguration-bind-does-not-populate-an-array-or-list-property/) covers the binder side.
- For overriding configuration in tests before the host starts, see [integration tests with WebApplicationFactory in ASP.NET Core 11](/2026/07/how-to-write-integration-tests-with-webapplicationfactory-in-aspnetcore-11/).

## Sources

- [ConfigurationRoot.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Configuration/src/ConfigurationRoot.cs) and [ConfigurationManager.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Configuration/src/ConfigurationManager.cs), dotnet/runtime v11.0.1: indexer setter, `Reload()`, `RaiseChanged`.
- [ConfigurationProvider.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Configuration/src/ConfigurationProvider.cs) and [FileConfigurationProvider.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Configuration.FileExtensions/src/FileConfigurationProvider.cs): `Set`, `OnReload`, `ReloadDelay`.
- [OptionsMonitor.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Options/src/OptionsMonitor.cs) and [ConfigurationChangeTokenSource.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Options.ConfigurationExtensions/src/ConfigurationChangeTokenSource.cs): how the monitor subscribes and invalidates.
- [HostingHostBuilderExtensions.cs](https://github.com/dotnet/runtime/blob/v11.0.1/src/libraries/Microsoft.Extensions.Hosting/src/HostingHostBuilderExtensions.cs): the default JSON sources, including `{ApplicationName}.settings.json`.
- [Options pattern in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/options), Microsoft Learn: `IOptionsMonitorCache<T>`, change notifications, polling file watcher.
- [Configuration providers in .NET](https://learn.microsoft.com/en-us/dotnet/core/extensions/configuration-providers), Microsoft Learn: memory and file providers.
- [IOptionsMonitor not tracking changes](https://stackoverflow.com/questions/79923779), Stack Overflow.
